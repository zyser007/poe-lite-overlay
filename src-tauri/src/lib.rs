mod stash;
mod update;
#[cfg(windows)]
mod win;

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_opener::OpenerExt;

const OVERLAY: &str = "overlay";
const STASH: &str = "stash";
/// Must match `additionalBrowserArgs` of the overlay window in tauri.conf.json:
/// all webviews of one app share a WebView2 environment, which needs identical args.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-gpu --in-process-gpu";

/// Only these URL prefixes may be requested through the backend.
const ALLOWED_API: [&str; 4] = [
    "https://www.pathofexile.com/api/",
    "https://poe.ninja/",
    "https://www.poewiki.net/w/api.php?",
    "https://www.poe2wiki.net/w/api.php?",
];
const ALLOWED_OPEN: [&str; 2] = [
    "https://www.pathofexile.com/trade/",
    "https://www.pathofexile.com/trade2/",
];

#[derive(Default)]
struct AppState {
    /// The game window to give focus back to when the overlay closes.
    game_hwnd: Mutex<Option<isize>>,
    last_trigger: Mutex<Option<Instant>>,
    /// Where the user dragged the overlay to; when set, it always opens there.
    pinned: Mutex<Option<(i32, i32)>>,
    /// True between the title bar being grabbed and the overlay hiding.
    dragging: Mutex<bool>,
    /// The price-check hotkey, as an accelerator string ("Ctrl+D").
    hotkey: Mutex<String>,
    /// The DPS hotkey (weapon DPS only, no trade requests); None = off.
    dps_hotkey: Mutex<Option<String>>,
    /// "th" / "en"; None until the user (or the page's auto-detect) picks one.
    language: Mutex<Option<String>>,
    /// A newer version found by the updater, shown in the tray menu.
    pub(crate) update_version: Mutex<Option<String>>,
}

const DEFAULT_HOTKEY: &str = "Ctrl+D";
const SETTINGS_FILE: &str = "settings.json";
const TRAY_ID: &str = "main";
/// App data folder of version 0.1 (identifier "local.poe-lite-overlay"), migrated once.
const OLD_DATA_DIR: &str = "local.poe-lite-overlay";

/// UI language for texts made in Rust (tray menu, dialogs, errors).
static ENGLISH: AtomicBool = AtomicBool::new(false);

/// Picks the Thai or English text for the current language.
pub(crate) fn tr(th: &str, en: &str) -> String {
    if ENGLISH.load(Ordering::Relaxed) { en } else { th }.to_string()
}

fn set_language(state: &AppState, lang: Option<String>) {
    ENGLISH.store(lang.as_deref() == Some("en"), Ordering::Relaxed);
    *state.language.lock().unwrap() = lang;
}

#[derive(Serialize, Deserialize, Default)]
struct Settings {
    #[serde(default)]
    hotkey: Option<String>,
    /// Second hotkey that only shows a weapon's DPS. Off unless the user sets one.
    #[serde(default)]
    dps_hotkey: Option<String>,
    #[serde(default)]
    language: Option<String>,
    /// Keep a local log of price checks (for reporting a wrong price). Off unless turned on.
    #[serde(default)]
    price_log: bool,
}

fn settings_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    Some(app.path().app_data_dir().ok()?.join(SETTINGS_FILE))
}

fn load_settings(app: &AppHandle) -> Settings {
    settings_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let settings = Settings {
        hotkey: Some(state.hotkey.lock().unwrap().clone()),
        dps_hotkey: state.dps_hotkey.lock().unwrap().clone(),
        language: state.language.lock().unwrap().clone(),
        price_log: stash::price_log_enabled(),
    };
    let path = settings_path(app).ok_or("no app data folder")?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(path, serde_json::to_string_pretty(&settings).unwrap()).map_err(|e| e.to_string())
}

