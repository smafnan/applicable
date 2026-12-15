# Running Applicable on a local model

Applicable can draft with a model that runs on your own computer through
[Ollama](https://ollama.com). Nothing leaves the machine and no account is needed.
It is slower than Claude and less exact, so treat it as the fallback for when Claude is
not available, and read the accuracy flags with more care.

## Set it up

1. Install Ollama and start it.
2. Pull a model, for example `ollama pull qwen3.5:9b`.
3. Run the app on the same computer (`npm run dev` or `npm start`).
4. Open **Settings → What drafts for you** and choose **A model on this computer**, or
   leave it on **Automatic**: a local model is used when there is no API key and Claude
   Code is not signed in.

The engine is offered only when the app is opened on the computer it runs on
(`localhost`). It is switched off on hosting platforms.

## Which model

| Model | Download | Notes |
| --- | --- | --- |
| `qwen3.5:9b` | 6.6 GB | Suggested default. Reads images, so design samples work. |
| `gemma4:12b` | 8.0 GB | Alternative with strong multilingual writing. Needs more memory. |
| `qwen2.5vl:7b` | 6.0 GB | Works, with weaker judgement of which keywords matter. |

Sizes are the default quantised builds in the Ollama library. A model needs roughly its
download size in free memory (graphics memory or RAM), plus 2 to 4 GB for a long posting.

**What has been measured.** Only `qwen2.5vl:7b` has been run through this app: two full
applications on a laptop with integrated graphics and 32 GB of memory, from a one-page
profile and a posting of about 200 words.

- Reading the posting and matching it to the profile took about 2 minutes; the CV, its
  fact-check and the cover letter about 4 more. Six to seven minutes in all.
- It found 25 keywords, all of them in the posting, but called 22 of them must-haves and
  missed close matches that Claude found (a "roadmap" bullet for "product roadmap").
- The CV kept the profile's facts and reworded little. The cover letter was one generic
  paragraph.
- Its fact-check caught one real overstatement. It also objected to lines that were
  correct. Objections to lines copied word for word from the profile are removed
  automatically; the others are shown, and need reading with a critical eye.
- The model held about 9 GB of memory. With less than 1 GB left free on the computer, one
  run lost its cover letter to an out-of-memory error. Close other programs first.

The two models above it in the table are suggested from their published size and
capabilities, not from a measurement here.

When Settings names no model, the app picks from what is installed in the order of
`PREFERRED_LOCAL_MODELS` in `src/lib/server/local-engines.ts`, then by size.

## What the engine does for you

- **Structured answers.** Every request carries the JSON schema of the expected answer,
  and the answer is validated again in the app.
- **No silent cut-offs.** Ollama drops the start of a prompt that does not fit the
  context window. The engine asks it not to, grows the window when a posting needs it,
  and reports "too long" instead of drafting from half a posting.
- **No runaway lists.** Small models sometimes repeat list items without end. Every list
  in the answer is capped at 40 items.

## Limits

- A scanned PDF (no text layer) cannot be read by a local model. Paste the text instead.
- A design sample must be an image, and the model must read images. PDF samples need Claude.
- If a claim cannot be verified, it is flagged, exactly as with Claude. Expect more flags,
  and some that are wrong: a small model is a weaker fact-checker than it is a writer.

## Settings for the server

| Variable | Purpose |
| --- | --- |
| `APPLICABLE_LOCAL_ENGINES` | `0` switches off both local engines (Claude plan and local model). |
| `APPLICABLE_OLLAMA_URL` | Where Ollama listens. Default `http://127.0.0.1:11434`. |
| `APPLICABLE_LOCAL_MODEL` | The model to use when Settings names none. |
| `APPLICABLE_LOCAL_MAX_CONTEXT` | Largest context window to ask for, in tokens. Lower it if the computer runs out of memory. |
