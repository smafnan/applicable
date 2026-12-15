"use client";

import { useCallback, useState, useSyncExternalStore } from "react";
import { LOOKS, lookById, type Look } from "./looks";
import { DetailPanel, LogDialog } from "./parts";
import { useTracker } from "./use-tracker";
import "./tracker.css";

const SAVED_LOOK = "applicable-tracker-look";
const LOOK_EVENT = "applicable-tracker-look";

/** The look named after the # in the address, else the one picked last time, else the first. */
function readLook(): string {
  const named = lookById(window.location.hash.slice(1));
  if (named) return named.id;
  try {
    const saved = lookById(window.localStorage.getItem(SAVED_LOOK));
    if (saved) return saved.id;
  } catch {
    // Storage is blocked: the first look is used.
  }
  return LOOKS[0].id;
}

function subscribeLook(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  window.addEventListener(LOOK_EVENT, onChange);
  return () => {
    window.removeEventListener("hashchange", onChange);
    window.removeEventListener(LOOK_EVENT, onChange);
  };
}

function useLook(): [Look, (id: string) => void] {
  const id = useSyncExternalStore(subscribeLook, readLook, () => LOOKS[0].id);
  const setLook = useCallback((next: string) => {
    try {
      window.localStorage.setItem(SAVED_LOOK, next);
    } catch {
      // Not saved; it still changes for this visit.
    }
    window.history.replaceState(null, "", `#${next}`);
    window.scrollTo(0, 0);
    window.dispatchEvent(new Event(LOOK_EVENT));
  }, []);
  return [lookById(id) ?? LOOKS[0], setLook];
}

/**
 * The application tracker. The data, the panels and the chooser are the same
 * whatever it looks like; the look draws the screen.
 */
export function TrackerPage() {
  const model = useTracker();
  const [look, setLook] = useLook();
  const [logOpen, setLogOpen] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const openLog = useCallback(() => setLogOpen(true), []);
  const Screen = look.component;
  return (
    <div className="tk" data-look={look.id}>
      {model.ready ? (
        <Screen key={look.id} model={model} onLog={openLog} />
      ) : (
        <p className="tk-skeleton" role="status">
          Opening your applications
        </p>
      )}
      {LOOKS.length > 1 ? (
        <div className="tk-looks" role="group" aria-label="Look of this screen">
          <span className="tk-looks-label">Try a look</span>
          <span className="tk-looks-set">
            {LOOKS.map((option) => (
              <button key={option.id} type="button" aria-pressed={option.id === look.id} onClick={() => setLook(option.id)}>
                {option.name}
              </button>
            ))}
          </span>
        </div>
      ) : null}
      <DetailPanel model={model} host={host} />
      <LogDialog model={model} open={logOpen} onOpenChange={setLogOpen} host={host} />
      <div ref={setHost} />
    </div>
  );
}