/// Version 0.1 kept its files under another identifier. Copy them over once, so an
/// update keeps the hotkey, window position, stash history and price log.
fn migrate_old_data(app: &AppHandle) {
    let Ok(new_dir) = app.path().app_data_dir() else { return };
    if new_dir.join(SETTINGS_FILE).exists() {
        return;
    }
    let Some(old_dir) = new_dir.parent().map(|p| p.join(OLD_DATA_DIR)) else { return };
    let Ok(entries) = std::fs::read_dir(&old_dir) else { return };
    let _ = std::fs::create_dir_all(&new_dir);
    for e in entries.flatten() {
        if e.path().is_file() {
            let _ = std::fs::copy(e.path(), new_dir.join(e.file_name()));
        }
    }
    // 0.1 was Thai only: keep it Thai for whoever used it.
    let path = new_dir.join(SETTINGS_FILE);
    let mut settings: Settings = std::fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    settings.language.get_or_insert_with(|| "th".into());
    let _ = std::fs::write(&path, serde_json::to_string_pretty(&settings).unwrap());
}

/// Parses and sanity-checks a hotkey. Rejected: bare keys (they'd fire while typing in
/// chat), Win-key combos (releasing Win opens the Start menu), and the copy keys we send.
fn parse_hotkey(s: &str) -> Result<Shortcut, String> {
    let sc: Shortcut = s
        .parse()
        .map_err(|e| format!("{} \"{s}\": {e}", tr("อ่านปุ่มไม่ได้", "Can't read the key")))?;
    let m = sc.mods;
    let fkey = matches!(
        sc.key,
        Code::F1 | Code::F2 | Code::F3 | Code::F4 | Code::F5 | Code::F6 | Code::F7 | Code::F8
            | Code::F9 | Code::F10 | Code::F11 | Code::F12 | Code::F13 | Code::F14 | Code::F15
            | Code::F16 | Code::F17 | Code::F18 | Code::F19 | Code::F20 | Code::F21 | Code::F22
            | Code::F23 | Code::F24
    );
    if m.contains(Modifiers::SUPER) {
        return Err(tr("ใช้ปุ่ม Windows ไม่ได้", "The Windows key can't be used."));
    }
    if !fkey && !m.intersects(Modifiers::CONTROL | Modifiers::ALT) {
        return Err(tr(
            "ต้องกด Ctrl หรือ Alt ร่วมด้วย (ยกเว้นปุ่ม F1–F24)",
            "Add Ctrl or Alt (F1–F24 can be used alone).",
        ));
    }
    if sc.key == Code::KeyC && m.contains(Modifiers::CONTROL) {
        return Err(tr(
            "Ctrl+C / Ctrl+Alt+C เป็นปุ่ม copy ไอเทมที่โปรแกรมส่งให้เกม",
            "Ctrl+C / Ctrl+Alt+C is the item copy key the app sends to the game.",
        ));
    }
    if sc.key == Code::F4 && m.contains(Modifiers::ALT) {
        return Err(tr("Alt+F4 ใช้ปิดโปรแกรม", "Alt+F4 closes programs."));
    }
    Ok(sc)
}

/// Tray menu in the current language; the update item names a newer version if found.
fn build_tray_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let update = app.state::<AppState>().update_version.lock().unwrap().clone();
    let update_label = match update {
        Some(v) => tr(&format!("อัปเดตเป็นเวอร์ชัน {v}"), &format!("Update to version {v}")),
        None => tr("ตรวจสอบอัปเดต", "Check for updates"),
    };
    let settings = MenuItem::with_id(app, "settings", tr("ตั้งค่า", "Settings"), true, None::<&str>)?;
    let stash = MenuItem::with_id(app, "stash", "Stash Tracker (beta)", true, None::<&str>)?;
    let update = MenuItem::with_id(app, "update", update_label, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", tr("ออก", "Quit"), true, None::<&str>)?;
    Menu::with_items(app, &[&settings, &stash, &update, &quit])
}

/// Re-labels the tray (menu + tooltip) after a language, hotkey or update change.
pub(crate) fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id(TRAY_ID) else { return };
    if let Ok(menu) = build_tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    let _ = tray.set_tooltip(Some(tray_tooltip(app)));
}

