/**
 * Contact details stay out of model prompts. Email addresses and phone numbers
 * are found in code and replaced with placeholders before any text is sent.
 */

export const EMAIL_PLACEHOLDER = "[email]";
export const PHONE_PLACEHOLDER = "[phone]";

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9-]+(?:\.[A-Z0-9-]+)*\.[A-Z]{2,}/gi;
// A run of digits with the separators phone numbers use. Slashes and commas end
// a run, so dates ("03/2019") and amounts ("1,200,000") never start one.
const PHONE_CANDIDATE = /(?<![\w/@.\-])\+?\(?\d[\d ().\- ]{6,}\d(?![\w/@])/g;

function digitCount(value: string): number {
  return value.replace(/\D/g, "").length;
}

/** True when the run looks like a phone number rather than a year range, a date or a figure. */
function isPhone(candidate: string): boolean {
  const digits = digitCount(candidate);
  if (digits < 9 || digits > 15) return false;
  // Two or three years in a row ("2014 2018 2020", "2019 - 2023 2024").
  if (/^(?:(?:19|20)\d{2}[\s.\-–]*){2,}$/.test(candidate.trim())) return false;
  // A full date written with dots or dashes (2019-03-01, 01.03.2019).
  if (/^\d{1,4}[.\-]\d{1,2}[.\-]\d{1,4}$/.test(candidate.trim())) return false;
  return true;
}

export interface Redacted {
  text: string;
  emails: string[];
  phones: string[];
}

/** Replaces email addresses and phone numbers with placeholders and returns what was removed. */
export function redactContacts(text: string): Redacted {
  const emails: string[] = [];
  const phones: string[] = [];
  let out = text.replace(EMAIL, (m) => {
    emails.push(m);
    return EMAIL_PLACEHOLDER;
  });
  out = out.replace(PHONE_CANDIDATE, (m) => {
    if (!isPhone(m)) return m;
    phones.push(m.trim());
    return PHONE_PLACEHOLDER;
  });
  return { text: out, emails: [...new Set(emails)], phones: [...new Set(phones)] };
}

/** The text with contact details removed. */
export const withoutContacts = (text: string) => redactContacts(text).text;

/** True for an empty value or one of the placeholders. */
export const isPlaceholder = (value: string) => {
  const v = value.trim().toLowerCase();
  return !v || v === EMAIL_PLACEHOLDER || v === PHONE_PLACEHOLDER;
};
