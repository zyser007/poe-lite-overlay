//! Stash access through the pathofexile.com website session (POESESSID).
//!
//! Safety rules enforced here, not in the web UI:
//! - The session id lives only in Windows Credential Manager; the UI can set/clear it
//!   and ask whether one exists, but can never read it back.
//! - The cookie is only ever sent to the stash endpoint below; the URL is built here.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, State};

use crate::{Http, HttpResponse};

const KEYRING_SERVICE: &str = "poe-lite-overlay";
const KEYRING_USER: &str = "POESESSID";
const STASH_URL: &str = "https://www.pathofexile.com/character-window/get-stash-items";
const HISTORY_FILE: &str = "stash-history.json";
/// Refuse to write absurd history files (keeps the app data folder sane).
const HISTORY_MAX_BYTES: usize = 20 * 1024 * 1024;

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_USER).map_err(|e| e.to_string())
}

fn read_session() -> Option<String> {
    entry().ok()?.get_password().ok()
}

/// A POESESSID is 32 hex characters.
fn looks_like_session(value: &str) -> bool {
    value.len() == 32 && value.chars().all(|c| c.is_ascii_hexdigit())
}

#[tauri::command]
pub fn stash_session_set(value: String) -> Result<(), String> {
    let value = value.trim();
    if !looks_like_session(value) {
        return Err(crate::tr("POESESSID ต้องเป็นตัวอักษร hex 32 ตัว", "POESESSID must be 32 hex characters."));
    }
    entry()?.set_password(value).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stash_session_status() -> bool {
    read_session().is_some()
}

#[tauri::command]
pub fn stash_session_clear() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

/// Fetches the tab list (`tabs = true`, plus tab 0's items) or one tab's items.
#[tauri::command]
pub async fn stash_fetch(
    http: State<'_, Http>,
    account: String,
    realm: String,
    league: String,
    tabs: bool,
    tab_index: u32,
) -> Result<HttpResponse, String> {
    if realm != "pc" && realm != "poe2" {
        return Err(format!("unsupported realm: {realm}"));
    }
    if account.is_empty() || league.is_empty() {
        return Err(crate::tr("ต้องใส่ account name และลีก", "Account name and league are required."));
    }
    let Some(session) = read_session() else {
        return Err(crate::tr("ยังไม่ได้ตั้งค่า POESESSID", "POESESSID is not set."));
    };
    let resp = http
        .0
        .get(STASH_URL)
        .query(&[
            ("accountName", account.as_str()),
            ("realm", realm.as_str()),
            ("league", league.as_str()),
            ("tabs", if tabs { "1" } else { "0" }),
            ("tabIndex", &tab_index.to_string()),
        ])
        .header("Cookie", format!("POESESSID={session}"))
        .header("Referer", "https://www.pathofexile.com/")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    crate::to_http_response(resp).await
}

fn history_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(HISTORY_FILE))
}

#[tauri::command]
pub fn stash_history_load(app: AppHandle) -> Result<String, String> {
    let path = history_path(&app)?;
    match std::fs::read_to_string(&path) {
        Ok(s) => Ok(s),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(e.to_string()),
    }
}

const PRICE_LOG_FILE: &str = "price-checks.jsonl";
const PRICE_LOG_OLD_FILE: &str = "price-checks.jsonl.old";
const PRICE_LOG_MAX_BYTES: u64 = 2 * 1024 * 1024;

/// Whether price checks are logged (a setting, off by default).
static PRICE_LOG: AtomicBool = AtomicBool::new(false);

pub(crate) fn price_log_enabled() -> bool {
    PRICE_LOG.load(Ordering::Relaxed)
}

/// Turns the price-check log on or off. Off removes the log files, so nothing is left
/// behind on PCs that never asked for it.
pub(crate) fn set_price_log(app: &AppHandle, enabled: bool) {
    PRICE_LOG.store(enabled, Ordering::Relaxed);
    if enabled {
        return;
    }
    if let Ok(dir) = app.path().app_data_dir() {
        for name in [PRICE_LOG_FILE, PRICE_LOG_OLD_FILE] {
            let _ = std::fs::remove_file(dir.join(name));
        }
    }
}

/// Appends one JSON line describing a price check (item text, unmatched mods, query, result).
/// Local only, for debugging bad prices; does nothing unless the log is turned on.
/// When the file passes 2 MB it is rotated to `.old`.
#[tauri::command]
pub fn price_log_append(app: AppHandle, line: String) -> Result<(), String> {
    use std::io::Write;
    if !price_log_enabled() {
        return Ok(());
    }
    if line.len() > 256 * 1024 || line.contains('\n') {
        return Err("invalid log line".into());
    }
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(PRICE_LOG_FILE);
    if std::fs::metadata(&path).map(|m| m.len() > PRICE_LOG_MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&path, dir.join(PRICE_LOG_OLD_FILE));
    }
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    writeln!(f, "{line}").map_err(|e| e.to_string())
}

#[tauri::command]
pub fn stash_history_save(app: AppHandle, json: String) -> Result<(), String> {
    if json.len() > HISTORY_MAX_BYTES {
        return Err("history file too large".into());
    }
    serde_json::from_str::<serde_json::Value>(&json).map_err(|e| format!("invalid json: {e}"))?;
    let path = history_path(&app)?;
    // Write to a temp file first so a crash never leaves a half-written history.
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, json).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &path).map_err(|e| e.to_string())
}