fn tray_tooltip(app: &AppHandle) -> String {
    let state = app.state::<AppState>();
    let hotkey = state.hotkey.lock().unwrap().clone();
    let dps = state.dps_hotkey.lock().unwrap().clone();
    match dps {
        Some(dps) => format!("PoE Lite Overlay ({hotkey} · DPS {dps})"),
        None => format!("PoE Lite Overlay ({hotkey})"),
    }
}

/// True when `sc` is the DPS hotkey (otherwise it's the price check).
fn is_dps_shortcut(app: &AppHandle, sc: &Shortcut) -> bool {
    let dps = app.state::<AppState>().dps_hotkey.lock().unwrap().clone();
    dps.and_then(|d| parse_hotkey(&d).ok()).is_some_and(|d| d.id() == sc.id())
}

/// Registers the current hotkeys again if a key capture left them off.
fn resume_hotkey(app: &AppHandle) {
    let state = app.state::<AppState>();
    let current = state.hotkey.lock().unwrap().clone();
    let dps = state.dps_hotkey.lock().unwrap().clone();
    let gs = app.global_shortcut();
    for key in std::iter::once(current).chain(dps) {
        if let Ok(sc) = parse_hotkey(&key) {
            if !gs.is_registered(sc) {
                let _ = gs.register(sc);
            }
        }
    }
}

#[derive(Serialize)]
struct SettingsView {
    hotkey: String,
    dps_hotkey: Option<String>,
    language: Option<String>,
    version: String,
    price_log: bool,
}

#[tauri::command]
fn app_settings_get(app: AppHandle, state: State<'_, AppState>) -> SettingsView {
    SettingsView {
        hotkey: state.hotkey.lock().unwrap().clone(),
        dps_hotkey: state.dps_hotkey.lock().unwrap().clone(),
        language: state.language.lock().unwrap().clone(),
        version: app.package_info().version.to_string(),
        price_log: stash::price_log_enabled(),
    }
}

/// Turns the local price-check log on or off; turning it off deletes the log files.
#[tauri::command]
fn price_log_set(app: AppHandle, enabled: bool) -> Result<(), String> {
    stash::set_price_log(&app, enabled);
    save_settings(&app)
}

/// Saves the UI language, relabels the tray and tells every open window.
#[tauri::command]
fn language_set(app: AppHandle, state: State<'_, AppState>, language: String) -> Result<(), String> {
    if language != "th" && language != "en" {
        return Err(format!("unknown language: {language}"));
    }
    set_language(&state, Some(language.clone()));
    save_settings(&app)?;
    refresh_tray(&app);
    use tauri::Emitter;
    let _ = app.emit("language-changed", language);
    Ok(())
}

/// While the settings page records a new key, the old one is released so that pressing
/// it (or any combo another app owns) reaches the page instead of being swallowed.
#[tauri::command]
fn hotkey_capture(app: AppHandle, active: bool) {
    if active {
        let _ = app.global_shortcut().unregister_all();
    } else {
        resume_hotkey(&app);
    }
}

/// Switches the price-check hotkey, or with `target: "dps"` the DPS hotkey (an empty
/// `hotkey` turns that one off). On failure (e.g. another program owns the combo) the
/// old keys stay active.
#[tauri::command]
fn hotkey_set(app: AppHandle, state: State<'_, AppState>, hotkey: String, target: Option<String>) -> Result<String, String> {
    let dps = target.as_deref() == Some("dps");
    let gs = app.global_shortcut();
    if dps && hotkey.is_empty() {
        if let Some(old) = state.dps_hotkey.lock().unwrap().take() {
            if let Ok(sc) = parse_hotkey(&old) {
                let _ = gs.unregister(sc);
            }
        }
        save_settings(&app)?;
        refresh_tray(&app);
        return Ok(String::new());
    }
    let new = parse_hotkey(&hotkey)?;
    let other = if dps {
        Some(state.hotkey.lock().unwrap().clone())
    } else {
        state.dps_hotkey.lock().unwrap().clone()
    };
    if other.as_deref().and_then(|o| parse_hotkey(o).ok()).is_some_and(|o| o.id() == new.id()) {
        return Err(tr(
            &format!("{hotkey} ใช้กับอีกปุ่มลัดอยู่แล้ว"),
            &format!("{hotkey} is already the other hotkey"),
        ));
    }
    let _ = gs.unregister_all();
    if let Err(e) = gs.register(new) {
        resume_hotkey(&app);
        return Err(format!(
            "{}: {e}",
            tr(&format!("ใช้ {hotkey} ไม่ได้ (โปรแกรมอื่นอาจใช้อยู่)"), &format!("Can't use {hotkey} (another program may be using it)"))
        ));
    }
    if dps {
        *state.dps_hotkey.lock().unwrap() = Some(hotkey.clone());
    } else {
        *state.hotkey.lock().unwrap() = hotkey.clone();
    }
    resume_hotkey(&app);
    save_settings(&app)?;
    refresh_tray(&app);
    Ok(hotkey)
}

