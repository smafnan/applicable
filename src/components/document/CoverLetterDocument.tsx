"use client";

import "./document.css";
import type { DesignSpec } from "@/lib/design/spec";
import { specClassNames, specToCssVars } from "@/lib/design/vars";
import type { ContactInfo, CoverLetter } from "@/lib/types";
import { DocHeader } from "./parts";
import { Unit } from "./units";

export interface CoverLetterDocumentProps {
  letter: CoverLetter;
  contact: ContactInfo;
  design: DesignSpec;
}

/** The cover letter in the same design as the CV: same header, type and colours, one column. */
export function CoverLetterDocument({ letter, contact, design }: CoverLetterDocumentProps) {
  const single: DesignSpec = { ...design, layout: { ...design.layout, type: "single" } };
  const band = design.header.style === "band";
  const header = <DocHeader contact={contact} design={single} showContact showPhoto={false} />;
  const recipient = [letter.recipientName, letter.recipientTitle, letter.company, ...letter.companyAddress.split("\n")].map((l) => l.trim()).filter(Boolean);
  const paragraphs = letter.paragraphs.map((p) => p.trim()).filter(Boolean);
  const extra = `cv-letter${design.layout.type !== "single" ? ` cv-from-${design.layout.type}` : ""}`;

  return (
    <article className={specClassNames(single, extra)} style={specToCssVars(single)}>
      {band ? header : null}
      <div className="cv-body">
        <div className="cv-main" data-cv-col="main">
          {band ? null : header}
          {letter.date.trim() ? <Unit id="l:date">{letter.date.trim()}</Unit> : null}
          {recipient.length > 0 ? (
            <Unit id="l:to" className="cv-letter-block">
              {recipient.map((line, i) => (
                <span key={i}>{line}</span>
              ))}
            </Unit>
          ) : null}
          {letter.subject.trim() ? (
            <Unit id="l:subject" as="p" className="cv-letter-subject">
              {letter.subject.trim()}
            </Unit>
          ) : null}
          <div className="cv-letter-body">
            {letter.greeting.trim() ? (
              <Unit id="l:greeting" as="p" keep>
                {letter.greeting.trim()}
              </Unit>
            ) : null}
            {paragraphs.map((p, i) => (
              <Unit key={i} id={`l:p${i}`} as="p" keep={i === paragraphs.length - 1}>
                {p}
              </Unit>
            ))}
          </div>
          <Unit id="l:sign" className="cv-letter-sign">
            <p>{letter.closing.trim()}</p>
            <p className="cv-letter-name">{letter.signature.trim() || contact.fullName.trim()}</p>
          </Unit>
        </div>
      </div>
    </article>
  );
}
