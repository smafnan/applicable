/**
 * Whether the AI fact-check finished for each document of an application.
 * The rule checks always run; the AI check can be cut short (a host's time
 * limit, an engine that failed), and then a clean rule check is not a pass.
 */
import type { Application, AuditState } from "@/lib/types";

export const AUDIT_INCOMPLETE_NOTE =
  "The AI fact-check did not finish, so only the automatic checks of numbers, dates and skills ran. Read the CV against your profile before sending it, or regenerate it.";
export const LETTER_AUDIT_INCOMPLETE_NOTE =
  "The AI fact-check of the cover letter did not finish, so only the automatic checks ran. Read the letter against your profile before sending it.";

export interface AiCheck {
  resume?: AuditState;
  letter?: AuditState;
}

/**
 * The AI check's state per document. Applications saved before it was
 * recorded carry it only as a note, so it is read from there.
 */
export function aiCheckOf(app: Pick<Application, "notes"> & { aiCheck?: AiCheck }): AiCheck {
  const said = (note: string) => app.notes.includes(note.slice(0, 48));
  return {
    resume: app.aiCheck?.resume ?? (said(AUDIT_INCOMPLETE_NOTE) ? "incomplete" : undefined),
    letter: app.aiCheck?.letter ?? (said(LETTER_AUDIT_INCOMPLETE_NOTE) ? "incomplete" : undefined),
  };
}