/// Overlay size in logical pixels (like PoE Overlay's evaluate window).
const OVERLAY_WIDTH: f64 = 560.0;
const OVERLAY_MAX_HEIGHT: f64 = 1000.0;
const POSITION_FILE: &str = "overlay-position.json";

fn load_pinned(app: &AppHandle) -> Option<(i32, i32)> {
    let path = app.path().app_data_dir().ok()?.join(POSITION_FILE);
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).ok()?).ok()?;
    Some((v.get("x")?.as_i64()? as i32, v.get("y")?.as_i64()? as i32))
}

fn save_pinned(app: &AppHandle, pos: Option<(i32, i32)>) {
    let Ok(dir) = app.path().app_data_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join(POSITION_FILE);
    match pos {
        Some((x, y)) => {
            let _ = std::fs::write(path, serde_json::json!({ "x": x, "y": y }).to_string());
        }
        None => {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// Called when the title bar is grabbed; moves from now on are the user's.
#[tauri::command]
fn overlay_drag_start(state: State<'_, AppState>) {
    *state.dragging.lock().unwrap() = true;
}

/// Largest overlay height (logical px) for the monitor the window is on.
fn max_height_for(w: &tauri::WebviewWindow) -> (f64, f64) {
    let mon = w.current_monitor().ok().flatten();
    let scale = mon.as_ref().map(|m| m.scale_factor()).unwrap_or(1.0);
    let screen_h = mon.as_ref().map(|m| m.size().height as f64 / scale).unwrap_or(1080.0);
    (OVERLAY_MAX_HEIGHT.min(screen_h - 40.0).max(300.0), scale)
}

/// The page measured its content: make the window exactly that tall (up to the max),
/// and keep it on screen if it grew past the bottom edge.
#[tauri::command]
fn overlay_resize(app: AppHandle, height: f64) {
    let Some(w) = app.get_webview_window(OVERLAY) else { return };
    let (max_h, scale) = max_height_for(&w);
    let h = height.ceil().clamp(160.0, max_h);
    let _ = w.set_size(tauri::LogicalSize::new(OVERLAY_WIDTH, h));
    if let (Ok(pos), Ok(Some(mon))) = (w.outer_position(), w.current_monitor()) {
        let bottom = mon.position().y + mon.size().height as i32;
        let ph = (h * scale) as i32;
        if pos.y + ph > bottom {
            let _ = w.set_position(tauri::PhysicalPosition::new(pos.x, (bottom - ph).max(mon.position().y)));
        }
    }
}

/// Forget the dragged position: open next to the cursor again.
#[tauri::command]
fn overlay_unpin(app: AppHandle, state: State<'_, AppState>) {
    *state.pinned.lock().unwrap() = None;
    save_pinned(&app, None);
}

pub(crate) struct Http(pub(crate) reqwest::Client);

#[derive(Clone, Serialize)]
struct PriceCheckPayload {
    text: String,
    game: &'static str,
    /// Opened with the DPS hotkey: show the weapon's DPS only, no price search.
    dps: bool,
}

#[derive(Serialize)]
pub(crate) struct HttpResponse {
    status: u16,
    headers: HashMap<String, String>,
    body: String,
}

pub(crate) async fn to_http_response(resp: reqwest::Response) -> Result<HttpResponse, String> {
    let status = resp.status().as_u16();
    let headers = resp
        .headers()
        .iter()
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.as_str().to_string(), v.to_string())))
        .collect();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(HttpResponse { status, headers, body })
}

