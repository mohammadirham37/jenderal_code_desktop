//! JenderalCode Cloud AI (spec: `docs/CLOUD_API.md`): Google sign-in through
//! the system browser (loopback redirect + PKCE, mediated by the router),
//! account and plan info, and QRIS orders. The device token the router
//! issues is the API key of the built-in "JenderalCode Cloud AI" provider, kept
//! in the credential store like any other provider key.

use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use jcode_common::{ProviderConfig, ProviderKind};
use jcode_provider_core::CredentialStore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::state::AppState;

/// The router; fixed like the relay (not user-editable).
pub const CLOUD_URL: &str = "https://chat.jenderalpanel.com";
pub use jcode_common::CLOUD_PROVIDER_ID;
/// Model used for one-off helpers (commit messages).
pub const CLOUD_DEFAULT_MODEL: &str = "jenderal-model-flash";
const CLOUD_PROVIDER_NAME: &str = "JenderalCode Cloud AI";
const SIGN_IN_TIMEOUT: Duration = Duration::from_secs(300);
/// Credential-store entry holding the signed-in Google email. Remote control
/// only accepts phones signed in with this same email.
pub const CLOUD_EMAIL_ACCOUNT: &str = "cloud:email";

/// The email of the signed-in JenderalCode Cloud AI account, if any.
pub async fn signed_in_email<C: CredentialStore + ?Sized>(creds: &C) -> Option<String> {
    creds.get(CLOUD_EMAIL_ACCOUNT).await.ok().flatten().filter(|e| !e.trim().is_empty())
}

/// Whether two Google emails are the same account (case-insensitive).
pub fn same_email(a: &str, b: &str) -> bool {
    a.trim().eq_ignore_ascii_case(b.trim())
}

/// Store (or clear) the signed-in email; when it changed, remote control
/// re-checks which paired phones it accepts.
async fn set_signed_in_email(state: &AppState, email: Option<&str>) {
    let old = signed_in_email(state.creds.as_ref()).await;
    if old.as_deref().map(str::to_lowercase) == email.map(str::to_lowercase) {
        return;
    }
    match email {
        Some(e) => {
            let _ = state.creds.set(CLOUD_EMAIL_ACCOUNT, e.trim()).await;
        }
        None => {
            let _ = state.creds.delete(CLOUD_EMAIL_ACCOUNT).await;
        }
    }
    state.remote.apply_settings().await;
}

type CmdResult<T> = Result<T, String>;

fn cred_ref() -> String {
    format!("provider:{CLOUD_PROVIDER_ID}")
}

