//! Auto-update from GitHub Releases (tauri-plugin-updater).
//!
//! - At start (after a short delay) and every 6 hours we look for a newer version.
//!   The start-up check asks "update now?" in a dialog; later checks only relabel the
//!   tray item, so nothing pops up over the game.
//! - Tray "Check for updates" and the settings page check on demand.
//! - Every update is signed: the public key is in tauri.conf.json, the private key never
//!   leaves the release machine. A file that doesn't match the signature is refused.

use std::time::Duration;

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

use crate::{refresh_tray, tr, AppState};

const FIRST_CHECK_DELAY: Duration = Duration::from_secs(10);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// Looks for a newer version; remembers it for the tray menu.
async fn check(app: &AppHandle) -> Result<Option<String>, String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?;
    let version = update.map(|u| u.version);
    *app.state::<AppState>().update_version.lock().unwrap() = version.clone();
    refresh_tray(app);
    Ok(version)
}

/// Downloads, verifies and installs the update, then restarts into it.
async fn install(app: &AppHandle) -> Result<(), String> {
    let update = app
        .updater()
        .map_err(|e| e.to_string())?
        .check()
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| tr("ไม่มีอัปเดต", "No update available"))?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // Windows normally exits for the installer before getting here.
    app.restart();
}

fn error_dialog(app: &AppHandle, err: &str) {
    app.dialog()
        .message(format!("{}\n{err}", tr("อัปเดตไม่สำเร็จ", "The update failed.")))
        .title("PoE Lite Overlay")
        .kind(MessageDialogKind::Error)
        .show(|_| {});
}

/// "Version X is available. Update now?" and install on yes.
fn ask_to_install(app: &AppHandle, version: &str) {
    let current = app.package_info().version.to_string();
    let handle = app.clone();
    app.dialog()
        .message(tr(
            &format!("มีเวอร์ชันใหม่ {version} (ตอนนี้ใช้ {current})\nอัปเดตเลยไหม? โปรแกรมจะเปิดใหม่เองหลังติดตั้ง"),
            &format!("Version {version} is available (you have {current}).\nUpdate now? The app restarts by itself after installing."),
        ))
        .title("PoE Lite Overlay")
        .kind(MessageDialogKind::Info)
        .buttons(MessageDialogButtons::OkCancelCustom(tr("อัปเดตเลย", "Update now"), tr("ไว้ทีหลัง", "Later")))
        .show(move |yes| {
            if yes {
                tauri::async_runtime::spawn(async move {
                    if let Err(e) = install(&handle).await {
                        error_dialog(&handle, &e);
                    }
                });
            }
        });
}

/// Start-up check (with the dialog) and quiet periodic checks.
pub fn start_background_checks(app: &AppHandle) {
    // Dev builds have nothing to update to.
    if cfg!(debug_assertions) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio_sleep(FIRST_CHECK_DELAY).await;
        if let Ok(Some(v)) = check(&app).await {
            ask_to_install(&app, &v);
        }
        loop {
            tokio_sleep(CHECK_EVERY).await;
            let _ = check(&app).await;
        }
    });
}

async fn tokio_sleep(d: Duration) {
    // tauri's async runtime is tokio; avoid a direct tokio dependency.
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

/// Tray "Check for updates" / "Update to version X".
pub fn check_from_menu(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        match check(&app).await {
            Ok(Some(v)) => ask_to_install(&app, &v),
            Ok(None) => {
                app.dialog()
                    .message(tr(
                        &format!("เป็นเวอร์ชันล่าสุดแล้ว ({})", app.package_info().version),
                        &format!("You have the latest version ({}).", app.package_info().version),
                    ))
                    .title("PoE Lite Overlay")
                    .show(|_| {});
            }
            Err(e) => error_dialog(&app, &e),
        }
    });
}

/// Settings page: newer version or None.
#[tauri::command]
pub async fn update_check(app: AppHandle) -> Result<Option<String>, String> {
    check(&app).await
}

/// Settings page: install the newer version (the app restarts).
#[tauri::command]
pub async fn update_install(app: AppHandle) -> Result<(), String> {
    install(&app).await
}
