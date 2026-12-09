"use client";

import type { CSSProperties, ReactNode } from "react";
import type { FontId } from "@/lib/design/fonts";
import type { DesignSpec } from "@/lib/design/spec";
import { textWidthEm } from "@/lib/design/text-width";
import { linkHref } from "@/lib/export/links";
import type { ContactInfo } from "@/lib/types";
import { Unit } from "./units";

type IconName = "mail" | "phone" | "pin" | "link";

const ICONS: Record<IconName, ReactNode> = {
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  phone: <path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z" />,
  pin: (
    <>
      <path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z" />
      <circle cx="12" cy="10" r="3" />
    </>
  ),
  link: (
    <>
      <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.8 1.7" />
      <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
    </>
  ),
};

function Icon({ name }: { name: IconName }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  );
}

/** "linkedin.com/in/jane" from any way of writing the address. */
export function displayUrl(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, "");
}

export function contactItems(contact: ContactInfo): Array<{ key: string; icon: IconName; text: string; href?: string }> {
  const items: Array<{ key: string; icon: IconName; text: string; href?: string }> = [];
  const email = contact.email.trim();
  const tel = contact.phone.replace(/[^\d+]/g, "");
  if (email) items.push({ key: "email", icon: "mail", text: email, href: linkHref(`mailto:${email}`) });
  if (contact.phone.trim()) items.push({ key: "phone", icon: "phone", text: contact.phone.trim(), href: /\d{3}/.test(tel) ? `tel:${tel}` : undefined });
  if (contact.location.trim()) items.push({ key: "location", icon: "pin", text: contact.location.trim() });
  contact.links.forEach((l, i) => {
    const text = displayUrl(l.url) || l.label.trim();
    if (text) items.push({ key: `link-${i}`, icon: "link", text, href: linkHref(l.url) });
  });
  return items;
}

/** The icon before a contact item: as wide as 0.95em of the item's text, then a fixed gap (document.css, .cv-contact-item svg). */
export const CONTACT_ICON = { em: 0.95, gapPt: 3.5 } as const;

/** The room for a contact item on one line of a narrow sidebar, for its body font's letter widths. */
export interface ContactLine {
  /** Room for the icon and the text, in em of the sidebar's text, the icon's fixed gap already taken off. */
  room: number;
  /** The icon's width in em of the item's text (it scales with the item), or 0 without icons. */
  icon: number;
  /** The body font. */
  font: FontId | string;
}

/**
 * Room kept free when weighing by the font's widths, for the widening the
 * estimate leaves out: letter pairs that widen by less than 0.01em (under
 * 0.05% of a realistic address, see FONT_KERNING) and layout rounding.
 */
const FONT_SLACK = 0.005;

/** Smallest size, in em, an item is set at to stay on one line. */
const FIT_FLOOR = 0.72;

/** The width, in em, `fitChars` allows for each character (see sideFitChars). */
const AVERAGE_CHAR_EM = 0.57;

/**
 * Character widths in em by class, from the fonts in the design catalogue:
 * close to Arial's for most characters, and wider for the wide letters (m,
 * w, M, W, @) so that a run of them is not underestimated. Other ASCII
 * capitals count 0.72, other ASCII characters 0.54.
 */
const CHAR_EM = new Map<string, number>(
  (
    [
      [0.22, "ijl|"],
      [0.28, "ftI!.,:;'`/\\()[]"],
      [0.34, 'r-"*{}^'],
      [0.5, "cksvxyzJ"],
      [0.76, "w"],
      [0.86, "m"],
      [1, "MW@%"],
    ] as const
  ).flatMap(([em, chars]) => [...chars].map((c) => [c, em] as const)),
);

/** East Asian wide and full-width characters, and emoji: a full em each. */
const FULL_WIDTH = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;

function charEm(c: string): number {
  const known = CHAR_EM.get(c);
  if (known !== undefined) return known;
  if (/[A-Z&]/.test(c)) return 0.72;
  if (/[!-~]/.test(c)) return 0.54;
  // An accented letter is as wide as its base letter.
  const base = c.normalize("NFD")[0];
  if (base !== c && /[!-~]/.test(base)) return charEm(base);
  return FULL_WIDTH.test(c) ? 1 : 0.72;
}

/**
 * How many average-width characters `text` is as wide as: its length, or
 * more when it is made of wide letters. Never less than its length, so an
 * ordinary address is set exactly as it was when only characters were
 * counted.
 */
function widthInChars(text: string): number {
  let em = 0;
  for (const c of text) em += charEm(c);
  return Math.max(text.length, em / AVERAGE_CHAR_EM);
}

