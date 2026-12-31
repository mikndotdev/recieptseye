//! The AI settings, and reading receipts with the chosen model.

use std::{
    collections::HashMap,
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};

use aisdk::{
    core::{DynamicModel, LanguageModelRequest},
    providers::OpenAICompatible,
};
use base64::{Engine, prelude::BASE64_STANDARD};
use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::{OnceCell, Semaphore, SemaphorePermit};

use crate::{
    models::{self, Catalog, ModelList, Tokens, service_error},
    workspaces::{Details, Job, Money},
};

const DEFAULT_PROMPT: &str = "\
You read photos of receipts and return their details.

- Only return what the receipt shows. Use null for anything that is missing or unreadable, and never guess.
- shop: the name of the shop as customers know it, without its address or legal form.
- productType: the type that fits most of what was bought.
- purchasedOn: the date of purchase. Use the country's date order when it is ambiguous.
- total: the final amount paid, including tax and after discounts. Not the subtotal, the cash handed over or the change.
- currency: the currency of the total. Work it out from the symbol, language and address when there is no code.";

/// Applies even when the system prompt was changed.
const SHOP: &str = "The shop's common brand name in its usual capitalization, without branch, \
    address, slogan or legal form. For example, Lidl for LIDL GmbH & Co. KG";
const MAX_KNOWN_SHOPS: usize = 100;

const SIMULTANEOUS: usize = 4;
const TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(default)]
struct Settings {
    endpoint: String,
    api_key: String,
    model: String,
    /// Empty for the default, so that improvements to it apply.
    system_prompt: String,
    auto_analyze: bool,
}

/// The settings as shown in the UI, which never gets the API key.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    endpoint: String,
    has_api_key: bool,
    model: String,
    system_prompt: String,
    default_system_prompt: &'static str,
    auto_analyze: bool,
}

pub struct Ai {
    path: PathBuf,
    settings: Mutex<Settings>,
    client: Client,
    catalog: OnceCell<Catalog>,
    slots: Semaphore,
    /// The tokens used since the app was started, by endpoint and model.
    used: Mutex<HashMap<(String, String), Tokens>>,
}

impl Ai {
    pub fn load(data_dir: &Path) -> Result<Self, Box<dyn std::error::Error>> {
        let path = data_dir.join("ai.json");
        let settings = match fs::read(&path) {
            Ok(json) => serde_json::from_slice(&json)?,
            Err(e) if e.kind() == io::ErrorKind::NotFound => Settings::default(),
            Err(e) => return Err(e.into()),
        };
        Ok(Self {
            path,
            settings: Mutex::new(settings),
            client: Client::builder().timeout(Duration::from_secs(30)).build()?,
            catalog: OnceCell::new(),
            slots: Semaphore::new(SIMULTANEOUS),
            used: Mutex::default(),
        })
    }

    fn settings(&self) -> Settings {
        self.settings.lock().unwrap().clone()
    }

    pub fn view(&self) -> View {
        let settings = self.settings();
        View {
            endpoint: settings.endpoint,
            has_api_key: !settings.api_key.is_empty(),
            model: settings.model,
            system_prompt: if settings.system_prompt.is_empty() {
                DEFAULT_PROMPT.to_owned()
            } else {
                settings.system_prompt
            },
            default_system_prompt: DEFAULT_PROMPT,
            auto_analyze: settings.auto_analyze,
        }
    }

    pub fn auto_analyze(&self) -> bool {
        self.settings.lock().unwrap().auto_analyze
    }

    pub fn check_configured(&self) -> Result<(), String> {
        if self.settings.lock().unwrap().model.is_empty() {
            return Err("Choose an AI model in Settings first".to_owned());
        }
        Ok(())
    }

