"use client";

import { useCallback, useState } from "react";
import { useLook as useAppLook } from "@/lib/hooks/use-look";
import { LOOKS, lookById, type Look } from "./looks";
import { DetailPanel, LogDialog } from "./parts";
import { useTracker } from "./use-tracker";
import "./tracker.css";

/** The app's look (the same switch as the sidebar's); each one draws this screen its own way. */
function useLook(): [Look, (id: Look["id"]) => void] {
  const [id, setAppLook] = useAppLook();
  const setLook = useCallback(
    (next: Look["id"]) => {
      setAppLook(next);
      // Each look has its own first screen and scroll stage: start at the top.
      window.scrollTo(0, 0);
    },
    [setAppLook],
  );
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
        <div className="tk-looks" role="group" aria-label="Look of the app">
          <span className="tk-looks-label">Look</span>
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
