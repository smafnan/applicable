# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

One job seeker using the app for their own applications, on their own Windows laptop, usually signed in to a Claude plan or a ChatGPT plan and without an API key. They apply to many jobs over weeks, hear back from few, and want every application to be accurate, relevant to the posting and quick to produce. The app can also be hosted for other job seekers (a Netlify deployment exists), where only the API-key engine is offered. (Inferred from the owner's requests in December 2026; not asked as a separate question.)

## Product Purpose

Applicable reads a job posting, rewrites the user's CV and cover letter for that job from their own profile, scores the result the way an applicant tracking system reads it, and checks every claim against the profile so nothing is invented. It then keeps track of every application: what was applied to, when, what stage it is at, what is pending and what happened. Success: the user sends more applications that are true and well matched, and always knows where each one stands and what to do next.

## Positioning

It never invents. Employers, titles, dates, degrees and contact details are copied from the profile in code; every figure, skill and claim in the draft is checked by rules and by a second AI pass, and anything unverified is shown as a flag. It drafts through the plan the user already pays for (Claude or ChatGPT, later Gemini) and keeps all data in the browser.

## Operating Context

- Runs locally (`npm run app` or `Applicable.cmd`) on 127.0.0.1, or hosted on Netlify with a 60-second request limit.
- Engines, in the owner's order: Claude plan, ChatGPT plan, Gemini, Claude API key, a local model (Ollama).
- Workflow: import the CV once into a master profile; paste a job link or text; review keywords and gaps; generate; edit; pick a design; export PDF, Word or text; then track the application until an outcome.
- A draft takes one to four minutes on a plan engine.
- Profile, applications and designs live in IndexedDB in the browser. Backups are exported and restored as a file.

## Capabilities and Constraints

- Screens: applications home and tracker, new-application wizard, application workspace (CV, cover letter, score, accuracy flags), profile, designs, settings.
- Tracker (requested 2026-12-15): how many jobs applied to, what is pending, each application's status and dates, and analysis with charts of progress. Described by the owner as "a whole CRM for job tracking".
- The CV document templates and the document renderer are a separate system and are not part of app redesigns unless asked.
- Semantic tones used across the app and its tests: matched, close, ai, attention, gap.
- Tests query accessible names and plain-language labels; these must keep working.
- Next.js 16 (App Router), React 19, Tailwind 4, Zustand, Vitest.

## Brand Commitments

- Name: Applicable.
- Plain, direct language in every label and message.
- Binding visual brief from the owner (2026-12-15), in their words: "very unique and catchy and futuristic design", "hover effects, animation, and GSAP scrolling effect", "it should be very creative and unique", "the one which nobody has ever seen before", "don't create anything bland and simple". Two earlier designs were rejected as "very standard" and "bland, tasteless, and simple". Restraint on working screens is not wanted here; this brief outranks any default that asks for it.

## Evidence on Hand

- No customers, testimonials, pricing or usage figures exist. Do not invent any.
- Demonstration data must be synthetic and labelled as sample data (made-up companies, postings and people).

## Product Principles

1. Truth first: nothing appears in a CV or letter that the profile does not support.
2. One move to the next application: the path from a posting to a finished, tracked application is short.
3. The user always knows where every application stands and what is waiting on them.
4. The user's data stays on their machine.
5. The interface should feel like an event, not a form: visible motion and character, without slowing the task.

## Accessibility & Inclusion

WCAG AA contrast, keyboard access to every control, visible focus, and a reduced-motion path for every animation.