    pub fn save(
        &self,
        endpoint: &str,
        api_key: Option<&str>,
        model: &str,
        system_prompt: &str,
    ) -> Result<(), String> {
        let endpoint = valid_endpoint(endpoint)?.to_string();
        let endpoint = endpoint.trim_end_matches('/').to_owned();
        let api_key = self.key_for(&endpoint, api_key)?;
        let system_prompt = system_prompt.trim();
        self.change(|settings| {
            settings.endpoint = endpoint;
            settings.api_key = api_key;
            settings.model = model.trim().to_owned();
            settings.system_prompt = if system_prompt == DEFAULT_PROMPT {
                String::new()
            } else {
                system_prompt.to_owned()
            };
        })
    }

    pub fn set_auto_analyze(&self, on: bool) -> Result<(), String> {
        self.change(|settings| settings.auto_analyze = on)
    }

    fn change(&self, change: impl FnOnce(&mut Settings)) -> Result<(), String> {
        let mut settings = self.settings.lock().unwrap();
        let mut changed = settings.clone();
        change(&mut changed);
        write_private(&self.path, &changed).map_err(|e| e.to_string())?;
        *settings = changed;
        Ok(())
    }

    /// The entered key, or the saved one. The saved key is only ever used with the
    /// endpoint it was saved for, so it can't be sent to another service.
    fn key_for(&self, endpoint: &str, entered: Option<&str>) -> Result<String, String> {
        if let Some(key) = entered.map(str::trim).filter(|key| !key.is_empty()) {
            // aisdk panics on keys that don't fit in a header.
            if !key.bytes().all(|byte| byte.is_ascii_graphic()) {
                return Err("The API key contains characters that aren't allowed".to_owned());
            }
            return Ok(key.to_owned());
        }
        let settings = self.settings.lock().unwrap();
        Ok(if settings.endpoint == endpoint {
            settings.api_key.clone()
        } else {
            String::new()
        })
    }

    pub async fn list_models(
        &self,
        endpoint: &str,
        api_key: Option<&str>,
    ) -> Result<ModelList, String> {
        let endpoint = valid_endpoint(endpoint)?;
        let base = endpoint.as_str().trim_end_matches('/');
        let api_key = self.key_for(base, api_key)?;
        let found = models::fetch(&self.client, &endpoint, &api_key).await?;
        let catalog = if models::need_catalog(&found) {
            Some(self.catalog().await?)
        } else {
            None
        };
        Ok(models::filter(&endpoint, &found, catalog))
    }

    async fn catalog(&self) -> Result<&Catalog, String> {
        let fetch = || Catalog::fetch(&self.client);
        self.catalog.get_or_try_init(fetch).await
    }

    /// Estimates what the AI has cost since the app was started, in US dollars. Nothing
    /// if it wasn't used, or no prices are known.
    pub async fn session_cost(&self) -> Option<f64> {
        if self.used.lock().unwrap().is_empty() {
            return None;
        }
        let catalog = self.catalog().await.ok()?;
        let used = self.used.lock().unwrap();
        used.iter()
            .filter_map(|((endpoint, model), tokens)| {
                catalog.cost(&Url::parse(endpoint).ok()?, model, tokens)
            })
            .reduce(|a, b| a + b)
    }

