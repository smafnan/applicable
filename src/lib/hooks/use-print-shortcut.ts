"use client";

import { useEffect, useEffectEvent } from "react";

type KeyInfo = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;

/**
 * The browser's own print shortcut: Cmd+P on Apple devices, Ctrl+P elsewhere.
 * Ctrl+P on a Mac is left alone: in text fields it moves the caret up a line.
 */
export function isPrintShortcut(e: KeyInfo, apple: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  if (apple ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) return false;
  const key = e.key.toLowerCase();
  // Latin layouts go by the letter; others (Cyrillic, Greek…) by the key in the P position, as browsers do.
  return /^[a-z]$/.test(key) ? key === "p" : e.code === "KeyP";
}

function isApple(): boolean {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /mac|iphone|ipad|ipod/i.test(nav.userAgentData?.platform || nav.platform || nav.userAgent);
}

/**
 * Runs `onPrint` in place of the browser's print dialog when the print
 * shortcut is pressed, so a page can print a document instead of itself.
 */
export function usePrintShortcut(onPrint: () => void): void {
  const run = useEffectEvent(onPrint);
  useEffect(() => {
    const apple = isApple();
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isPrintShortcut(e, apple)) return;
      e.preventDefault();
      // Held down: one print, not one per repeat.
      if (!e.repeat) run();
    };
    // Capture: a component that stops the event (a menu, a dialog) must not let the browser print the page.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}