/**
 * How to set a contact item in a sidebar about `fitChars` characters wide.
 * An address a little too long is set slightly smaller on one line, because
 * an email address or URL broken across two lines is misread by ATS parsers.
 * One that would not fit even at the smallest size wraps inside the sidebar
 * (the sidebar CSS allows breaks anywhere) rather than running off it.
 * Lengths are weighed by letter width, so a run of wide letters such as
 * "MWMW…" is set smaller, or wraps, instead of running past the sidebar.
 *
 * With `line`, the item is also weighed by the body font's own measured
 * letter widths (textWidthEm), since fonts differ a lot: an "m" is 0.78em in
 * EB Garamond and 1.07em in Libre Baskerville. The smaller of the two sizes
 * is used, so an item is never set larger than by character count, and an
 * address that fitted with room to spare keeps its size.
 */
export function contactFit(text: string, fitChars: number | undefined, line?: ContactLine): CSSProperties | undefined {
  if (!fitChars || /\s/.test(text)) return undefined;
  const byCount = fitChars / widthInChars(text);
  const byFont = line ? (line.room * (1 - FONT_SLACK)) / (textWidthEm(text, line.font) + line.icon) : Infinity;
  const scale = Math.min(byCount, byFont);
  if (scale >= 1) return undefined;
  return scale >= FIT_FLOOR ? { fontSize: `${scale.toFixed(3)}em`, whiteSpace: "nowrap" } : { fontSize: `${FIT_FLOOR}em` };
}

/** `fitChars`: roughly how many characters fit on one line (narrow sidebars); see contactFit. */
export function ContactList({ contact, icons, fitChars, line }: { contact: ContactInfo; icons: boolean; fitChars?: number; line?: ContactLine }) {
  const items = contactItems(contact);
  if (items.length === 0) return null;
  return (
    <ul className="cv-contact">
      {items.map((item) => (
        <li key={item.key} className="cv-contact-item" style={contactFit(item.text, fitChars, line)}>
          {icons ? <Icon name={item.icon} /> : null}
          {item.href ? <a href={item.href}>{item.text}</a> : <span>{item.text}</span>}
        </li>
      ))}
    </ul>
  );
}

export function Photo({ contact, design }: { contact: ContactInfo; design: DesignSpec }) {
  if (design.header.photo === "none" || !contact.photo) return null;
  // eslint-disable-next-line @next/next/no-img-element -- a local data URL, rendered into the printed document
  return <img className={`cv-photo cv-photo-${design.header.photo}`} src={contact.photo} alt="" />;
}

export function DocHeader({ contact, design, showContact, showPhoto }: { contact: ContactInfo; design: DesignSpec; showContact: boolean; showPhoto: boolean }) {
  const id = (
    <div className="cv-header-id">
      <h1 className="cv-name">{contact.fullName.trim() || "Your Name"}</h1>
      {contact.headline.trim() ? <p className="cv-headline">{contact.headline.trim()}</p> : null}
    </div>
  );
  const photo = showPhoto ? <Photo contact={contact} design={design} /> : null;
  return (
    <Unit id="header" as="header" className="cv-header">
      {photo ? (
        <div className="cv-header-row">
          {photo}
          {id}
        </div>
      ) : (
        id
      )}
      {showContact ? <ContactList contact={contact} icons={design.header.contactIcons} /> : null}
    </Unit>
  );
}

export type DateMode = DesignSpec["entry"]["datePosition"];

export function EntryHead(props: { id: string; primary: string; secondary?: string; location?: string; date?: string; mode: DateMode; keep?: boolean }) {
  const primary = props.primary.trim() || props.secondary?.trim() || "";
  const secondary = props.primary.trim() ? (props.secondary?.trim() ?? "") : "";
  const location = props.location?.trim() ?? "";
  const date = props.date?.trim() ?? "";
  const inlineDate = props.mode === "inline" && date;
  return (
    <Unit id={props.id} keep={props.keep} className="cv-entry-head">
      <div className="cv-entry-main">
        <div className="cv-entry-primary">{primary}</div>
        {secondary || location || inlineDate ? (
          <div className="cv-entry-sub">
            {secondary ? <span className="cv-entry-secondary">{secondary}</span> : null}
            {location ? <span className="cv-entry-loc">{secondary ? " · " : ""}{location}</span> : null}
            {inlineDate ? <span className="cv-entry-date">{secondary || location ? " · " : ""}{date}</span> : null}
          </div>
        ) : null}
      </div>
      {!inlineDate && date ? <div className="cv-entry-date">{date}</div> : null}
    </Unit>
  );
}

export function Bullets({ id, items }: { id: string; items: string[] }) {
  const clean = items.map((b) => b.trim()).filter(Boolean);
  if (clean.length === 0) return null;
  return (
    <ul className="cv-bullets">
      {clean.map((b, i) => (
        <Unit key={i} id={`${id}:b${i}`} as="li">
          {b}
        </Unit>
      ))}
    </ul>
  );
}
