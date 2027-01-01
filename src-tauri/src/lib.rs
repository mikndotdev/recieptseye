mod ai;
mod excel;
mod models;
mod photos;
mod server;
mod tunnel;
mod workspaces;

use std::sync::Arc;

use ai::{Ai, Answer};
use models::ModelList;
use server::WebFile;
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, State, WebviewWindow,
    ipc::{InvokeBody, Request},
};
use tauri_plugin_dialog::DialogExt;
use tunnel::Tunnel;
use workspaces::{Summary, Workspace, Workspaces};

#[tauri::command(async)]
fn list_workspaces(workspaces: State<'_, Arc<Workspaces>>) -> Result<Vec<Summary>, String> {
    workspaces.list().map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn current_workspace(workspaces: State<'_, Arc<Workspaces>>) -> Result<Option<Workspace>, String> {
    workspaces.current().map_err(|e| e.to_string())
}

/// Any workspace, without opening it for scanning.
#[tauri::command(async)]
fn read_workspace(id: i64, workspaces: State<'_, Arc<Workspaces>>) -> Result<Workspace, String> {
    workspaces.get(id).map_err(|e| e.to_string())
}

/// Asks where to save a file. Returns whether it was saved, rather than canceled.
fn save_as(
    name: &str,
    (kind, extension): (&str, &str),
    contents: &[u8],
    window: &WebviewWindow,
) -> Result<bool, String> {
    // Workspace names may contain characters that file names can't.
    let name = name.replace(['/', '\\', ':', '*', '?', '"', '<', '>', '|'], "-");
    let dialog = window.dialog().file().set_parent(window);
    let Some(file) = dialog
        .set_file_name(name)
        .add_filter(kind, &[extension])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = file.into_path().map_err(|e| e.to_string())?;
    std::fs::write(path, contents).map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command(async)]
fn export_csv(name: &str, contents: &str, window: WebviewWindow) -> Result<bool, String> {
    save_as(name, ("CSV", "csv"), contents.as_bytes(), &window)
}

#[tauri::command(async)]
fn export_excel(
    name: &str,
    books: Vec<excel::Book>,
    window: WebviewWindow,
) -> Result<bool, String> {
    let contents = excel::write(&books).map_err(|e| e.to_string())?;
    save_as(name, ("Excel", "xlsx"), &contents, &window)
}

#[tauri::command(async)]
fn create_workspace(name: &str, workspaces: State<'_, Arc<Workspaces>>) -> Result<(), String> {
    workspaces.create(name).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn update_workspace(
    name: &str,
    product_types: &str,
    year: Option<i32>,
    workspaces: State<'_, Arc<Workspaces>>,
) -> Result<(), String> {
    workspaces
        .update(name, product_types, year)
        .map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn open_workspace(id: i64, workspaces: State<'_, Arc<Workspaces>>) -> Result<(), String> {
    workspaces.open(id).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn delete_receipts(ids: Vec<i64>, workspaces: State<'_, Arc<Workspaces>>) -> Result<(), String> {
    workspaces.delete_receipts(&ids).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn delete_workspace(
    workspaces: State<'_, Arc<Workspaces>>,
    tunnel: State<'_, Tunnel>,
) -> Result<(), String> {
    let result = workspaces.delete_open();
    tunnel.close();
    result.map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn clear_data(
    workspaces: State<'_, Arc<Workspaces>>,
    tunnel: State<'_, Tunnel>,
) -> Result<(), String> {
    let result = workspaces.clear();
    tunnel.close();
    result.map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn edit_receipt(
    id: i64,
    edit: Answer,
    workspaces: State<'_, Arc<Workspaces>>,
) -> Result<(), String> {
    workspaces
        .edit_receipt(id, &edit.into_details(&[]))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn ai_settings(ai: State<'_, Ai>) -> ai::View {
    ai.view()
}

#[tauri::command(async)]
fn save_ai_settings(
    endpoint: &str,
    api_key: Option<&str>,
    model: &str,
    system_prompt: &str,
    ai: State<'_, Ai>,
) -> Result<(), String> {
    ai.save(endpoint, api_key, model, system_prompt)
}

#[tauri::command(async)]
fn set_auto_analyze(on: bool, ai: State<'_, Ai>) -> Result<(), String> {
    ai.set_auto_analyze(on)
}

#[tauri::command]
async fn list_models(
    endpoint: String,
    api_key: Option<String>,
    ai: State<'_, Ai>,
) -> Result<ModelList, String> {
    ai.list_models(&endpoint, api_key.as_deref()).await
}

#[tauri::command]
async fn ai_session_cost(ai: State<'_, Ai>) -> Result<Option<f64>, String> {
    Ok(ai.session_cost().await)
}

/// Adds a photo from this computer. Its bytes are the body of the request.
#[tauri::command(async)]
fn add_photo(
    request: Request<'_>,
    workspaces: State<'_, Arc<Workspaces>>,
    app: AppHandle,
) -> Result<(), String> {
    let InvokeBody::Raw(photo) = request.body() else {
        return Err("The photo is missing".into());
    };
    // Another one may have been opened since the files were chosen.
    let workspace = request.headers().get("workspace");
    let workspace = workspace.and_then(|id| id.to_str().ok()?.parse().ok());
    if workspace.is_none() || workspaces.open_id() != workspace {
        return Err("Its workspace was closed".into());
    }
    let extension = photos::image_extension(photo)
        .ok_or("Only JPEG, PNG, WebP, HEIC and PDF files are supported")?;
    let id = workspaces
        .add_receipt(photo, extension)
        .map_err(|e| e.to_string())?;
    auto_analyze(&app, id);
    let _ = app.emit("receipts-changed", ());
    Ok(())
}

/// Starts analyzing a new receipt, if that's turned on.
fn auto_analyze(app: &AppHandle, id: i64) {
    if app.state::<Ai>().auto_analyze()
        && let Err(error) = analyze(app, &[id])
    {
        let _ = app.emit("analysis-failed", error);
    }
}

#[tauri::command(async)]
fn analyze_receipts(ids: Vec<i64>, app: AppHandle) -> Result<(), String> {
    analyze(&app, &ids)
}

/// Starts analyzing receipts of the open workspace in the background.
fn analyze(app: &AppHandle, ids: &[i64]) -> Result<(), String> {
    app.state::<Ai>().check_configured()?;
    let jobs = app
        .state::<Arc<Workspaces>>()
        .start_analysis(ids)
        .map_err(|e| e.to_string())?;
    for job in jobs {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let ai = app.state::<Ai>();
            let _slot = ai.slot().await;
            // Looked up only now, to include shops found since this was queued.
            let shops = app.state::<Arc<Workspaces>>().known_shops(&job);
            let found = ai.analyze(&job, &shops.unwrap_or_default()).await;
            let (details, error) = match found {
                Ok(details) => (Some(details), None),
                Err(error) => (None, Some(error)),
            };
            let error = match app
                .state::<Arc<Workspaces>>()
                .finish_analysis(&job, details)
            {
                Ok(true) => error,
                // Deleted in the meantime.
                Ok(false) => None,
                Err(e) => Some(e.to_string()),
            };
            let _ = app.emit("receipts-changed", ());
            if let Some(error) = error {
                let _ = app.emit("analysis-failed", error);
            }
        });
    }
    Ok(())
}

/// Also closes the tunnel, because there is nothing to scan into.
#[tauri::command(async)]
fn close_workspace(workspaces: State<'_, Arc<Workspaces>>, tunnel: State<'_, Tunnel>) {
    workspaces.close();
    tunnel.close();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(Tunnel::default())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let workspaces = Arc::new(Workspaces::load(&data_dir)?);
            app.manage(workspaces.clone());
            app.manage(Ai::load(&data_dir)?);
            let assets = app.asset_resolver();
            let handle = app.handle().clone();
            let server = server::start(
                &data_dir,
                workspaces,
                move |path| {
                    assets.get(path.to_owned()).map(|asset| WebFile {
                        mime_type: asset.mime_type,
                        bytes: asset.bytes,
                    })
                },
                move |id| {
                    auto_analyze(&handle, id);
                    let _ = handle.emit("photo-received", ());
                },
            )?;
            app.manage(server);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            server::connect,
            server::reset_token,
            list_workspaces,
            current_workspace,
            read_workspace,
            export_csv,
            export_excel,
            create_workspace,
            update_workspace,
            open_workspace,
            close_workspace,
            delete_receipts,
            delete_workspace,
            clear_data,
            ai_settings,
            save_ai_settings,
            set_auto_analyze,
            list_models,
            ai_session_cost,
            analyze_receipts,
            add_photo,
            edit_receipt
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                app.state::<Tunnel>().kill();
            }
        });
}
