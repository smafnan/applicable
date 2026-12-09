"use client";

import "./document.css";
import type { ReactNode } from "react";
import { DEFAULT_SIDEBAR_BLOCKS, type DesignSpec, type SidebarBlock } from "@/lib/design/spec";
import { PAGE_MM, skillSeparator, specClassNames, specToCssVars } from "@/lib/design/vars";
import { customIdOf, isCustomKey, sectionTitle, visibleSections } from "@/lib/resume";
import type { ResumeDoc, SectionKey } from "@/lib/types";
import { Bullets, CONTACT_ICON, ContactList, DocHeader, EntryHead, Photo, contactItems, type ContactLine, type DateMode } from "./parts";
import { Unit } from "./units";

const range = (start: string, end: string) => {
  const s = start.trim();
  const e = end.trim();
  return s && e ? `${s} – ${e}` : s || e;
};

interface SectionProps {
  resume: ResumeDoc;
  design: DesignSpec;
  sectionKey: SectionKey;
  inSide: boolean;
}

function SectionBody({ resume, design, sectionKey: key, inSide }: SectionProps): ReactNode {
  const mode: DateMode = inSide ? "below" : design.entry.datePosition;
  const entryClass = `cv-entry cv-entry--${mode}`;
  const titleFirst = design.entry.order === "title-first";
  const customId = customIdOf(key);

  if (customId) {
    const section = resume.custom.find((s) => s.id === customId);
    if (!section) return null;
    return (
      <div className="cv-entries">
        {section.items.map((item) => (
          <div key={item.id} className={entryClass}>
            {item.heading.trim() || item.subheading.trim() || item.date.trim() ? (
              <EntryHead id={`cus:${item.id}`} primary={item.heading} secondary={item.subheading} date={item.date} mode={mode} keep={item.bullets.length > 0} />
            ) : null}
            <Bullets id={`cus:${item.id}`} items={item.bullets} />
          </div>
        ))}
      </div>
    );
  }

  switch (key) {
    case "summary":
      return (
        <Unit id="summary" as="p" className="cv-text">
          {resume.summary.trim()}
        </Unit>
      );
    case "experience":
      return (
        <div className="cv-entries">
          {resume.experience.map((x) => (
            <div key={x.id} className={entryClass}>
              <EntryHead
                id={`exp:${x.id}`}
                primary={titleFirst ? x.title : x.company}
                secondary={titleFirst ? x.company : x.title}
                location={x.location}
                date={range(x.startDate, x.endDate)}
                mode={mode}
                keep={!!x.description.trim() || x.bullets.some((b) => b.trim())}
              />
              {x.description.trim() ? (
                <Unit id={`exp:${x.id}:d`} as="p" className="cv-text">
                  {x.description.trim()}
                </Unit>
              ) : null}
              <Bullets id={`exp:${x.id}`} items={x.bullets} />
            </div>
          ))}
        </div>
      );
    case "education":
      return (
        <div className="cv-entries">
          {resume.education.map((x) => {
            const degree = [x.degree, x.field].map((v) => v.trim()).filter(Boolean).join(", ");
            return (
              <div key={x.id} className={entryClass}>
                <EntryHead
                  id={`edu:${x.id}`}
                  primary={titleFirst ? degree : x.institution}
                  secondary={titleFirst ? x.institution : degree}
                  location={x.location}
                  date={range(x.startDate, x.endDate)}
                  mode={mode}
                  keep={x.details.some((d) => d.trim())}
                />
                <Bullets id={`edu:${x.id}`} items={x.details} />
              </div>
            );
          })}
        </div>
      );
    case "projects":
      return (
        <div className="cv-entries">
          {resume.projects.map((p) => (
            <div key={p.id} className={entryClass}>
              <EntryHead
                id={`prj:${p.id}`}
                primary={p.name}
                secondary={[p.role.trim(), p.url.trim().replace(/^https?:\/\//i, "")].filter(Boolean).join(" · ")}
                date={range(p.startDate, p.endDate)}
                mode={mode}
                keep={!!p.description.trim() || p.bullets.some((b) => b.trim())}
              />
              {p.description.trim() ? (
                <Unit id={`prj:${p.id}:d`} as="p" className="cv-text">
                  {p.description.trim()}
                </Unit>
              ) : null}
              <Bullets id={`prj:${p.id}`} items={p.bullets} />
              {p.technologies.length > 0 ? (
                <Unit id={`prj:${p.id}:t`} as="p">
                  <span className="cv-skill-name">Technologies: </span>
                  {p.technologies.join(", ")}
                </Unit>
              ) : null}
            </div>
          ))}
        </div>
      );
    case "certifications":
      return (
        <div className="cv-line-list">
          {resume.certifications.map((c) => (
            <div key={c.id} className={entryClass}>
              <EntryHead id={`cer:${c.id}`} primary={c.name} secondary={c.issuer} date={c.date} mode={inSide ? "below" : mode === "left-column" ? "left-column" : "inline"} />
            </div>
          ))}
        </div>
      );
    case "languages": {
      if (inSide) {
        return (
          <div className="cv-line-list">
            {resume.languages.map((l) => (
              <Unit key={l.id} id={`lng:${l.id}`}>
                <span className="cv-skill-name">{l.language}</span>
                {l.proficiency.trim() ? <span className="cv-entry-loc"> · {l.proficiency.trim()}</span> : null}
              </Unit>
            ))}
          </div>
        );
      }
      return (
        <Unit id="languages" as="p">
          {resume.languages.map((l) => (l.proficiency.trim() ? `${l.language} (${l.proficiency.trim()})` : l.language)).join(skillSeparator(design))}
        </Unit>
      );
    }
    case "skills": {
      const groups = resume.skills.filter((g) => g.skills.length > 0);
      const sep = skillSeparator(design);
      const style = design.skills.style;
      const named = groups.length > 1 || (groups[0]?.name.trim() && groups[0].name.trim().toLowerCase() !== "skills");
      if (style === "inline") {
        return (
          <Unit id="skills" as="p">
            {groups.flatMap((g) => g.skills).join(sep)}
          </Unit>
        );
      }
      if (style === "grouped") {
        return (
          <div className="cv-skills">
            {groups.map((g) => (
              <Unit key={g.id} id={`skl:${g.id}`} as="p">
                {named && g.name.trim() ? <span className="cv-skill-name">{g.name.trim()}: </span> : null}
                {g.skills.join(sep)}
              </Unit>
            ))}
          </div>
        );
      }
      const listClass = style === "pills" ? "cv-pills" : style === "columns" ? "cv-skill-cols" : "cv-skill-list";
      return (
        <div className="cv-skills" style={{ gap: "6pt" }}>
          {groups.map((g) => (
            <Unit key={g.id} id={`skl:${g.id}`} className="cv-skill-group">
              {named && g.name.trim() ? <div className="cv-skill-name">{g.name.trim()}</div> : null}
              <ul className={listClass}>
                {g.skills.map((s, i) => (
                  <li key={i} className={style === "pills" ? "cv-pill" : undefined}>
                    {s}
                  </li>
                ))}
              </ul>
            </Unit>
          ))}
        </div>
      );
    }
    default:
      return null;
  }
}

function Section(props: SectionProps) {
  const title = sectionTitle(props.resume, props.sectionKey, props.design.content.sectionTitles);
  return (
    <section className={`cv-section cv-sec-${isCustomKey(props.sectionKey) ? "custom" : props.sectionKey}`}>
      <Unit id={`h:${props.sectionKey}`} as="h2" keep className="cv-h">
        <span>{title}</span>
      </Unit>
      <SectionBody {...props} />
    </section>
  );
}

/** About how many characters of body text fit on one line of the sidebar. */
export function sideFitChars(design: DesignSpec): number {
  const width = (PAGE_MM[design.page.size].width * design.layout.sidebarWidth) / 100 - 2 * design.page.margin * 0.7 - (design.header.contactIcons ? 4.4 : 0);
  const fontMm = design.fonts.baseSize * 0.95 * 0.3528;
  return Math.max(12, Math.floor(width / (fontMm * 0.57)));
}

/**
 * The room for a contact item on one line of the sidebar, for contactFit to
 * weigh by the body font's own letter widths. The sidebar's content box is
 * its width less its padding on both sides (document.css: --cv-side-pad),
 * its text is 0.95 of the body size, and an icon is 0.95em wide plus a
 * 3.5pt gap (CONTACT_ICON).
 */
export function sideContactLine(design: DesignSpec): ContactLine {
  const content = (PAGE_MM[design.page.size].width * design.layout.sidebarWidth) / 100 - 2 * design.page.margin * 0.7;
  const fontMm = design.fonts.baseSize * 0.95 * (25.4 / 72);
  const icons = design.header.contactIcons;
  const room = (content - (icons ? CONTACT_ICON.gapPt * (25.4 / 72) : 0)) / fontMm;
  return { room: Math.max(0, room), icon: icons ? CONTACT_ICON.em : 0, font: design.fonts.body };
}

export interface ResumeDocumentProps {
  resume: ResumeDoc;
  design: DesignSpec;
}

/** The CV in a given design. Reading order in the markup is header, main column, sidebar. */
export function ResumeDocument({ resume, design }: ResumeDocumentProps) {
  const sidebar = design.layout.type !== "single";
  // A design with no sidebar blocks (learned from a one-column sample, then
  // switched to a sidebar) would otherwise get an empty coloured column.
  const blocks: readonly SidebarBlock[] = sidebar ? (design.layout.sidebarBlocks.length ? design.layout.sidebarBlocks : DEFAULT_SIDEBAR_BLOCKS) : [];
  const goesInSide = (key: SectionKey) => sidebar && (isCustomKey(key) ? blocks.includes("custom") : blocks.includes(key));
  const sections = visibleSections(resume);
  const mainKeys = sections.filter((k) => !goesInSide(k));
  const sideKeys = sections
    .filter(goesInSide)
    .sort((a, b) => blocks.indexOf(isCustomKey(a) ? "custom" : a) - blocks.indexOf(isCustomKey(b) ? "custom" : b));
  const contactInSide = sidebar && blocks.includes("contact") && contactItems(resume.contact).length > 0;
  const band = design.header.style === "band";
  const header = <DocHeader contact={resume.contact} design={design} showContact={!contactInSide} showPhoto={!sidebar} />;

  return (
    <article className={specClassNames(design)} style={specToCssVars(design)}>
      {band ? header : null}
      <div className="cv-body">
        <div className="cv-main" data-cv-col="main">
          {band ? null : header}
          {mainKeys.map((key) => (
            <Section key={key} resume={resume} design={design} sectionKey={key} inSide={false} />
          ))}
        </div>
        {sidebar ? (
          <aside className="cv-side" data-cv-col="side">
            {design.header.photo !== "none" && resume.contact.photo ? (
              <Unit id="photo" style={{ display: "flex", justifyContent: "center" }}>
                <Photo contact={resume.contact} design={design} />
              </Unit>
            ) : null}
            {contactInSide ? (
              <section className="cv-section cv-sec-contact">
                <Unit id="h:contact" as="h2" keep className="cv-h">
                  <span>{design.content.sectionTitles.contact?.trim() || "Contact"}</span>
                </Unit>
                <Unit id="contact">
                  <ContactList contact={resume.contact} icons={design.header.contactIcons} fitChars={sideFitChars(design)} line={sideContactLine(design)} />
                </Unit>
              </section>
            ) : null}
            {sideKeys.map((key) => (
              <Section key={key} resume={resume} design={design} sectionKey={key} inSide />
            ))}
          </aside>
        ) : null}
      </div>
    </article>
  );
}
