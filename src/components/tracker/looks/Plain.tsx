"use client";

import { useRef } from "react";
import { sharedReveals, useMotion } from "../motion";
import { percent } from "../use-tracker";
import { LookNav, Sections, type LookProps } from "./shared";

/** The tracker with no costume: the shared parts in the app's own colours. Also what shows if a look fails. */
export function Plain({ model, onLog }: LookProps) {
  const root = useRef<HTMLDivElement>(null);
  useMotion(root, sharedReveals, [model.data]);
  const s = model.summary;
  const figures: Array<[string, string | number]> = [
    ["Sent", s.sent],
    ["Waiting to hear", s.waiting],
    ["Interviews", s.interviews],
    ["Offers", s.offers],
    ["Gone quiet", s.quiet],
    ["Answered", percent(s.replyRate)],
  ];
  return (
    <div ref={root}>
      <LookNav model={model} onLog={onLog} />
      <header className="tk-plain-top">
        <h1>Where every application stands</h1>
        <p>
          What you sent, when, and what came back. {s.unsent > 0 ? `${s.unsent} more ${s.unsent === 1 ? "is" : "are"} written but not sent yet.` : ""}
        </p>
        <dl className="tk-plain-figures">
          {figures.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </header>
      <Sections model={model} />
    </div>
  );
}
