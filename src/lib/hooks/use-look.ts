"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_LOOK, LOOK_EVENT, LOOK_STORAGE_KEY, isLookId, type LookId } from "@/lib/look";

/** The look on `<html>` right now (the head script set it before the first paint). */
function readLook(): LookId {
  const value = document.documentElement.getAttribute("data-look");
  return isLookId(value) ? value : DEFAULT_LOOK;
}

function apply(id: LookId) {
  document.documentElement.setAttribute("data-look", id);
  window.dispatchEvent(new Event(LOOK_EVENT));
}

/** Put the app in a look and keep it for next time. */
export function setLook(id: LookId) {
  try {
    window.localStorage.setItem(LOOK_STORAGE_KEY, id);
  } catch {
    // Storage is blocked: the look still changes for this visit.
  }
  // An address that names a look (#readout) would bring the old one back on reload.
  if (isLookId(window.location.hash.slice(1))) window.history.replaceState(window.history.state, "", `#${id}`);
  apply(id);
}

function subscribe(onChange: () => void) {
  // A look named in the address (#readout) wins, as it does on first load.
  const onHash = () => {
    const named = window.location.hash.slice(1);
    if (isLookId(named) && named !== readLook()) setLook(named);
  };
  // Another tab changed the look.
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOOK_STORAGE_KEY && isLookId(event.newValue) && event.newValue !== readLook()) apply(event.newValue);
  };
  window.addEventListener(LOOK_EVENT, onChange);
  window.addEventListener("hashchange", onHash);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(LOOK_EVENT, onChange);
    window.removeEventListener("hashchange", onHash);
    window.removeEventListener("storage", onStorage);
  };
}

/** The current look and the setter. Only the switch and the tracker need this; styling is pure CSS. */
export function useLook(): [LookId, (id: LookId) => void] {
  const id = useSyncExternalStore(subscribe, readLook, () => DEFAULT_LOOK);
  return [id, setLook];
}