/// HTTP goes through Rust so we can set a proper User-Agent and avoid CORS.
#[tauri::command]
async fn poe_request(
    http: State<'_, Http>,
    method: String,
    url: String,
    body: Option<String>,
) -> Result<HttpResponse, String> {
    if !ALLOWED_API.iter().any(|p| url.starts_with(p)) {
        return Err(format!("blocked url: {url}"));
    }
    let req = match method.as_str() {
        "GET" => http.0.get(&url),
        "POST" => http
            .0
            .post(&url)
            .header("Content-Type", "application/json")
            .body(body.unwrap_or_default()),
        other => return Err(format!("unsupported method: {other}")),
    };
    let resp = req.send().await.map_err(|e| e.to_string())?;
    to_http_response(resp).await
}

/// Opens (or focuses) the stash tracker window. It is created on demand and destroyed
/// when closed, so it costs no memory while you are only using the price checker.
fn open_stash_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(STASH) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(app, STASH, WebviewUrl::App("stash.html".into()))
        .title("Stash Tracker (beta) — PoE Lite Overlay")
        .inner_size(1000.0, 700.0)
        .min_inner_size(720.0, 480.0)
        .additional_browser_args(BROWSER_ARGS)
        .build();
    if let Err(e) = built {
        eprintln!("failed to open stash window: {e}");
    }
}

/// Asks WebView2 to trim memory while the overlay is hidden (ICoreWebView2_19).
/// Chromium drops caches and compacts the JS heap at the Low level.
fn set_low_memory(w: &tauri::WebviewWindow, low: bool) {
    #[cfg(windows)]
    {
        let _ = w.with_webview(move |wv| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            let level = if low {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            };
            if let Ok(core) = wv.controller().CoreWebView2() {
                if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                    let _ = core19.SetMemoryUsageTargetLevel(level);
                }
            }
        });
    }
    #[cfg(not(windows))]
    let _ = (w, low);
}

fn hide_window(w: &tauri::WebviewWindow) {
    let _ = w.hide();
    set_low_memory(w, true);
    // Closed in the middle of recording a new hotkey: keep the old one working.
    resume_hotkey(w.app_handle());
}

/// Hides the overlay and hands focus back to the game (used for Esc).
#[tauri::command]
fn hide_overlay(app: AppHandle, state: State<'_, AppState>) {
    if let Some(w) = app.get_webview_window(OVERLAY) {
        hide_window(&w);
    }
    let hwnd = state.game_hwnd.lock().unwrap().take();
    #[cfg(windows)]
    if let Some(h) = hwnd {
        win::focus(h);
    }
    #[cfg(not(windows))]
    let _ = hwnd;
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    if !ALLOWED_OPEN.iter().any(|p| url.starts_with(p)) {
        return Err(format!("blocked url: {url}"));
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| e.to_string())
}

#[cfg(windows)]
fn copy_item_text() -> Option<String> {
    let mut cb = arboard::Clipboard::new().ok()?;
    let previous = cb.get_text().ok();
    let _ = cb.clear();
    let wait = |cb: &mut arboard::Clipboard| {
        for _ in 0..25 {
            std::thread::sleep(Duration::from_millis(16));
            if let Ok(t) = cb.get_text() {
                if !t.is_empty() {
                    return Some(t);
                }
            }
        }
        None
    };
    win::send_advanced_copy();
    let mut text = wait(&mut cb);
    if text.is_none() {
        // Some items ignore Ctrl+Alt+C (PoE2 socketables: Alt is "Inspect"); plain copy
        // still works there, just without mod tiers.
        win::send_plain_copy();
        text = wait(&mut cb);
    }
    // Put back whatever the user had on the clipboard.
    if let Some(prev) = previous {
        let _ = cb.set_text(prev);
    }
    text
}

