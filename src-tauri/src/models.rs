//! Lists the models of an AI service that can read receipts: those that accept
//! images and support structured outputs.

use std::collections::HashMap;

use reqwest::{Client, Url};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Lists what the models of most services support, because few services say so.
const CATALOG_URL: &str = "https://models.dev/api.json";

/// The names of services in the catalog, for those it has no endpoint for.
const CATALOG_NAMES: [(&str, &str); 7] = [
    ("ai-gateway.vercel.sh", "vercel"),
    ("api.openai.com", "openai"),
    ("generativelanguage.googleapis.com", "google"),
    ("api.anthropic.com", "anthropic"),
    ("api.mistral.ai", "mistral"),
    ("api.x.ai", "xai"),
    ("api.groq.com", "groq"),
];

#[derive(Serialize, Debug)]
pub struct ModelList {
    models: Vec<String>,
    /// How many were left out.
    hidden: usize,
}

#[derive(Deserialize)]
pub struct Catalog(HashMap<String, Provider>);

#[derive(Deserialize)]
struct Provider {
    api: Option<String>,
    models: HashMap<String, CatalogModel>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct CatalogModel {
    modalities: Modalities,
    structured_output: Option<bool>,
    cost: Option<Prices>,
}

/// In US dollars per million tokens.
#[derive(Deserialize)]
struct Prices {
    input: f64,
    output: f64,
    cache_read: Option<f64>,
}

/// The tokens used by a model.
#[derive(Default)]
pub struct Tokens {
    /// Includes the cached ones.
    pub input: usize,
    pub cached: usize,
    pub output: usize,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Modalities {
    input: Vec<String>,
    output: Vec<String>,
}

impl Catalog {
    pub async fn fetch(client: &Client) -> Result<Self, String> {
        let load = async {
            let response = client.get(CATALOG_URL).send().await?;
            response.error_for_status()?.json().await
        };
        load.await
            .map_err(|e| format!("Couldn't look up what the models support: {e}"))
    }

    /// The service at this endpoint, if the catalog has it.
    fn provider(&self, endpoint: &Url) -> Option<&Provider> {
        let host = endpoint.host_str();
        let name = CATALOG_NAMES
            .iter()
            .find(|(known, _)| Some(*known) == host)
            .map(|(_, name)| *name);
        match name {
            Some(name) => self.0.get(name),
            None => self.0.values().find(|provider| {
                let api = provider.api.as_deref().and_then(|api| Url::parse(api).ok());
                api.is_some_and(|api| api.host_str() == host && api.port() == endpoint.port())
            }),
        }
    }

    /// What the tokens cost in US dollars at the service's list prices, if known.
    pub fn cost(&self, endpoint: &Url, id: &str, tokens: &Tokens) -> Option<f64> {
        let prices = self.provider(endpoint)?.models.get(id)?.cost.as_ref()?;
        let cached = tokens.cached.min(tokens.input);
        let total = (tokens.input - cached) as f64 * prices.input
            + cached as f64 * prices.cache_read.unwrap_or(prices.input)
            + tokens.output as f64 * prices.output;
        Some(total / 1e6)
    }

