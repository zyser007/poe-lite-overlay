import { describe, expect, it } from "vitest";
import { comboFromEvent, hotkeyProblem } from "../src/hotkey";

const press = (code: string, mods: Partial<Record<"ctrlKey" | "altKey" | "shiftKey" | "metaKey", boolean>> = {}) => ({
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
  code,
});

describe("hotkey capture", () => {
  it("builds parser-ready strings from physical keys (works on a Thai layout too)", () => {
    expect(comboFromEvent(press("KeyD", { ctrlKey: true }))).toBe("Ctrl+D");
    expect(comboFromEvent(press("Digit3", { ctrlKey: true, shiftKey: true }))).toBe("Ctrl+Shift+3");
    expect(comboFromEvent(press("Numpad1", { altKey: true }))).toBe("Alt+Num1");
    expect(comboFromEvent(press("F2"))).toBe("F2");
    expect(comboFromEvent(press("Backquote", { ctrlKey: true }))).toBe("Ctrl+Backquote");
  });

  it("waits while only modifiers are down", () => {
    expect(comboFromEvent(press("ControlLeft", { ctrlKey: true }))).toBeNull();
    expect(comboFromEvent(press("ShiftRight", { shiftKey: true }))).toBeNull();
  });

  it("rejects keys that would break typing or the copy", () => {
    expect(hotkeyProblem("Ctrl+D")).toBeNull();
    expect(hotkeyProblem("Alt+Q")).toBeNull();
    expect(hotkeyProblem("F2")).toBeNull();
    expect(hotkeyProblem("D")).not.toBeNull(); // fires while typing in chat
    expect(hotkeyProblem("Shift+D")).not.toBeNull();
    expect(hotkeyProblem("Ctrl+C")).not.toBeNull(); // the copy we send
    expect(hotkeyProblem("Ctrl+Alt+C")).not.toBeNull();
    expect(hotkeyProblem("Alt+F4")).not.toBeNull();
    expect(hotkeyProblem("Super+D")).not.toBeNull();
  });
});
