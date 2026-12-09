// Turning a key press into a hotkey string for the Rust global-shortcut parser
// (global-hotkey crate): "Ctrl+Shift+D", "Alt+F2", "Ctrl+Num1", ...

import { t } from "./i18n";

export const DEFAULT_HOTKEY = "Ctrl+D";

export interface KeyPress {
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  /** KeyboardEvent.code: the physical key, independent of keyboard layout (Thai or English). */
  code: string;
}

const MODIFIER = /^(Control|Shift|Alt|Meta|OS)(Left|Right)?$/;

/** The key's name as the parser accepts it (it also takes most KeyboardEvent.code values as-is). */
function keyName(code: string): string {
  let m: RegExpMatchArray | null;
  if ((m = code.match(/^Key([A-Z])$/))) return m[1];
  if ((m = code.match(/^Digit(\d)$/))) return m[1];
  if ((m = code.match(/^Numpad(\d)$/))) return `Num${m[1]}`;
  return code;
}

/** Hotkey string for a key press, or null while only modifiers are down. */
export function comboFromEvent(e: KeyPress): string | null {
  if (!e.code || MODIFIER.test(e.code)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Super");
  parts.push(keyName(e.code));
  return parts.join("+");
}

/** Modifiers currently held, for the "Ctrl+Alt+…" preview while recording. */
export function heldModifiers(e: KeyPress): string {
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  return parts.join("+");
}

/**
 * Why a hotkey can't be used, or null if it's fine. Mirrors the checks in Rust
 * (parse_hotkey), so the user gets the reason before anything is registered.
 */
export function hotkeyProblem(combo: string): string | null {
  const parts = combo.split("+");
  const key = parts[parts.length - 1];
  const mods = new Set(parts.slice(0, -1));
  const fkey = /^F([1-9]|1\d|2[0-4])$/.test(key);
  if (mods.has("Super")) return t("hkNoSuper");
  if (!fkey && !mods.has("Ctrl") && !mods.has("Alt")) {
    return t("hkNeedsModifier");
  }
  if (key === "C" && mods.has("Ctrl")) return t("hkCopyKey");
  if (key === "F4" && mods.has("Alt")) return t("hkAltF4");
  return null;
}
