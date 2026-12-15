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
cp .env.example .env.local   # optional, see below
npm run dev                  # http://127.0.0.1:3000
```

The app needs one AI engine. On your own computer there are four, and **Settings → What
drafts for you** shows which are ready. For the two plans, Settings has a **Sign in with
Claude** or **Sign in with ChatGPT** button when the app is installed but signed out: it
opens that app's own sign-in in a terminal window and your browser. Applicable never sees
your password or login.

| Engine | What it needs | Notes |
| --- | --- | --- |
| **Your Claude plan** | [Claude Code](https://claude.com/claude-code) installed and signed in with your Claude account (Pro or Max) | No API key. Drafting counts toward your plan's usage limits. The app starts Claude Code with every tool switched off and refuses to draft if it cannot confirm that. |
| **Your ChatGPT plan** | OpenAI's [Codex](https://github.com/openai/codex) (`npm install -g @openai/codex`) signed in with your ChatGPT account | No API key. Drafting counts toward your plan's usage limits. Codex cannot read PDF pages, so a scanned CV needs another engine. See the note below. |
| **A model on this computer** | [Ollama](https://ollama.com) running with a model pulled | Nothing leaves the computer and no account is needed. Slower and less exact. See [docs/local-models.md](docs/local-models.md). |
| **Claude API key** | A key from console.anthropic.com, in Settings or as `ANTHROPIC_API_KEY` | Billed per use. The only engine on a hosted deployment. |

Left on **Automatic**, the app uses an API key if there is one, then your Claude plan,
then your ChatGPT plan, then a local model. The plans and the local model are offered only
when the app is opened on the computer it runs on, which is why `npm run dev` and
`npm start` listen on `127.0.0.1` only. They are switched off on hosting platforms.

**How the ChatGPT plan is limited.** Each call runs `codex exec` once, in an empty
folder with a read-only sandbox, without your own Codex settings, rules, connectors or web
search, and with every optional feature that adds a tool switched off. Codex's newer
models keep some tools that no setting removes: a code tool, a tool that starts a helper
agent, and calls that ask you or message you. In our tests the code tool failed because
the program that runs code is switched off; a helper started under the same limits could
not run code or read a file, and wrote nothing; and the ask and message calls were accepted, but
nobody is there to answer them in a `codex exec` run. The app tells the model it has no
tools. It stops the call and keeps nothing as soon as Codex reports or logs any step
other than thinking and writing the answer, such as a failed tool call or waiting for a
helper. Codex does not report the start of a helper, so a helper that only writes text
is not caught; it uses some of your plan. GPT-5.6-Luna has no helper tool: choose it
under **ChatGPT model** in Settings if you want none at all.

| Variable | Purpose |
| --- | --- |
| `ANTHROPIC_API_KEY` | Server-side Claude key. Optional: each user can add their own key in Settings (kept in their browser, sent only with their requests). |
| `APP_ACCESS_CODE` | Recommended on a public deployment with a server key: users must enter this code before the server key is used. Also required reading if you bind the app to more than `127.0.0.1`. |
| `APPLICABLE_MODEL` | Default Claude model (`claude-opus-5-5` if unset). Users can pick another in Settings. |
| `APPLICABLE_DISABLE_FALLBACKS` | Set to `1` to turn off the automatic fallback model used when a request is declined. |
| `APPLICABLE_LOCAL_ENGINES` | Set to `0` to switch off the Claude plan, ChatGPT plan and local model engines. |
| `APPLICABLE_CLAUDE_BIN` | Path to the Claude Code program, if it is not on `PATH`. |
| `APPLICABLE_CODEX_BIN` | Path to the Codex program, if it is not found in the npm install (on Windows, the `codex.exe` inside it). |
| `APPLICABLE_OLLAMA_URL`, `APPLICABLE_LOCAL_MODEL`, `APPLICABLE_LOCAL_MAX_CONTEXT` | Local model settings, see [docs/local-models.md](docs/local-models.md). |

Deploy anywhere that runs Next.js (Node runtime). Drafting requests stream for up to a
few minutes, so the host must allow long-running responses (`maxDuration` is set to 300 s
on the drafting routes).

## How it is built

```
src/lib/types.ts            data contracts (Zod): profile, CV, cover letter, job analysis, application
src/lib/ats/                deterministic engine: tokenising, synonym/variant matching, keyword
                            finalising, profile matching, ATS scoring, integrity checks
src/lib/ai/                 the four engines behind one interface (API, Claude plan, ChatGPT plan, local model),
                            prompts, output schemas and the drafting pipeline
src/lib/ingest/             job-posting fetch + HTML extraction, CV file parsing (PDF/DOCX/text)
src/lib/design/             design spec, ten presets, fonts, CSS variables
src/lib/export/             Word export and download helpers
src/lib/store.ts            browser state (Zustand + IndexedDB), backup/restore
src/lib/server/             engine choice, access checks, local-engine detection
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