fn random_url_safe(bytes: usize) -> CmdResult<String> {
    let mut buf = vec![0u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("random: {e}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf))
}

/// RFC 7636 S256 challenge.
fn pkce_challenge(verifier: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

fn device_name() -> String {
    let name = jcode_tool_terminal::hide_console(&mut std::process::Command::new("hostname"))
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Desktop".into());
    let os = if cfg!(target_os = "macos") {
        "macOS"
    } else if cfg!(windows) {
        "Windows"
    } else {
        "Linux"
    };
    let name: String = name.chars().take(48).collect();
    format!("{name} ({os})")
}

fn http() -> CmdResult<reqwest::Client> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .user_agent(concat!("JenderalCode-Desktop/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------- types

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudUser {
    pub id: i64,
    pub email: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub billing: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPass {
    pub id: i64,
    pub plan_code: String,
    pub plan_name: String,
    pub requests_total: i64,
    pub requests_used: i64,
    #[serde(default)]
    pub models: Vec<String>,
    pub starts_at: String,
    pub expires_at: String,
    #[serde(default)]
    pub exhausted: bool,
    /// > 0: `requests_total`/`requests_used` count per rolling window of
    /// this many hours (docs/CLOUD_API.md).
    #[serde(default)]
    pub window_hours: i64,
    /// When the running window ends and the requests come back; `None`
    /// while no window is running.
    #[serde(default)]
    pub window_resets_at: Option<String>,
    /// The free-tier pass (never expires; `expires_at` is the window end).
    #[serde(default)]
    pub free: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudAccount {
    pub user: CloudUser,
    #[serde(default)]
    pub passes: Vec<CloudPass>,
    #[serde(default)]
    pub requests_left: i64,
    #[serde(default)]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudPlan {
    pub code: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub price_idr: i64,
    pub requests: i64,
    pub duration_hours: i64,
    /// > 0: `requests` is per rolling window of this many hours.
    #[serde(default)]
    pub window_hours: i64,
    #[serde(default)]
    pub models: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudOrder {
    pub id: String,
    pub plan_code: String,
    pub amount_idr: i64,
    pub status: String,
    #[serde(default)]
    pub qris: Option<String>,
    #[serde(default)]
    pub payment_url: Option<String>,
    #[serde(default)]
    pub expires_at: Option<String>,
    pub created_at: String,
    #[serde(default)]
    pub paid_at: Option<String>,
    /// QR of `qris`, rendered here (the webview loads no remote images).
    #[serde(default, skip_deserializing)]
    pub qr_svg: Option<String>,
}

/// One day (or the month's totals) of `GET /api/desktop/usage`. No cost.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CloudUsageDay {
    #[serde(default)]
    pub date: String,
    #[serde(default)]
    pub requests: i64,
    #[serde(default)]
    pub errors: i64,
    #[serde(default)]
    pub tokens_in: i64,
    #[serde(default)]
    pub tokens_out: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudUsageModel {
    pub model: String,
    #[serde(default)]
    pub requests: i64,
    #[serde(default)]
    pub tokens_in: i64,
    #[serde(default)]
    pub tokens_out: i64,
}

/// This month's usage (router days in WIB), every day from `from` to `to`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudUsage {
    pub month: String,
    pub from: String,
    pub to: String,
    #[serde(default)]
    pub days: Vec<CloudUsageDay>,
    #[serde(default)]
    pub models: Vec<CloudUsageModel>,
    #[serde(default)]
    pub totals: CloudUsageDay,
}

#[derive(Deserialize)]
struct TokenResponse {
    token: String,
    account: CloudAccount,
}

#[derive(Deserialize)]
struct PlansResponse {
    plans: Vec<CloudPlan>,
}

#[derive(Deserialize)]
struct OrderResponse {
    order: CloudOrder,
}

#[derive(Deserialize)]
struct OrdersResponse {
    orders: Vec<CloudOrder>,
}

/// The router's `{"error": {"code", "message"}}`, as "code: message". The
/// frontend treats errors starting with `unauthorized` as signed out.
async fn api_error(resp: reqwest::Response) -> String {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    #[derive(Deserialize)]
    struct E {
        code: Option<String>,
        message: Option<String>,
    }
    #[derive(Deserialize)]
    struct W {
        error: E,
    }
    match serde_json::from_str::<W>(&body) {
        Ok(W { error }) => format!(
            "{}: {}",
            error.code.unwrap_or_else(|| status.as_u16().to_string()),
            error.message.unwrap_or_else(|| status.to_string())
        ),
        Err(_) if status == reqwest::StatusCode::UNAUTHORIZED => "unauthorized: signed out".into(),
        Err(_) => format!("http {}: {}", status.as_u16(), body.chars().take(200).collect::<String>()),
    }
}

/// The built-in chat needs a JenderalCode Cloud AI sign-in (agent-CLI terminals
/// don't); checked locally, without a network call.
pub(crate) async fn require_signed_in(state: &AppState) -> CmdResult<()> {
    token(state)
        .await
        .map(|_| ())
        .map_err(|_| "cloud_signed_out: sign in to JenderalCode Cloud AI (Settings → JenderalCode Cloud AI) to use the chat".to_string())
}

async fn token(state: &AppState) -> CmdResult<String> {
    state
        .creds
        .get(&cred_ref())
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "unauthorized: not signed in".to_string())
}

async fn get<T: for<'de> Deserialize<'de>>(state: &AppState, path: &str) -> CmdResult<T> {
    let tok = token(state).await?;
    let resp = http()?
        .get(format!("{CLOUD_URL}{path}"))
        .bearer_auth(tok)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if !resp.status().is_success() {
        return Err(api_error(resp).await);
    }
    resp.json().await.map_err(|e| format!("bad response: {e}"))
}

fn with_qr(mut order: CloudOrder) -> CloudOrder {
    order.qr_svg = order
        .qris
        .as_deref()
        .filter(|q| !q.is_empty())
        .and_then(|q| crate::remote::qr_svg(q).ok());
    order
}

// ---------------------------------------------------------------- sign-in

/// Cancels the sign-in waiting for the browser.
static PENDING: Mutex<Option<oneshot::Sender<()>>> = Mutex::new(None);

const DONE_PAGE: &str = r#"<!doctype html><html lang="id"><head><meta charset="utf-8"><title>JenderalCode</title>
<style>body{font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#10140f;color:#e7ece5}
.c{max-width:420px;text-align:center;padding:24px}h2{margin:0 0 8px;font-size:18px}p{margin:0;color:#9aa596;line-height:1.6}</style>
</head><body><div class="c"><h2>%TITLE%</h2><p>%TEXT%</p></div></body></html>"#;

fn page(title: &str, text: &str) -> String {
    let esc = |s: &str| s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;");
    DONE_PAGE.replace("%TITLE%", &esc(title)).replace("%TEXT%", &esc(text))
}

/// How long one loopback connection may take to send its request line.
const CALLBACK_READ_TIMEOUT: Duration = Duration::from_secs(5);

/// The request target (`/callback?...`) of a connection, read in its own
/// task so an idle connection cannot hold up the others.
async fn read_target(mut sock: tokio::net::TcpStream) -> Option<(String, tokio::net::TcpStream)> {
    let mut buf = vec![0u8; 8192];
    let mut n = 0;
    let read = async {
        // Until the request line is complete (or the buffer is full).
        while n < buf.len() && !buf[..n].contains(&b'\n') {
            match sock.read(&mut buf[n..]).await {
                Ok(0) | Err(_) => break,
                Ok(m) => n += m,
            }
        }
    };
    tokio::time::timeout(CALLBACK_READ_TIMEOUT, read).await.ok()?;
    let head = String::from_utf8_lossy(&buf[..n]);
    let target = head
        .lines()
        .next()
        .and_then(|l| l.strip_prefix("GET "))
        .and_then(|l| l.split(' ').next())?
        .to_string();
    Some((target, sock))
}

/// Waits for `GET /callback?...state=<csrf>` on the loopback listener and
/// returns its query pairs. Anything else a local program sends (other
/// paths, a missing or wrong `state`, idle connections) is answered or
/// dropped without ending the wait; the caller's timeout bounds it.
async fn wait_callback(listener: TcpListener, csrf: &str) -> CmdResult<(Vec<(String, String)>, tokio::net::TcpStream)> {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((sock, _)) = accepted else { continue };
                let tx = tx.clone();
                tokio::spawn(async move {
                    if let Some(request) = read_target(sock).await {
                        let _ = tx.send(request);
                    }
                });
            }
            Some((target, mut sock)) = rx.recv() => {
                let Ok(url) = url::Url::parse(&format!("http://127.0.0.1{target}")) else {
                    let _ = sock.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    continue;
                };
                if url.path() != "/callback" {
                    let _ = sock
                        .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                        .await;
                    continue;
                }
                let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
                let state_ok = pairs.iter().any(|(k, v)| k == "state" && v == csrf);
                if !state_ok {
                    let _ = sock.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                    continue;
                }
                return Ok((pairs, sock));
            }
        }
    }
}

async fn respond(mut sock: tokio::net::TcpStream, title: &str, text: &str) {
    let body = page(title, text);
    let resp = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = sock.write_all(resp.as_bytes()).await;
    let _ = sock.shutdown().await;
}

/// Sign in with Google: opens the browser, waits for the loopback redirect,
/// exchanges the code, and sets up the "JenderalCode Cloud AI" provider.
#[tauri::command]
pub async fn cloud_sign_in(state: State<'_, AppState>) -> CmdResult<CloudAccount> {
    let verifier = random_url_safe(48)?;
    let csrf = random_url_safe(24)?;
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();

    let mut login = url::Url::parse(&format!("{CLOUD_URL}/desktop/login")).map_err(|e| e.to_string())?;
    login
        .query_pairs_mut()
        .append_pair("port", &port.to_string())
        .append_pair("state", &csrf)
        .append_pair("code_challenge", &pkce_challenge(&verifier))
        .append_pair("code_challenge_method", "S256")
        .append_pair("device", &device_name());

    let (cancel_tx, cancel_rx) = oneshot::channel();
    if let Some(old) = PENDING.lock().unwrap().replace(cancel_tx) {
        let _ = old.send(());
    }
    crate::remote::open_in_browser(login.as_str()).await?;

    let waited = tokio::select! {
        r = tokio::time::timeout(SIGN_IN_TIMEOUT, wait_callback(listener, &csrf)) => r,
        _ = cancel_rx => return Err("cancelled".into()),
    };
    PENDING.lock().unwrap().take();
    let (pairs, sock) = waited.map_err(|_| "Sign-in timed out. Try again.".to_string())??;
    let param = |k: &str| pairs.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());

    // `wait_callback` only returns a request with our state; checked again.
    if param("state").as_deref() != Some(csrf.as_str()) {
        respond(sock, "Login gagal", "Permintaan tidak sah. Ulangi dari aplikasi JenderalCode.").await;
        return Err("Sign-in failed: state mismatch".into());
    }
    if let Some(e) = param("error") {
        let desc = param("error_description").unwrap_or_else(|| e.clone());
        respond(sock, "Login gagal", &desc).await;
        return Err(format!("Sign-in failed: {desc}"));
    }
    let Some(code) = param("code") else {
        respond(sock, "Login gagal", "Kode login tidak diterima.").await;
        return Err("Sign-in failed: no code".into());
    };

    let resp = http()?
        .post(format!("{CLOUD_URL}/api/desktop/token"))
        .json(&serde_json::json!({ "code": code, "code_verifier": verifier }))
        .send()
        .await;
    let result: CmdResult<TokenResponse> = match resp {
        Ok(r) if r.status().is_success() => r.json().await.map_err(|e| format!("bad response: {e}")),
        Ok(r) => Err(api_error(r).await),
        Err(e) => Err(format!("network: {e}")),
    };
    let tr = match result {
        Ok(tr) => tr,
        Err(e) => {
            respond(sock, "Login gagal", &e).await;
            return Err(format!("Sign-in failed: {e}"));
        }
    };
    respond(
        sock,
        "Berhasil masuk",
        &format!("Masuk sebagai {}. Silakan kembali ke aplikasi JenderalCode.", tr.account.user.email),
    )
    .await;

    install_provider(&state, &tr.token).await?;
    set_signed_in_email(&state, Some(&tr.account.user.email)).await;
    Ok(tr.account)
}

#[tauri::command]
pub fn cloud_cancel_sign_in() {
    if let Some(tx) = PENDING.lock().unwrap().take() {
        let _ = tx.send(());
    }
}

/// Adds (or re-enables) the "JenderalCode Cloud AI" provider with `token` and
/// makes sure the plan models are selectable even before a purchase (the
/// router lists only models covered by an active pass).
async fn install_provider(state: &AppState, token: &str) -> CmdResult<()> {
    let now = chrono::Utc::now().timestamp_millis();
    let existing = state.db.get_provider(CLOUD_PROVIDER_ID).map_err(|e| e.to_string())?;
    state.creds.set(&cred_ref(), token).await.map_err(|e| e.to_string())?;
    let provider = ProviderConfig {
        id: CLOUD_PROVIDER_ID.into(),
        name: CLOUD_PROVIDER_NAME.into(),
        kind: ProviderKind::OpenAiCompatible,
        base_url: format!("{CLOUD_URL}/v1"),
        enabled: true,
        created_at: existing.as_ref().map(|p| p.created_at).unwrap_or(now),
        updated_at: now,
        extra: existing.map(|p| p.extra).unwrap_or(serde_json::Value::Null),
        credential_ref: Some(cred_ref()),
    };
    state.db.save_provider(&provider).map_err(|e| e.to_string())?;
    let mut models: Vec<String> = cloud_plans_inner(state)
        .await
        .map(|p| p.into_iter().flat_map(|p| p.models).collect())
        .unwrap_or_default();
    if models.is_empty() {
        models.push(CLOUD_DEFAULT_MODEL.into());
    }
    models.sort();
    models.dedup();
    for m in models {
        state
            .db
            .save_custom_model(CLOUD_PROVIDER_ID, &m, None, None, None)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Forget the device token locally; the provider stays (disabled) so
/// sessions that used it keep their model and work again after sign-in.
async fn forget_local(state: &AppState) -> CmdResult<()> {
    let _ = state.creds.delete(&cred_ref()).await;
    set_signed_in_email(state, None).await;
    if let Some(mut p) = state.db.get_provider(CLOUD_PROVIDER_ID).map_err(|e| e.to_string())? {
        p.credential_ref = None;
        p.enabled = false;
        p.updated_at = chrono::Utc::now().timestamp_millis();
        state.db.save_provider(&p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn cloud_sign_out(state: State<'_, AppState>) -> CmdResult<()> {
    if let Ok(tok) = token(&state).await {
        // Best effort: revoke on the router; forget locally regardless.
        if let Ok(c) = http() {
            let _ = c
                .post(format!("{CLOUD_URL}/api/desktop/logout"))
                .bearer_auth(tok)
                .send()
                .await;
        }
    }
    // Paired phones belong to this account: unpair them and sign the
    // phone app out too.
    state.remote.sign_out_phones().await;
    forget_local(&state).await
}

// ---------------------------------------------------------------- account

/// `None` when not signed in. A token the router no longer accepts is
/// forgotten (signed out elsewhere or revoked by an admin).
#[tauri::command]
pub async fn cloud_account(state: State<'_, AppState>) -> CmdResult<Option<CloudAccount>> {
    account(&state).await
}

/// The signed-in account (`None` when not signed in); also answers the
/// phone's `cloud.account` (docs/REMOTE_PROTOCOL.md §6.11).
pub(crate) async fn account(state: &AppState) -> CmdResult<Option<CloudAccount>> {
    if token(state).await.is_err() {
        return Ok(None);
    }
    match get::<CloudAccount>(state, "/api/desktop/account").await {
        Ok(a) => {
            set_signed_in_email(state, Some(&a.user.email)).await;
            Ok(Some(a))
        }
        Err(e) if e.starts_with("unauthorized") => {
            forget_local(state).await?;
            Ok(None)
        }
        Err(e) => Err(e),
    }
}

async fn cloud_plans_inner(state: &AppState) -> CmdResult<Vec<CloudPlan>> {
    Ok(get::<PlansResponse>(state, "/api/desktop/plans").await?.plans)
}

#[tauri::command]
pub async fn cloud_plans(state: State<'_, AppState>) -> CmdResult<Vec<CloudPlan>> {
    cloud_plans_inner(&state).await
}

#[tauri::command]
pub async fn cloud_create_order(state: State<'_, AppState>, plan_code: String) -> CmdResult<CloudOrder> {
    let tok = token(&state).await?;
    let resp = http()?
        .post(format!("{CLOUD_URL}/api/desktop/orders"))
        .bearer_auth(tok)
        .json(&serde_json::json!({ "plan_code": plan_code }))
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if !resp.status().is_success() {
        return Err(api_error(resp).await);
    }
    let o: OrderResponse = resp.json().await.map_err(|e| format!("bad response: {e}"))?;
    Ok(with_qr(o.order))
}

fn valid_order_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[tauri::command]
pub async fn cloud_order(state: State<'_, AppState>, id: String) -> CmdResult<CloudOrder> {
    if !valid_order_id(&id) {
        return Err("invalid_request: bad order id".into());
    }
    Ok(with_qr(get::<OrderResponse>(&state, &format!("/api/desktop/orders/{id}")).await?.order))
}

/// This month's usage history of the signed-in account.
#[tauri::command]
pub async fn cloud_usage(state: State<'_, AppState>) -> CmdResult<CloudUsage> {
    get::<CloudUsage>(&state, "/api/desktop/usage").await
}

#[tauri::command]
pub async fn cloud_orders(state: State<'_, AppState>) -> CmdResult<Vec<CloudOrder>> {
    Ok(get::<OrdersResponse>(&state, "/api/desktop/orders").await?.orders)
}

/// An API key of the signed-in account for other AI agents (OpenCode, Claude
/// Code, …): `GET /api/desktop/keys`. Device tokens are never listed.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudApiKey {
    pub id: i64,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    #[serde(default)]
    pub has_secret: bool,
    #[serde(default)]
    pub last_used_at: Option<String>,
    #[serde(default)]
    pub requests_30d: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudApiKeys {
    pub keys: Vec<CloudApiKey>,
    pub max_keys: u32,
}

/// A key just created: its plaintext is returned once (and again only via
/// `cloud_reveal_api_key`).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CloudNewApiKey {
    pub key: CloudApiKey,
    pub plaintext: String,
}

/// Key names: trimmed, control characters dropped, ≤40 characters.
fn clean_key_name(name: &str) -> String {
    let name: String = name.chars().map(|c| if c.is_control() { ' ' } else { c }).collect();
    let name = name.split_whitespace().collect::<Vec<_>>().join(" ");
    name.chars().take(40).collect::<String>().trim().to_string()
}

#[tauri::command]
pub async fn cloud_api_keys(state: State<'_, AppState>) -> CmdResult<CloudApiKeys> {
    get::<CloudApiKeys>(&state, "/api/desktop/keys").await
}

#[tauri::command]
pub async fn cloud_create_api_key(state: State<'_, AppState>, name: String) -> CmdResult<CloudNewApiKey> {
    let name = clean_key_name(&name);
    if name.is_empty() {
        return Err("bad_request: give the key a name".into());
    }
    let tok = token(&state).await?;
    let resp = http()?
        .post(format!("{CLOUD_URL}/api/desktop/keys"))
        .bearer_auth(tok)
        .json(&serde_json::json!({ "name": name }))
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if !resp.status().is_success() {
        return Err(api_error(resp).await);
    }
    resp.json().await.map_err(|e| format!("bad response: {e}"))
}

#[tauri::command]
pub async fn cloud_reveal_api_key(state: State<'_, AppState>, id: i64) -> CmdResult<String> {
    if id <= 0 {
        return Err("not_found: no such key".into());
    }
    #[derive(Deserialize)]
    struct R {
        plaintext: String,
    }
    Ok(get::<R>(&state, &format!("/api/desktop/keys/{id}/reveal")).await?.plaintext)
}

#[tauri::command]
pub async fn cloud_revoke_api_key(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    if id <= 0 {
        return Err("not_found: no such key".into());
    }
    let tok = token(&state).await?;
    let resp = http()?
        .delete(format!("{CLOUD_URL}/api/desktop/keys/{id}"))
        .bearer_auth(tok)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    if !resp.status().is_success() {
        return Err(api_error(resp).await);
    }
    Ok(())
}

/// Opens the hosted payment page of one of the user's orders in the system
/// browser. Takes an order id, not a URL: the URL comes from the router.
#[tauri::command]
pub async fn cloud_open_payment(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let order = cloud_order(state, id).await?;
    let url = order.payment_url.ok_or("This order has no payment page.")?;
    let parsed = url::Url::parse(&url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "https" {
        return Err("Refusing a non-https payment page.".into());
    }
    crate::remote::open_in_browser(parsed.as_str()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_names_are_cleaned() {
        assert_eq!(clean_key_name("  OpenCode \t laptop\n"), "OpenCode laptop");
        assert_eq!(clean_key_name("a\u{0}b"), "a b");
        assert_eq!(clean_key_name(&"x".repeat(60)).len(), 40);
        assert_eq!(clean_key_name(" \t "), "");
    }

    /// Local programs cannot end or stall the sign-in: wrong paths and
    /// states get an error page, idle sockets are ignored, and the real
    /// callback still arrives.
    #[tokio::test]
    async fn callback_ignores_stray_and_idle_connections() {
        use tokio::net::TcpStream;
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let waiting = tokio::spawn(async move { wait_callback(listener, "good-state").await });

        let _idle = TcpStream::connect(addr).await.unwrap();
        async fn get(addr: std::net::SocketAddr, target: &str) -> String {
            let mut s = TcpStream::connect(addr).await.unwrap();
            s.write_all(format!("GET {target} HTTP/1.1\r\nHost: x\r\n\r\n").as_bytes()).await.unwrap();
            let mut out = String::new();
            let _ = tokio::time::timeout(Duration::from_secs(5), s.read_to_string(&mut out)).await;
            out
        }
        assert!(get(addr, "/callback?state=evil&code=x").await.starts_with("HTTP/1.1 400"));
        assert!(get(addr, "/callback?code=x").await.starts_with("HTTP/1.1 400"));
        assert!(get(addr, "/favicon.ico").await.starts_with("HTTP/1.1 404"));
        assert!(!waiting.is_finished());

        let mut real = TcpStream::connect(addr).await.unwrap();
        real.write_all(b"GET /callback?state=good-state&code=abc HTTP/1.1\r\n\r\n").await.unwrap();
        let (pairs, _sock) = tokio::time::timeout(Duration::from_secs(5), waiting).await.unwrap().unwrap().unwrap();
        assert!(pairs.contains(&("code".into(), "abc".into())));
    }

    #[test]
    fn same_email_ignores_case_and_spaces() {
        assert!(same_email("Mhs@Unsoed.ac.id", " mhs@unsoed.ac.id"));
        assert!(!same_email("a@gmail.com", "b@gmail.com"));
    }

    #[test]
    fn pkce_matches_rfc7636_example() {
        // RFC 7636 appendix B.
        assert_eq!(
            pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn verifier_is_url_safe_and_long_enough() {
        let v = random_url_safe(48).unwrap();
        assert!((43..=128).contains(&v.len()));
        assert!(v.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    }

    #[test]
    fn order_ids_are_checked() {
        assert!(valid_order_id("JC-20261211-8F3K2Q"));
        assert!(!valid_order_id("../keys"));
        assert!(!valid_order_id(""));
    }

    #[test]
    fn order_without_qris_has_no_qr() {
        let o: CloudOrder = serde_json::from_value(serde_json::json!({
            "id": "JC-1", "plan_code": "daily-400", "amount_idr": 10000,
            "status": "pending", "created_at": "2026-12-11T00:00:00Z", "qr_svg": "<svg/>"
        }))
        .unwrap();
        assert!(o.qr_svg.is_none());
        assert!(with_qr(o).qr_svg.is_none());
    }
}