    fn supports(&self, endpoint: &Url, id: &str) -> bool {
        let supports = |provider: &Provider| {
            provider.models.get(id).is_some_and(|model| {
                let has = |list: &[String], kind| list.iter().any(|entry| entry == kind);
                has(&model.modalities.input, "image")
                    && has(&model.modalities.output, "text")
                    && model.structured_output == Some(true)
            })
        };
        match self.provider(endpoint) {
            Some(provider) => supports(provider),
            // An unknown service, which may offer models of known ones.
            None => self.0.values().any(supports),
        }
    }
}

/// Every model the service lists.
pub async fn fetch(client: &Client, endpoint: &Url, api_key: &str) -> Result<Vec<Value>, String> {
    let base = endpoint.as_str().trim_end_matches('/');
    let mut request = client.get(format!("{base}/models"));
    if !api_key.is_empty() {
        request = request.bearer_auth(api_key);
    }
    if endpoint.host_str() == Some("api.anthropic.com") {
        request = request
            .header("anthropic-version", "2023-06-01")
            .query(&[("limit", "1000")]);
    }
    let response = request
        .send()
        .await
        .map_err(|_| "Couldn't reach the AI service. Check the endpoint".to_owned())?;
    let status = response.status();
    let body = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(service_error(Some(status), &body));
    }
    let body: Value =
        serde_json::from_str(&body).map_err(|_| "This endpoint has no model list".to_owned())?;
    // Most services wrap the list, but some return it directly.
    body.get("data")
        .unwrap_or(&body)
        .as_array()
        .cloned()
        .ok_or_else(|| "This endpoint has no model list".to_owned())
}

/// Whether the catalog is needed, because a model doesn't say what it supports.
pub fn need_catalog(models: &[Value]) -> bool {
    models.iter().any(|model| declared_support(model).is_none())
}

pub fn filter(endpoint: &Url, models: &[Value], catalog: Option<&Catalog>) -> ModelList {
    let mut supported: Vec<String> = models
        .iter()
        .filter_map(|model| {
            // Google adds this prefix.
            let id = model["id"].as_str()?.trim_start_matches("models/");
            declared_support(model)
                .unwrap_or_else(|| catalog.is_some_and(|c| c.supports(endpoint, id)))
                .then(|| id.to_owned())
        })
        .collect();
    supported.sort();
    ModelList {
        hidden: models.len() - supported.len(),
        models: supported,
    }
}

/// What the service itself says about a model, if anything.
fn declared_support(model: &Value) -> Option<bool> {
    let has = |list: &Value, kind: &str| Some(list.as_array()?.iter().any(|entry| entry == kind));

    // Anthropic
    let capabilities = &model["capabilities"];
    if let (Some(images), Some(structured)) = (
        capabilities["image_input"]["supported"].as_bool(),
        capabilities["structured_outputs"]["supported"].as_bool(),
    ) {
        return Some(images && structured);
    }
    // OpenRouter, then Vercel
    let (inputs, outputs) = match &model["architecture"] {
        Value::Null => (
            &model["modalities"]["input"],
            &model["modalities"]["output"],
        ),
        architecture => (
            &architecture["input_modalities"],
            &architecture["output_modalities"],
        ),
    };
    Some(
        has(inputs, "image")?
            && has(outputs, "text")?
            && has(&model["supported_parameters"], "structured_outputs").unwrap_or(false),
    )
}

/// The message in a service's error response.
pub fn service_error(status: Option<reqwest::StatusCode>, body: &str) -> String {
    let parsed: Value = serde_json::from_str(body).unwrap_or_default();
    // Google wraps errors in a list.
    let error = parsed.get(0).unwrap_or(&parsed);
    let message = error["error"]["message"]
        .as_str()
        .or(error["error"].as_str())
        .or(error["message"].as_str());
    match (message, status) {
        (Some(message), _) => message.to_owned(),
        (None, Some(status)) => format!("The AI service answered with an error: {status}"),
        (None, None) => format!("Couldn't reach the AI service: {body}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_models_that_declare_images_and_structured_outputs() {
        let anthropic = |images: bool, structured: bool| {
            json!({ "id": format!("claude-{images}-{structured}"), "capabilities": {
                "image_input": { "supported": images },
                "structured_outputs": { "supported": structured },
            }})
        };
        let openrouter = |id: &str, input: &str, parameter: &str| {
            json!({ "id": id, "supported_parameters": [parameter], "architecture": {
                "input_modalities": ["text", input], "output_modalities": ["text"],
            }})
        };
        let models = [
            anthropic(true, true),
            anthropic(true, false),
            anthropic(false, true),
            openrouter("or/good", "image", "structured_outputs"),
            openrouter("or/blind", "audio", "structured_outputs"),
            openrouter("or/loose", "image", "response_format"),
            json!({ "id": "vercel/good", "supported_parameters": ["structured_outputs"],
                "modalities": { "input": ["image"], "output": ["text"] } }),
            json!({ "id": "vercel/video", "modalities": { "input": ["image"], "output": ["video"] } }),
        ];
        assert!(!need_catalog(&models));
        let list = filter(&Url::parse("https://example.com").unwrap(), &models, None);
        assert_eq!(list.models, ["claude-true-true", "or/good", "vercel/good"]);
        assert_eq!(list.hidden, 5);
    }

    #[test]
    fn looks_up_silent_services_in_the_catalog() {
        let model = |structured: Value| {
            json!({ "structured_output": structured,
                "modalities": { "input": ["text", "image"], "output": ["text"] } })
        };
        let catalog: Catalog = serde_json::from_value(json!({
            "google": { "models": { "good": model(json!(true)), "loose": model(Value::Null) } },
            "other": { "api": "https://other.example/v1", "models": { "loose": model(json!(true)) } },
        }))
        .unwrap();
        let models = [
            json!({ "id": "models/good" }),
            json!({ "id": "models/loose" }),
            json!({ "id": "models/new" }),
        ];
        assert!(need_catalog(&models));
        let list = |url| filter(&Url::parse(url).unwrap(), &models, Some(&catalog)).models;
        assert_eq!(
            list("https://generativelanguage.googleapis.com/v1beta/openai"),
            ["good"]
        );
        assert_eq!(list("https://other.example/v1"), ["loose"]);
        assert_eq!(list("https://unknown.example/v1"), ["good", "loose"]);
    }

    #[test]
    fn prices_tokens_only_for_known_services() {
        let catalog: Catalog = serde_json::from_value(json!({
            "openai": { "models": {
                "priced": { "cost": { "input": 2.0, "output": 10.0, "cache_read": 0.5 } },
                "unpriced": {},
            } },
        }))
        .unwrap();
        let tokens = Tokens {
            input: 1_000_000,
            cached: 400_000,
            output: 100_000,
        };
        let cost = |url, id| catalog.cost(&Url::parse(url).unwrap(), id, &tokens);
        // 0.6 * 2 + 0.4 * 0.5 + 0.1 * 10
        let priced = cost("https://api.openai.com/v1", "priced").unwrap();
        assert!((priced - 2.4).abs() < 1e-9);
        assert_eq!(cost("https://api.openai.com/v1", "unpriced"), None);
        assert_eq!(cost("http://localhost:11434/v1", "priced"), None);
    }

    #[test]
    fn finds_the_message_in_errors() {
        for body in [
            r#"{"error":{"message":"Bad key"}}"#,
            r#"[{"error":{"message":"Bad key"}}]"#,
            r#"{"error":"Bad key"}"#,
        ] {
            assert_eq!(service_error(None, body), "Bad key");
        }
    }
}