    /// Waits until another receipt may be analyzed, which it may until the result is dropped.
    pub async fn slot(&self) -> Option<SemaphorePermit<'_>> {
        self.slots.acquire().await.ok()
    }

    /// Reads the details from a receipt's photo. Shops in `known_shops` keep their spelling.
    pub async fn analyze(&self, job: &Job, known_shops: &[String]) -> Result<Details, String> {
        let photo = fs::read(&job.path).map_err(|e| format!("Couldn't read the photo: {e}"))?;
        let mime_type = infer::get(&photo).map_or("image/jpeg", |kind| kind.mime_type());
        let image = format!("data:{mime_type};base64,{}", BASE64_STANDARD.encode(photo));

        let settings = self.settings();
        let system_prompt = if settings.system_prompt.is_empty() {
            DEFAULT_PROMPT
        } else {
            &settings.system_prompt
        };
        // Local services often need no key, but aisdk always does.
        let api_key = if settings.api_key.is_empty() {
            "none"
        } else {
            &settings.api_key
        };
        let model = OpenAICompatible::<DynamicModel>::builder()
            .base_url(&settings.endpoint)
            .api_key(api_key)
            .model_name(&settings.model)
            .build()
            .map_err(|e| e.to_string())?;
        // aisdk has no image messages, and its schemas are fixed at compile time.
        // The fields in `body` replace the ones it generates.
        let mut request = LanguageModelRequest::builder()
            .model(model)
            .prompt("")
            .body(json!({
                "messages": [
                    { "role": "system", "content": system_prompt },
                    { "role": "user", "content": [
                        { "type": "text", "text": instructions(known_shops) },
                        { "type": "image_url", "image_url": { "url": image } },
                    ]},
                ],
                "response_format": response_format(&job.product_types),
            }))
            .build();
        let response = tokio::time::timeout(TIMEOUT, request.generate_text())
            .await
            .map_err(|_| "The AI service took too long to answer".to_owned())?
            .map_err(|e| match e {
                aisdk::Error::ApiError {
                    status_code,
                    details,
                } => service_error(status_code, &details),
                e => e.to_string(),
            })?;
        // Counted even if the answer turns out to be unusable, as it is paid for anyway.
        let usage = response.usage();
        if let Some(input) = usage.input_tokens {
            let mut used = self.used.lock().unwrap();
            let tokens = used
                .entry((settings.endpoint.clone(), settings.model.clone()))
                .or_default();
            tokens.input += input;
            tokens.cached += usage.cached_tokens.unwrap_or_default();
            tokens.output += usage.output_tokens.unwrap_or_default();
        }
        let answer = response.text().unwrap_or_default();
        let answer: Answer = serde_json::from_str(&answer)
            .map_err(|_| "The AI's answer didn't have the expected format".to_owned())?;
        let mut details = answer.into_details(&job.product_types);
        if job.product_types.is_empty() {
            details.product_type = None;
        }
        details.shop = details.shop.map(|shop| known_spelling(shop, known_shops));
        Ok(details)
    }
}

/// What the model returns, or the user enters. Has the same fields as `response_format`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    shop: Option<String>,
    product_type: Option<String>,
    purchased_on: Option<String>,
    total: Option<f64>,
    currency: Option<String>,
}

impl Answer {
    /// Keeps only product types in `product_types`, or any when that is empty.
    pub fn into_details(self, product_types: &[String]) -> Details {
        let text = |value: Option<String>| {
            value
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty())
        };
        let currency = text(self.currency)
            .map(|currency| currency.to_uppercase())
            .filter(|code| code.len() == 3 && code.bytes().all(|b| b.is_ascii_uppercase()));
        Details {
            shop: text(self.shop),
            // Not every service enforces the schema.
            product_type: text(self.product_type)
                .filter(|kind| product_types.is_empty() || product_types.contains(kind)),
            purchased_on: text(self.purchased_on),
            total: self.total.zip(currency).map(|(total, currency)| Money {
                minor: (total * 10f64.powi(decimals(&currency))).round() as i64,
                currency,
            }),
        }
    }
}

fn instructions(known_shops: &[String]) -> String {
    let mut text = "Read this receipt.".to_owned();
    if !known_shops.is_empty() {
        let shops = &known_shops[..known_shops.len().min(MAX_KNOWN_SHOPS)];
        text += &format!(
            "\n\nShops on earlier receipts: {}\nIf this receipt is from one of them, \
             return that name exactly as written here.",
            json!(shops)
        );
    }
    text
}

/// The spelling already in use for a shop, if it only differs in case, spaces or punctuation.
fn known_spelling(shop: String, known_shops: &[String]) -> String {
    let key = |name: &str| -> String {
        name.chars()
            .filter(|c| c.is_alphanumeric())
            .flat_map(char::to_lowercase)
            .collect()
    };
    let wanted = key(&shop);
    known_shops
        .iter()
        .find(|known| !wanted.is_empty() && key(known) == wanted)
        .cloned()
        .unwrap_or(shop)
}

