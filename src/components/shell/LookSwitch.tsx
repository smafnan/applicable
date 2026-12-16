"use client";

import { ChevronDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Tooltip,
} from "@/components/ui";
import { useLook } from "@/lib/hooks/use-look";
import { LOOK_BLURBS, LOOK_IDS, LOOK_NAMES, isLookId, type LookId } from "@/lib/look";
import { cn } from "@/lib/utils";

/** A tiny preview of a look, drawn in that look's own colours whatever look is on (looks.css). */
export function LookSwatch({ id, className }: { id: LookId; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("look-swatch", className)} data-swatch={id}>
      <span />
    </span>
  );
}

/** The sidebar's switch: one swatch per look, the current one named above them. */
export function LookSwitch() {
  const [look, setLook] = useLook();
  return (
    <div className="look-switch">
      <p className="look-switch-label">
        Look <span aria-hidden="true">·</span> <strong>{LOOK_NAMES[look]}</strong>
      </p>
      <div role="group" aria-label="Look of the app" className="look-switch-set">
        {LOOK_IDS.map((id) => (
          <Tooltip key={id} content={`${LOOK_NAMES[id]}: ${LOOK_BLURBS[id]}`}>
            <button
              type="button"
              aria-label={LOOK_NAMES[id]}
              aria-pressed={id === look}
              onClick={() => setLook(id)}
              className="look-switch-option"
            >
              <LookSwatch id={id} />
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

/** The phone header's switch: the current look's swatch, opening a list of all five. */
export function LookMenu() {
  const [look, setLook] = useLook();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="look-menu-trigger" aria-label={`Look: ${LOOK_NAMES[look]}. Change the look`}>
          <LookSwatch id={look} />
          <span>Look</span>
          <ChevronDown aria-hidden="true" className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="min-w-60">
        <DropdownMenuLabel>Look of the app</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={look} onValueChange={(value) => isLookId(value) && setLook(value)}>
          {LOOK_IDS.map((id) => (
            <DropdownMenuRadioItem key={id} value={id} icon={<LookSwatch id={id} />}>
              <span className="grid">
                <span>{LOOK_NAMES[id]}</span>
                <span className="text-xs font-normal text-ink-muted">{LOOK_BLURBS[id]}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
