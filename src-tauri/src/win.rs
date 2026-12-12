//! Thin wrappers over the few Win32 calls the overlay needs.

use std::ffi::c_void;

use windows::Win32::Foundation::{HWND, POINT};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
    KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_CONTROL, VK_SHIFT,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, GetWindowTextW, SetForegroundWindow,
};

const VK_C: VIRTUAL_KEY = VIRTUAL_KEY(0x43);
const VK_MENU: VIRTUAL_KEY = VIRTUAL_KEY(0x12); // Alt

pub struct Foreground {
    /// Raw HWND value, kept as an integer so it can cross threads.
    pub hwnd: isize,
    pub title: String,
}

pub fn foreground() -> Foreground {
    unsafe {
        let hwnd = GetForegroundWindow();
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, &mut buf).max(0) as usize;
        Foreground {
            hwnd: hwnd.0 as isize,
            title: String::from_utf16_lossy(&buf[..len]),
        }
    }
}

pub fn focus(hwnd: isize) {
    unsafe {
        let _ = SetForegroundWindow(HWND(hwnd as *mut c_void));
    }
}

pub fn cursor_pos() -> (i32, i32) {
    let mut p = POINT::default();
    unsafe {
        let _ = GetCursorPos(&mut p);
    }
    (p.x, p.y)
}

fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: if up { KEYEVENTF_KEYUP } else { KEYBD_EVENT_FLAGS(0) },
                time: 0,
                dwExtraInfo: 0,
            },
        },
    }
}

fn held(vk: VIRTUAL_KEY) -> bool {
    unsafe { (GetAsyncKeyState(vk.0 as i32) as u16 & 0x8000) != 0 }
}

/// Sends Ctrl+Alt+C (advanced copy: includes mod tiers and roll ranges) to the focused
/// window so the game copies the hovered item's text.
/// The user may still be holding the hotkey's modifiers: a held Ctrl or Alt is left alone
/// (we never release a key they are holding down), but a held Shift is lifted first,
/// because Ctrl+Alt+Shift+C is not the copy key.
pub fn send_advanced_copy() {
    let (ctrl, alt, shift) = (held(VK_CONTROL), held(VK_MENU), held(VK_SHIFT));
    let mut inputs = Vec::with_capacity(7);
    if shift {
        inputs.push(key(VK_SHIFT, true));
    }
    if !ctrl {
        inputs.push(key(VK_CONTROL, false));
    }
    if !alt {
        inputs.push(key(VK_MENU, false));
    }
    inputs.push(key(VK_C, false));
    inputs.push(key(VK_C, true));
    if !alt {
        inputs.push(key(VK_MENU, true));
    }
    if !ctrl {
        inputs.push(key(VK_CONTROL, true));
    }
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}

/// Sends a plain Ctrl+C, the fallback when advanced copy put nothing on the clipboard.
/// PoE2 binds Alt to "Inspect" on socketables (soul cores, runes, talismans), which can
/// swallow Ctrl+Alt+C there. A held Alt or Shift is lifted first, since Ctrl+C has to
/// arrive without them.
pub fn send_plain_copy() {
    let (ctrl, alt, shift) = (held(VK_CONTROL), held(VK_MENU), held(VK_SHIFT));
    let mut inputs = Vec::with_capacity(6);
    if shift {
        inputs.push(key(VK_SHIFT, true));
    }
    if alt {
        inputs.push(key(VK_MENU, true));
    }
    if !ctrl {
        inputs.push(key(VK_CONTROL, false));
    }
    inputs.push(key(VK_C, false));
    inputs.push(key(VK_C, true));
    if !ctrl {
        inputs.push(key(VK_CONTROL, true));
    }
    unsafe {
        SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
    }
}