/// How many decimals a currency has, by ISO 4217. The UI uses the same.
fn decimals(currency: &str) -> i32 {
    match currency {
        "BIF" | "CLP" | "DJF" | "GNF" | "ISK" | "JPY" | "KMF" | "KRW" | "PYG" | "RWF" | "UGX"
        | "VND" | "VUV" | "XAF" | "XOF" | "XPF" => 0,
        "BHD" | "IQD" | "JOD" | "KWD" | "LYD" | "OMR" | "TND" => 3,
        _ => 2,
    }
}

/// The table's columns as a schema, with the workspace's product types to pick from.
/// Without any, the type isn't asked for.
fn response_format(product_types: &[String]) -> Value {
    let nullable = |mut schema: Value, description: &str| {
        schema["description"] = description.into();
        json!({ "anyOf": [schema, { "type": "null" }] })
    };
    let mut properties = json!({
        "shop": nullable(json!({ "type": "string" }), SHOP),
        "purchasedOn": nullable(json!({ "type": "string" }), "Date of purchase as YYYY-MM-DD"),
        "total": nullable(json!({ "type": "number" }), "Total paid, such as 12.5"),
        "currency": nullable(json!({ "type": "string" }), "ISO 4217 code, such as EUR"),
    });
    let mut required = vec!["shop", "purchasedOn", "total", "currency"];
    if !product_types.is_empty() {
        let types = json!({ "type": "string", "enum": product_types });
        properties["productType"] = nullable(types, "Type of product bought");
        required.push("productType");
    }
    json!({
        "type": "json_schema",
        "json_schema": {
            "name": "receipt",
            "strict": true,
            "schema": {
                "type": "object",
                "properties": properties,
                "required": required,
                "additionalProperties": false,
            },
        },
    })
}

fn valid_endpoint(endpoint: &str) -> Result<Url, String> {
    Url::parse(endpoint.trim())
        .ok()
        .filter(|url| matches!(url.scheme(), "http" | "https") && url.query().is_none())
        .ok_or_else(|| "Enter an endpoint that starts with https://".to_owned())
}