#[cfg(windows)]
fn show_overlay_near_cursor(app: &AppHandle) {
    let Some(w) = app.get_webview_window(OVERLAY) else { return };
    let state = app.state::<AppState>();
    *state.dragging.lock().unwrap() = false;
    let pinned = *state.pinned.lock().unwrap();
    let (cx, cy) = win::cursor_pos();
    // Use the monitor under the pinned position if there is one, else under the cursor.
    let (ax, ay) = pinned.unwrap_or((cx, cy));
    let monitors = w.available_monitors().unwrap_or_default();
    let hit = monitors
        .iter()
        .find(|m| {
            let (p, s) = (m.position(), m.size());
            ax >= p.x && ax < p.x + s.width as i32 && ay >= p.y && ay < p.y + s.height as i32
        })
        .or_else(|| monitors.first());

    // Keep the last content-fitted height (the page resizes to fit after it renders),
    // never taller than this screen allows.
    let scale = hit.map(|m| m.scale_factor()).unwrap_or(1.0);
    let screen_h = hit.map(|m| m.size().height as f64 / scale).unwrap_or(1080.0);
    let max_h = OVERLAY_MAX_HEIGHT.min(screen_h - 40.0).max(300.0);
    let current_h = w.inner_size().map(|s| s.height as f64 / scale).unwrap_or(600.0);
    let height = current_h.clamp(160.0, max_h);
    let _ = w.set_size(tauri::LogicalSize::new(OVERLAY_WIDTH, height));
    let (ww, wh) = ((OVERLAY_WIDTH * scale) as i32, (height * scale) as i32);

    let (mut x, mut y) = match pinned {
        Some(p) => p,
        None => (cx + 24, cy - wh / 2),
    };
    if let Some(m) = hit {
        let (p, s) = (m.position(), m.size());
        let (left, top) = (p.x, p.y);
        let (right, bottom) = (p.x + s.width as i32, p.y + s.height as i32);
        if pinned.is_none() && x + ww > right {
            x = cx - 24 - ww; // not enough room on the right: open on the left
        }
        x = x.clamp(left, (right - ww).max(left));
        y = y.clamp(top, (bottom - wh).max(top));
    }
    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
    set_low_memory(&w, false);
    let _ = w.show();
    let _ = w.set_focus();
}

fn trigger_price_check(app: &AppHandle, dps: bool) {
    let state = app.state::<AppState>();
    {
        let mut last = state.last_trigger.lock().unwrap();
        if matches!(*last, Some(t) if t.elapsed() < Duration::from_millis(400)) {
            return;
        }
        *last = Some(Instant::now());
    }

    #[cfg(windows)]
    {
        use tauri::Emitter;

        let fg = win::foreground();
        // PoE2's window title is "Path of Exile 2", PoE1's is "Path of Exile".
        let game = if fg.title.starts_with("Path of Exile 2") {
            "poe2"
        } else if fg.title.starts_with("Path of Exile") {
            "poe1"
        } else {
            return;
        };
        let Some(text) = copy_item_text() else { return };
        if !text.contains("Rarity:") {
            return;
        }
        *state.game_hwnd.lock().unwrap() = Some(fg.hwnd);
        show_overlay_near_cursor(app);
        let _ = app.emit_to(OVERLAY, "price-check", PriceCheckPayload { text, game, dps });
    }
}

/// Shows the overlay on its settings page (tray menu).
fn open_settings(app: &AppHandle) {
    use tauri::Emitter;
    #[cfg(windows)]
    show_overlay_near_cursor(app);
    let _ = app.emit_to(OVERLAY, "open-settings", ());
}

