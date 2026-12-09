// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPrintShortcut, usePrintShortcut } from "./use-print-shortcut";

const key = (init: Partial<Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">>) => ({
  key: "p",
  code: "KeyP",
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...init,
});

describe("isPrintShortcut", () => {
  it("is Ctrl+P on Windows and Linux, and Cmd+P on a Mac", () => {
    expect(isPrintShortcut(key({ ctrlKey: true }), false)).toBe(true);
    expect(isPrintShortcut(key({ metaKey: true }), true)).toBe(true);
    // Caps Lock on: the key reads "P" without Shift.
    expect(isPrintShortcut(key({ ctrlKey: true, key: "P" }), false)).toBe(true);
  });

  it("leaves Ctrl+P on a Mac alone (it moves the caret up a line in text fields)", () => {
    expect(isPrintShortcut(key({ ctrlKey: true }), true)).toBe(false);
  });

  it("ignores other keys and other modifier combinations", () => {
    expect(isPrintShortcut(key({}), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, key: "o", code: "KeyO" }), false)).toBe(false);
    // Ctrl+Shift+P is a private window in Firefox; Ctrl+Alt+P is not print either.
    expect(isPrintShortcut(key({ ctrlKey: true, shiftKey: true, key: "P" }), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, altKey: true }), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, metaKey: true }), false)).toBe(false);
  });

  it("follows the layout: the P position on a non-Latin layout, the letter P on a Latin one", () => {
    // Russian layout: the P key types "з", and browsers still print on Ctrl+that key.
    expect(isPrintShortcut(key({ ctrlKey: true, key: "з", code: "KeyP" }), false)).toBe(true);
    // Dvorak: the key in the P position types "l" (Ctrl+L is the address bar); P is elsewhere.
    expect(isPrintShortcut(key({ ctrlKey: true, key: "l", code: "KeyP" }), false)).toBe(false);
    expect(isPrintShortcut(key({ ctrlKey: true, key: "p", code: "KeyR" }), false)).toBe(true);
  });
});

describe("usePrintShortcut", () => {
  afterEach(cleanup);
  const press = (init: KeyboardEventInit, target: EventTarget = window) => {
    const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };

  it("runs the handler instead of the browser's print on Ctrl+P, also from inside a text field", () => {
    const onPrint = vi.fn();
    renderHook(() => usePrintShortcut(onPrint));
    expect(press({ key: "p", code: "KeyP", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(onPrint).toHaveBeenCalledTimes(1);
    const field = document.body.appendChild(document.createElement("textarea"));
    expect(press({ key: "p", code: "KeyP", ctrlKey: true }, field).defaultPrevented).toBe(true);
    expect(onPrint).toHaveBeenCalledTimes(2);
    field.remove();
  });

  it("does not run again while the key is held down", () => {
    const onPrint = vi.fn();
    renderHook(() => usePrintShortcut(onPrint));
    press({ key: "p", code: "KeyP", ctrlKey: true });
    expect(press({ key: "p", code: "KeyP", ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
    expect(onPrint).toHaveBeenCalledTimes(1);
  });

  it("lets other keys through, uses the latest handler and stops listening when unmounted", () => {
    const first = vi.fn();
    const second = vi.fn();
    const view = renderHook(({ fn }) => usePrintShortcut(fn), { initialProps: { fn: first } });
    expect(press({ key: "s", code: "KeyS", ctrlKey: true }).defaultPrevented).toBe(false);
    view.rerender({ fn: second });
    press({ key: "p", code: "KeyP", ctrlKey: true });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(press({ key: "p", code: "KeyP", ctrlKey: true }).defaultPrevented).toBe(false);
    expect(second).toHaveBeenCalledTimes(1);
  });
});
