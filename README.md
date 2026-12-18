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
- **Tracker** (`/tracker`) — every application with its dated history: what was sent and
  when, what is waiting, interviewing, offered or closed, and which have had no news for
  14 days. The figures are read out in plain sentences, with a weekly sent-and-answered
  chart, how far applications got, which sources get answers, what needs you this week,
  and a full list you can filter, sort and edit. Applications sent outside the app can be
  logged by hand. With no applications yet it shows invented sample data, clearly marked.
- **Looks** — the whole app comes in five looks, switched at any time:
  - **Orbit** (the default): night sky, a cobalt sidebar, gold accents, a slowly turning
    ring of ticks; Onest and Anybody.
  - **Dispatch**: shipping labels on a black belt, orange tags, hazard tape, hard edges;
    Archivo, Big Shoulders Display and Martian Mono.
  - **Night Line**: a night-service transit map; the menu is a line with a station per
    page and a rail that fills as you scroll; Overpass.
  - **Readout**: one white ink on black, a blinking cursor, a scroll progress line;
    Martian Mono.
  - **Plain**: the light, quiet original.

  The switch is at the bottom of the sidebar (the "Look" menu at the top on a phone, the
  bar at the bottom of the tracker), or add `#orbit`, `#dispatch`, `#nightline`,
  `#readout` or `#plain` to the address. The choice is remembered in this browser and
  applied before the page paints. Each look also draws the tracker its own way and has
  its own page-entry motion (GSAP), which is skipped when the system asks for reduced
  motion. CV and cover-letter previews and exports are never affected by the look.
  The fonts are bundled from npm (`@fontsource-variable`, all under the SIL Open Font
  License), so nothing is fetched from a font service.
  The first sketches of each look and screenshots of the finished ones are in
  [`docs/looks/`](docs/looks/README.md).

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

The app needs one AI engine. On your own computer there are five, and **Settings → What
drafts for you** shows which are ready. For the plans and the Google account, Settings has
a **Sign in with Claude**, **Sign in with ChatGPT** or **Sign in with Google** button when
the app is installed but signed out: it opens that app's own sign-in in a terminal window
and your browser. Applicable never sees your password or login.

| Engine | What it needs | Notes |
| --- | --- | --- |
| **Your Claude plan** | [Claude Code](https://claude.com/claude-code) installed and signed in with your Claude account (Pro or Max) | No API key. Drafting counts toward your plan's usage limits. The app starts Claude Code with every tool switched off and refuses to draft if it cannot confirm that. |
| **Your ChatGPT plan** | OpenAI's [Codex](https://github.com/openai/codex) (`npm install -g @openai/codex`) signed in with your ChatGPT account | No API key. Drafting counts toward your plan's usage limits. Codex cannot read PDF pages, so a scanned CV needs another engine. See the note below. |
| **Your Google account (Gemini)** | Google's [Gemini CLI](https://github.com/google-gemini/gemini-cli) (`npm install -g @google/gemini-cli`) signed in with your Google account | No API key. Drafting counts toward your account's Gemini limits. Works from text only: it cannot read a scanned CV or copy a design from a sample. See the note below. |
| **Claude API key** | A key from console.anthropic.com, in Settings or as `ANTHROPIC_API_KEY` | Billed per use. The only engine on a hosted deployment. |
| **A model on this computer** | [Ollama](https://ollama.com) running with a model pulled | Nothing leaves the computer and no account is needed. Slower and less exact. See [docs/local-models.md](docs/local-models.md). |

Left on **Automatic**, the app uses the first one that is ready, in the order of the
table: your Claude plan, then your ChatGPT plan, then your Google account, then an API
key, then a local model. A key is no longer used before a plan that is signed in. Every
engine but the API key is offered only when the app is opened on the computer it runs on,
which is why `npm run dev` and `npm start` listen on `127.0.0.1` only. They are switched
off on hosting platforms, where the API key is the only engine.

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

**How the Gemini engine is limited.** Each call starts the Gemini program once, without a
terminal, in an empty folder, with a policy file that denies every tool and with none of
your Gemini extensions or connectors loaded. Gemini reads commands in its prompt (a line
that starts with `/`, or `@` followed by a file name), so the posting and your profile
never go in the prompt: they go in as the program's instructions file, which is not read
for commands, and the prompt is one fixed sentence. The app stops the call and keeps
nothing if Gemini reports a tool step or anything else it does not know. The engine is
offered only while Gemini is set to sign in with Google, and API keys in the environment
are not passed on, so nothing is billed to a key. The model is Gemini's own default unless
`APPLICABLE_GEMINI_MODEL` names one. This engine has been run only with Gemini signed
out, where it correctly says to sign in. Drafting through it, and how it behaves with a
posting that tries to misuse it, are not tested yet.

| Variable | Purpose |
| --- | --- |
| `ANTHROPIC_API_KEY` | Server-side Claude key. Optional: each user can add their own key in Settings (kept in their browser, sent only with their requests). |
| `APP_ACCESS_CODE` | Recommended on a public deployment with a server key: users must enter this code before the server key is used. Also required reading if you bind the app to more than `127.0.0.1`. |
| `APPLICABLE_MODEL` | Default Claude model (`claude-opus-5-5` if unset). Users can pick another in Settings. |
| `APPLICABLE_DISABLE_FALLBACKS` | Set to `1` to turn off the automatic fallback model used when a request is declined. |
| `APPLICABLE_LOCAL_ENGINES` | Set to `0` to switch off the Claude plan, ChatGPT plan, Gemini and local model engines. |
| `APPLICABLE_CLAUDE_BIN` | Path to the Claude Code program, if it is not on `PATH`. |
| `APPLICABLE_CODEX_BIN` | Path to the Codex program, if it is not found in the npm install (on Windows, the `codex.exe` inside it). |
| `APPLICABLE_GEMINI_BIN`, `APPLICABLE_GEMINI_MODEL` | Path to Gemini's script (`bundle/gemini.js` in its npm install) if it is not found, and a Gemini model to use in place of its default. |
| `APPLICABLE_OLLAMA_URL`, `APPLICABLE_LOCAL_MODEL`, `APPLICABLE_LOCAL_MAX_CONTEXT` | Local model settings, see [docs/local-models.md](docs/local-models.md). |

Deploy anywhere that runs Next.js (Node runtime). Drafting requests stream for up to a
few minutes, so the host must allow long-running responses (`maxDuration` is set to 300 s
on the drafting routes).

## How it is built

```
src/lib/types.ts            data contracts (Zod): profile, CV, cover letter, job analysis, application
src/lib/ats/                deterministic engine: tokenising, synonym/variant matching, keyword
                            finalising, profile matching, ATS scoring, integrity checks
src/lib/ai/                 the five engines behind one interface (Claude plan, ChatGPT plan, Gemini, API, local model),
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
src/lib/look.ts             the five looks, the saved choice and the script that applies it before paint
src/app/looks/              one stylesheet per look (colours, fonts, shapes, decoration) plus the switch
src/components/shell/       app shell, the look switch and per-look page motion
src/components/tracker/     the tracker: its data model, shared charts and panels, and one folder per look
src/lib/tracker.ts          tracker figures, history and analysis sentences (pure functions)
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