pub fn run() {
    let http = reqwest::Client::builder()
        .user_agent(concat!(
            "PoeLiteOverlay/",
            env!("CARGO_PKG_VERSION"),
            " (desktop price checker; +https://github.com/zyser007/poe-lite-overlay)"
        ))
        .timeout(Duration::from_secs(15))
        .build()
        .expect("failed to build HTTP client");

    tauri::Builder::default()
        // Must be first: a second launch just shows the running copy's settings.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| open_settings(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                // Only our two hotkeys are ever registered: price check and (optional) DPS.
                .with_handler(move |app, shortcut, event| {
                    if event.state() == ShortcutState::Pressed {
                        let app = app.clone();
                        let dps = is_dps_shortcut(&app, shortcut);
                        // Off the event loop: copying waits on the clipboard.
                        std::thread::spawn(move || trigger_price_check(&app, dps));
                    }
                })
                .build(),
        )
        .manage(AppState::default())
        .manage(Http(http))
        .setup(move |app| {
            migrate_old_data(app.handle());
            let saved = load_settings(app.handle());
            set_language(&app.state::<AppState>(), saved.language.clone());
            // Off by default: also clears logs that versions up to 0.2.4 always wrote.
            stash::set_price_log(app.handle(), saved.price_log);
            let saved_dps = saved.dps_hotkey.clone();
            // Saved hotkey, falling back to Ctrl+D if it's missing, invalid or taken.
            let saved = saved.hotkey.filter(|s| parse_hotkey(s).is_ok());
            let mut hotkey = saved.unwrap_or_else(|| DEFAULT_HOTKEY.to_string());
            if app.global_shortcut().register(parse_hotkey(&hotkey)?).is_err() {
                eprintln!("hotkey {hotkey} unavailable, using {DEFAULT_HOTKEY}");
                hotkey = DEFAULT_HOTKEY.to_string();
                app.global_shortcut().register(parse_hotkey(&hotkey)?)?;
            }
            *app.state::<AppState>().hotkey.lock().unwrap() = hotkey.clone();
            // The DPS hotkey is optional: dropped if invalid, taken, or the same as the price key.
            let dps = saved_dps
                .filter(|d| parse_hotkey(d).is_ok_and(|sc| sc.id() != parse_hotkey(&hotkey).map(|p| p.id()).unwrap_or(0)))
                .filter(|d| app.global_shortcut().register(parse_hotkey(d).unwrap()).is_ok());
            *app.state::<AppState>().dps_hotkey.lock().unwrap() = dps;
            *app.state::<AppState>().pinned.lock().unwrap() = load_pinned(app.handle());

            let menu = build_tray_menu(app.handle())?;
            TrayIconBuilder::with_id(TRAY_ID)
                .icon(app.default_window_icon().cloned().expect("missing app icon"))
                .tooltip(tray_tooltip(app.handle()))
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "settings" => open_settings(app),
                    "stash" => open_stash_window(app),
                    "update" => update::check_from_menu(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            update::start_background_checks(app.handle());

            // The overlay starts hidden; let the page finish loading, then trim.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                if let Some(w) = handle.get_webview_window(OVERLAY) {
                    if !w.is_visible().unwrap_or(false) {
                        set_low_memory(&w, true);
                    }
                }
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != OVERLAY {
                return;
            }
            match event {
                // Clicking anywhere else closes the overlay.
                WindowEvent::Focused(false) => {
                    if let Some(w) = window.app_handle().get_webview_window(OVERLAY) {
                        hide_window(&w);
                    }
                }
                // The user dragged the title bar: remember where, and open there from now on.
                WindowEvent::Moved(pos) => {
                    let app = window.app_handle();
                    let state = app.state::<AppState>();
                    if *state.dragging.lock().unwrap() {
                        let p = (pos.x, pos.y);
                        *state.pinned.lock().unwrap() = Some(p);
                        save_pinned(app, Some(p));
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            poe_request,
            hide_overlay,
            open_url,
            overlay_drag_start,
            overlay_unpin,
            overlay_resize,
            app_settings_get,
            language_set,
            hotkey_set,
            hotkey_capture,
            update::update_check,
            update::update_install,
            stash::stash_session_set,
            stash::stash_session_status,
            stash::stash_session_clear,
            stash::stash_fetch,
            stash::stash_history_load,
            stash::stash_history_save,
            stash::price_log_append,
            price_log_set,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
