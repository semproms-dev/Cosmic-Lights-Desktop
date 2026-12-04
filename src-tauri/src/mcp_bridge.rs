//! Local bridge used by the stdio MCP server.
//!
//! The MCP client launches a separate Node process. That process cannot call
//! Tauri commands directly, so the app exposes a tiny HTTP endpoint bound to
//! `127.0.0.1` with a random port and a random token. The endpoint details are
//! written to `<app data dir>/mcp-bridge.json`; the Node server reads that file.
//!
//! A request is forwarded to the webview as a `cosmiclights:mcp-request` event,
//! where a React component executes it against the live `EditorState`, and the
//! result comes back through the `mcp_respond` command. This keeps all editing
//! logic in one place: the MCP tools and the UI call exactly the same APIs.

use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_fs::FsExt;
use tiny_http::{Header, Method, Response, Server};

/// Event listened to by `src/mcp/McpBridge.tsx`.
pub const REQUEST_EVENT: &str = "cosmiclights:mcp-request";
const ENDPOINT_FILE: &str = "mcp-bridge.json";
const MAX_BODY: u64 = 2 * 1024 * 1024;
const RESPONSE_TIMEOUT: Duration = Duration::from_secs(300);

/// Result sent back by the webview. A JSON value is used instead of a Rust
/// `Result` so the wire format stays a plain, symmetric JSON object.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BridgeResult {
    pub ok: bool,
    #[serde(default)]
    pub value: Value,
    #[serde(default)]
    pub error: Option<String>,
}

impl BridgeResult {
    pub fn err(message: impl Into<String>) -> Self {
        Self { ok: false, value: Value::Null, error: Some(message.into()) }
    }
}

#[derive(Debug, Clone, Serialize)]
struct BridgeRequest {
    id: u64,
    method: String,
    params: Value,
}

#[derive(Debug, Serialize)]
struct EndpointInfo {
    port: u16,
    token: String,
    pid: u32,
}

/// Shared pending-response table. One channel per in-flight HTTP request.
pub struct McpBridge {
    pending: Arc<Mutex<HashMap<u64, Sender<BridgeResult>>>>,
    next_id: Arc<AtomicU64>,
    ready: Arc<AtomicBool>,
}

impl McpBridge {
    pub fn new() -> Self {
        Self {
            pending: Arc::new(Mutex::new(HashMap::new())),
            next_id: Arc::new(AtomicU64::new(1)),
            ready: Arc::new(AtomicBool::new(false)),
        }
    }
}

/// Starts the local endpoint. Safe to call once, during app setup.
pub fn start(app: &AppHandle) -> Result<(), String> {
    let server = Server::http("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = server
        .server_addr()
        .to_ip()
        .ok_or_else(|| "MCP bridge is not bound to an IP address".to_string())?
        .port();

    let mut random = [0u8; 32];
    getrandom::fill(&mut random).map_err(|e| e.to_string())?;
    let token: String = random.iter().map(|byte| format!("{byte:02x}")).collect();

    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
    let endpoint_path = data_dir.join(ENDPOINT_FILE);
    fs::write(
        &endpoint_path,
        serde_json::to_vec_pretty(&EndpointInfo {
            port,
            token: token.clone(),
            pid: std::process::id(),
        })
        .map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&endpoint_path, fs::Permissions::from_mode(0o600))
            .map_err(|e| e.to_string())?;
    }

    let pending = Arc::clone(&app.state::<McpBridge>().pending);
    let next_id = Arc::clone(&app.state::<McpBridge>().next_id);
    let ready = Arc::clone(&app.state::<McpBridge>().ready);
    let expected_token = token;
    let app_handle = app.clone();

    std::thread::Builder::new()
        .name("cosmiclights-mcp-bridge".into())
        .spawn(move || {
            for mut request in server.incoming_requests() {
                let (status, result) = handle_request(
                    &app_handle,
                    &mut request,
                    &expected_token,
                    &pending,
                    &next_id,
                    &ready,
                );
                let response = Response::from_string(result)
                    .with_status_code(status)
                    .with_header(
                        Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..])
                            .expect("valid content-type header"),
                    );
                if request.respond(response).is_err() {
                    break;
                }
            }
        })
        .map_err(|e| e.to_string())?;

    Ok(())
}

