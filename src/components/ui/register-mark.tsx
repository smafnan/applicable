import { cn } from "@/lib/utils";

export type RegisterState = "exact" | "close" | "ai" | "usable" | "gap";

export interface RegisterMarkProps {
  /**
   * exact  — the posting's wording, in your CV: one square, in register
   * close  — a variant of it: the two plates sit slightly apart
   * ai     — not written literally, but the AI found it backed by a quote from the profile
   * usable — yours, but not on the page yet: your plate alone
   * gap    — the posting asks and nothing of yours answers: an empty outline
   */
  state: RegisterState;
  className?: string;
}

/**
 * A 12px mark that says how a keyword from the posting relates to the CV.
 * The states differ in shape as well as colour, so they read without colour.
 * Decorative: always pair it with text that says the same thing.
 */
export function RegisterMark({ state, className }: RegisterMarkProps) {
  return (
    <span aria-hidden="true" className={cn("relative isolate inline-block size-3 shrink-0", className)}>
      {state === "exact" ? <span className="absolute inset-px rounded-[1px] bg-matched" /> : null}
      {state === "close" ? (
        <>
          <span className="absolute top-0 left-0 size-2 rounded-[1px] bg-ask" />
          <span className="absolute right-0 bottom-0 size-2 rounded-[1px] bg-you mix-blend-multiply" />
        </>
      ) : null}
      {state === "ai" ? <span className="absolute inset-px rounded-[1px] bg-ai" /> : null}
      {state === "usable" ? <span className="absolute inset-px rounded-[1px] bg-you ring-1 ring-you-ink/45" /> : null}
      {state === "gap" ? <span className="absolute inset-px rounded-[1px] border-[1.5px] border-gap" /> : null}
    </span>
  );
}
