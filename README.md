# Applicable

Paste a job link or a job description. Get a CV and cover letter rewritten for that
job, an ATS match score, and an accuracy check on every claim — then edit, restyle
and export.

## What it does

- **Reads the job** — from a link (JSON-LD / readable text, with SSRF protection) or pasted
  text — and extracts the title, requirements and up to 45 keywords, each one verified to
  be literally in the posting and ranked must-have / preferred / bonus.
- **Compares it with your profile.** Your CV is imported once (PDF, Word or text) into a
  structured master profile. Every keyword is marked *in your profile*, *supported by a
  verbatim quote*, or a *gap*. You can confirm gaps you genuinely have.
- **Tailors the CV and writes the cover letter** in the posting's own wording, with the
  right terms in the title, summary, skills and most recent roles.
- **Scores it the way an ATS reads it** — keywords 45, placement 20, format 15,
  content 20 — live, as you edit, with concrete suggestions.
- **Never invents.** Employers, titles, dates, degrees and contact details are copied from
  your profile in code, not written by the model. Gap keywords are stripped from skills.
  Every CV and cover letter goes through a deterministic integrity check plus an AI
  fact-check, with one revision round that is fact-checked again; anything still
  unverified is shown as a flag for you to fix or confirm. If the AI fact-check cannot
  finish, the result says so.
- **Editing** — every section, bullet reordering, section order/visibility/headings, and
  one-tap AI rewrites that stay within your facts.
- **Designs** — ten built-in designs, all adjustable (colour, fonts, spacing, layout), or
  upload a sample CV (PDF or screenshot) and its design is recreated for your content.
- **Export** — PDF (print dialog, real selectable text), Word `.docx` (always
  single-column and ATS-safe), plain text, or copy to clipboard.

Your profile and applications are stored in your browser (IndexedDB). Nothing is kept
on the server. Email addresses and phone numbers are removed in code before any text
reaches the model, and your photo is never sent. Two exceptions, also stated in the app:
a scanned PDF CV (no text layer) is sent as page images so the model can read it, and a
design sample is sent as the file you upload.

## Run it

```bash
npm install
cp .env.example .env.local   # add ANTHROPIC_API_KEY, or paste a key in Settings instead
npm run dev                  # http://localhost:3000
```

| Variable | Purpose |
| --- | --- |
| `ANTHROPIC_API_KEY` | Server-side Claude key. Optional — each user can add their own key in Settings (kept in their browser, sent only with their requests). |
| `APP_ACCESS_CODE` | Recommended on a public deployment with a server key: users must enter this code before the server key is used. |
| `APPLICABLE_MODEL` | Default model (`claude-opus-5-5` if unset). Users can pick another in Settings. |
| `APPLICABLE_DISABLE_FALLBACKS` | Set to `1` to turn off the automatic fallback model used when a request is declined. |

Deploy anywhere that runs Next.js (Node runtime). Drafting requests stream for up to a
few minutes, so the host must allow long-running responses (`maxDuration` is set to 300 s
on the drafting routes).

## How it is built

```
src/lib/types.ts            data contracts (Zod): profile, CV, cover letter, job analysis, application
src/lib/ats/                deterministic engine: tokenising, synonym/variant matching, keyword
                            finalising, profile matching, ATS scoring, integrity checks
src/lib/ai/                 Claude client, prompts, output schemas and the drafting pipeline
src/lib/ingest/             job-posting fetch + HTML extraction, CV file parsing (PDF/DOCX/text)
src/lib/design/             design spec, ten presets, fonts, CSS variables
src/lib/export/             Word export and download helpers
src/lib/store.ts            browser state (Zustand + IndexedDB), backup/restore
src/app/api/                route handlers (NDJSON progress streams)
src/components/document/    CV + cover-letter renderer, pagination, print-to-PDF
src/components/workspace/   editor, live preview, score panel
src/components/wizard/      new-application flow
src/components/ui/          design-system primitives
```

The drafting pipeline (`src/lib/ai/pipeline.ts`): analyse job → match keywords → tailor
(draft → integrity check + audit → at most one revision) → cover letter (written against
the tailored CV). Model output is always structured JSON validated with Zod; job text,
CV text and sample files are fenced as untrusted data.

```bash
npm test          # engine, pipeline (scripted model) and export tests
npm run typecheck
npm run lint
npm run build
```

## Good to know

- LinkedIn, Indeed and some other boards block automated reading. If a link fails, paste
  the description instead.
- Two-column designs look good but some ATS read them out of order; they are labelled,
  and the Word export is always single-column.
- An ATS score is an estimate of keyword and format fit, not a guarantee of an interview.
- Data lives in one browser. Use **Settings → Export backup** to move it.