fn handle_request(
    app: &AppHandle,
    request: &mut tiny_http::Request,
    expected_token: &str,
    pending: &Mutex<HashMap<u64, Sender<BridgeResult>>>,
    next_id: &AtomicU64,
    ready: &AtomicBool,
) -> (u16, String) {
    if request.url() == "/health" {
        return (
            200,
            json!({ "ok": true, "app": "Cosmic Lights", "ready": ready.load(Ordering::Relaxed) })
                .to_string(),
        );
    }

    let supplied = request
        .headers()
        .iter()
        .find(|header| header.field.equiv("x-cosmiclights-token"))
        .map(|header| header.value.as_str().to_owned());
    if request.url() != "/call" || *request.method() != Method::Post || supplied.as_deref() != Some(expected_token) {
        return (401, json!({ "ok": false, "error": "unauthorized" }).to_string());
    }

    let mut body = Vec::new();
    if request.as_reader().take(MAX_BODY + 1).read_to_end(&mut body).is_err() || body.len() as u64 > MAX_BODY {
        return (400, json!({ "ok": false, "error": "invalid or oversized body" }).to_string());
    }
    let request_body: Value = match serde_json::from_slice(&body) {
        Ok(value) => value,
        Err(error) => return (400, json!({ "ok": false, "error": error.to_string() }).to_string()),
    };
    let method = match request_body.get("method").and_then(Value::as_str) {
        Some(method) if !method.is_empty() => method.to_owned(),
        _ => return (400, json!({ "ok": false, "error": "missing method" }).to_string()),
    };
    let params = request_body.get("params").cloned().unwrap_or_else(|| json!({}));

    if !ready.load(Ordering::Relaxed) {
        return (
            503,
            json!({
                "ok": false,
                "error": "the editor bridge is not ready yet; finish the Cosmic Lights welcome screen (continue, open a folder or start empty) and retry"
            })
                .to_string(),
        );
    }

    let id = next_id.fetch_add(1, Ordering::Relaxed);
    let (sender, receiver) = channel();
    if let Ok(mut table) = pending.lock() {
        table.insert(id, sender);
    }

    let payload = BridgeRequest { id, method, params };
    if let Err(error) = app.emit(REQUEST_EVENT, payload) {
        if let Ok(mut table) = pending.lock() {
            table.remove(&id);
        }
        return (500, json!({ "ok": false, "error": format!("could not reach the app: {error}") }).to_string());
    }

    let result = match receiver.recv_timeout(RESPONSE_TIMEOUT) {
        Ok(result) => result,
        Err(_) => {
            if let Ok(mut table) = pending.lock() {
                table.remove(&id);
            }
            BridgeResult::err("the app did not answer in time")
        }
    };
    let status = if result.ok { 200 } else { 400 };
    (
        status,
        serde_json::to_string(&result)
            .unwrap_or_else(|e| json!({ "ok": false, "error": e.to_string() }).to_string()),
    )
}

/// Called by the webview as soon as its event listener is installed.
#[tauri::command]
pub fn mcp_ready(state: tauri::State<'_, McpBridge>) {
    state.ready.store(true, Ordering::Relaxed);
}

/// Called by the webview once it has executed a request.
#[tauri::command]
pub fn mcp_respond(state: tauri::State<'_, McpBridge>, id: u64, result: BridgeResult) -> Result<(), String> {
    let sender = state
        .pending
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&id)
        .ok_or_else(|| format!("unknown MCP request {id}"))?;
    sender.send(result).map_err(|e| e.to_string())
}

/// Writes an exported image. The path must already be inside a directory the
/// user granted to the app, so a chat cannot write to arbitrary locations.
#[tauri::command]
pub fn mcp_write_file(app: AppHandle, path: String, bytes: Vec<u8>) -> Result<(), String> {
    let target = Path::new(&path);
    if !app.fs_scope().is_allowed(target) {
        return Err(format!("path is outside the directories granted to Cosmic Lights: {path}"));
    }
    let parent = target.parent().ok_or_else(|| "invalid output path".to_string())?;
    if !parent.exists() {
        return Err(format!("output directory does not exist: {}", parent.display()));
    }
    fs::write(target, bytes).map_err(|e| e.to_string())
}