/// Writes the settings so that only this user can read them, as they hold the API key.
fn write_private(path: &Path, settings: &Settings) -> io::Result<()> {
    let temporary = path.with_extension("tmp");
    let mut file = fs::OpenOptions::new();
    file.write(true).create(true).truncate(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut file, 0o600);
    file.open(&temporary)?
        .write_all(&serde_json::to_vec_pretty(settings)?)?;
    fs::rename(temporary, path)
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        Json, Router,
        http::{HeaderMap, StatusCode},
        routing::{get, post},
    };

    use super::*;
    use crate::{photos::random_hex, workspaces::Workspaces};

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("receipts-ai-{}", random_hex::<8>().unwrap()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// An AI service that only accepts the key `good`. Returns its endpoint, and the
    /// last analysis request it got.
    async fn service(answer: &'static str) -> (String, Arc<Mutex<Value>>) {
        let authorized = |headers: &HeaderMap| {
            headers
                .get("authorization")
                .is_some_and(|key| key == "Bearer good")
        };
        let last = Arc::new(Mutex::new(Value::Null));
        let seen = last.clone();
        let router = Router::new()
            .route(
                "/v1/models",
                get(move |headers: HeaderMap| async move {
                    if !authorized(&headers) {
                        let error = json!({ "error": { "message": "Bad key" } });
                        return (StatusCode::UNAUTHORIZED, Json(error));
                    }
                    let model = |id, input| {
                        json!({ "id": id, "supported_parameters": ["structured_outputs"],
                            "modalities": { "input": [input], "output": ["text"] } })
                    };
                    let models = [model("sees", "image"), model("blind", "text")];
                    (StatusCode::OK, Json(json!({ "data": models })))
                }),
            )
            .route(
                "/v1/chat/completions",
                post(move |headers: HeaderMap, Json(body): Json<Value>| async move {
                    if !authorized(&headers) {
                        let error = json!({ "error": { "message": "Bad key" } });
                        return (StatusCode::UNAUTHORIZED, Json(error));
                    }
                    *seen.lock().unwrap() = body;
                    let message = json!({ "role": "assistant", "content": answer });
                    let response = json!({
                        "id": "1", "object": "chat.completion", "created": 1, "model": "sees",
                        "choices": [{ "index": 0, "message": message, "finish_reason": "stop" }],
                        "usage": { "prompt_tokens": 1000, "completion_tokens": 100, "total_tokens": 1100 },
                    });
                    (StatusCode::OK, Json(response))
                }),
            )
            .layer(axum::extract::DefaultBodyLimit::disable());
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let endpoint = format!("http://{}/v1", listener.local_addr().unwrap());
        tauri::async_runtime::spawn(async move {
            axum_server::from_tcp(listener)
                .unwrap()
                .serve(router.into_make_service())
                .await
        });
        (endpoint, last)
    }

    #[test]
    fn the_saved_key_stays_with_its_endpoint() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir();
            let ai = Ai::load(&dir).unwrap();
            let (first, _) = service("").await;
            let (second, _) = service("").await;

            assert_eq!(ai.list_models(&first, None).await.unwrap_err(), "Bad key");
            ai.save(&format!("{first}/"), Some(" good\n"), "sees", "")
                .unwrap();
            let list = ai.list_models(&first, None).await.unwrap();
            assert_eq!(
                serde_json::to_value(list).unwrap()["models"],
                json!(["sees"])
            );
            assert_eq!(ai.list_models(&second, None).await.unwrap_err(), "Bad key");

            let saved = Ai::load(&dir).unwrap().view();
            assert_eq!((saved.endpoint, saved.has_api_key), (first, true));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = fs::metadata(dir.join("ai.json"))
                    .unwrap()
                    .permissions()
                    .mode();
                assert_eq!(mode & 0o777, 0o600);
            }

            ai.save(&second, None, "sees", "").unwrap();
            assert!(!ai.view().has_api_key);
            assert!(ai.save(&second, Some("bad\nkey"), "sees", "").is_err());
            assert!(ai.save("example.com", None, "sees", "").is_err());
            fs::remove_dir_all(dir).unwrap();
        });
    }

    #[test]
    fn reads_a_receipt_with_the_product_types_of_its_workspace() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir();
            let workspaces = Workspaces::load(&dir).unwrap();
            workspaces.create("Trip").unwrap();
            workspaces.update("Trip", "Food\nTravel", None).unwrap();
            let id = workspaces
                .add_receipt(b"\xff\xd8\xff photo", "jpg")
                .unwrap();
            let job = workspaces.start_analysis(&[id]).unwrap().remove(0);
            let ai = Ai::load(&dir).unwrap();
            let (endpoint, last) = service(
                r#"{"shop":" Lidl ","productType":"Food","purchasedOn":"2026-12-30","total":19.99,"currency":"eur"}"#,
            )
            .await;

            ai.save(&endpoint, Some("bad"), "sees", "Custom prompt")
                .unwrap();
            assert_eq!(ai.analyze(&job, &[]).await.unwrap_err(), "Bad key");
            assert_eq!(ai.session_cost().await, None);

            ai.save(&endpoint, Some("good"), "sees", "Custom prompt")
                .unwrap();
            let details = ai.analyze(&job, &["LIDL".to_owned()]).await.unwrap();
            assert_eq!(
                details,
                Details {
                    shop: Some("LIDL".into()),
                    product_type: Some("Food".into()),
                    purchased_on: Some("2026-12-30".into()),
                    total: Some(Money {
                        minor: 1999,
                        currency: "EUR".into()
                    }),
                }
            );
            let catalog = json!({ "test": { "api": endpoint, "models": {
                "sees": { "cost": { "input": 1.0, "output": 10.0 } },
            } } });
            let _ = ai.catalog.set(serde_json::from_value(catalog).unwrap());
            let cost = ai.session_cost().await.unwrap();
            assert!((cost - 0.002).abs() < 1e-9);

            let request = last.lock().unwrap().clone();
            assert_eq!(request["model"], "sees");
            assert_eq!(request["messages"][0]["content"], "Custom prompt");
            let text = &request["messages"][1]["content"][0]["text"];
            assert!(text.as_str().unwrap().contains(r#"["LIDL"]"#));
            let image = &request["messages"][1]["content"][1]["image_url"]["url"];
            assert!(
                image
                    .as_str()
                    .unwrap()
                    .starts_with("data:image/jpeg;base64,")
            );
            let format = &request["response_format"]["json_schema"];
            assert_eq!(format["strict"], true);
            let kinds = &format["schema"]["properties"]["productType"]["anyOf"][0]["enum"];
            assert_eq!(kinds, &json!(["Food", "Travel"]));

            // Without types, one that the model returns anyway is dropped.
            workspaces.finish_analysis(&job, None).unwrap();
            workspaces.update("Trip", "", None).unwrap();
            let job = workspaces.start_analysis(&[id]).unwrap().remove(0);
            let details = ai.analyze(&job, &[]).await.unwrap();
            assert_eq!(details.product_type, None);
            let request = last.lock().unwrap().clone();
            let schema = &request["response_format"]["json_schema"]["schema"];
            assert!(schema["properties"].get("productType").is_none());
            assert_eq!(
                schema["required"],
                json!(["shop", "purchasedOn", "total", "currency"])
            );
            fs::remove_dir_all(dir).unwrap();
        });
    }

    #[test]
    fn spelling_variants_become_the_known_name() {
        let known = ["Marks & Spencer".to_owned(), "7-Eleven".to_owned()];
        let spelling = |shop: &str| known_spelling(shop.to_owned(), &known);
        assert_eq!(spelling("MARKS&SPENCER"), "Marks & Spencer");
        assert_eq!(spelling("7 ELEVEN"), "7-Eleven");
        assert_eq!(spelling("Lidl"), "Lidl");
        assert_eq!(spelling("&"), "&");
    }

    #[test]
    fn keeps_only_usable_details() {
        let details = |product_type: &str, total, currency: &str| {
            Answer {
                shop: Some(" ".into()),
                product_type: Some(product_type.into()),
                purchased_on: None,
                total: Some(total),
                currency: Some(currency.into()),
            }
            .into_details(&["Food".to_owned()])
        };
        let yen = details("Invented", 1980.0, "JPY");
        assert_eq!((yen.shop, yen.product_type), (None, None));
        assert_eq!(yen.total.unwrap().minor, 1980);
        assert_eq!(details("Food", 1.0, "€").total, None);
    }

    /// Needs the internet: `cargo test -- --ignored lists_models_of_real_services`.
    #[test]
    #[ignore]
    fn lists_models_of_real_services() {
        tauri::async_runtime::block_on(async {
            let dir = temp_dir();
            let ai = Ai::load(&dir).unwrap();
            for endpoint in [
                "https://openrouter.ai/api/v1",
                "https://ai-gateway.vercel.sh/v1",
            ] {
                let list = ai.list_models(endpoint, None).await.unwrap();
                let list = serde_json::to_value(list).unwrap();
                println!(
                    "{endpoint}: {} shown, {} hidden",
                    list["models"].as_array().unwrap().len(),
                    list["hidden"]
                );
                assert!(list["models"].as_array().unwrap().len() > 50);
            }
            let catalog = Catalog::fetch(&ai.client).await.unwrap();
            let google =
                Url::parse("https://generativelanguage.googleapis.com/v1beta/openai").unwrap();
            let models = [
                json!({ "id": "models/gemini-2.5-flash" }),
                json!({ "id": "models/gemini-embedding-2" }),
            ];
            let list = models::filter(&google, &models, Some(&catalog));
            assert_eq!(
                serde_json::to_value(list).unwrap()["models"],
                json!(["gemini-2.5-flash"])
            );
            fs::remove_dir_all(dir).unwrap();
        });
    }
}
