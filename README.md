# LinkedIn Autopilot

Drafts, schedules and scores LinkedIn content — then feeds the engagement it
actually earned back into the next draft.

Most writing assistants optimise against a guess. This one keeps a ledger:
every published post is logged with its real impressions, reactions, comments
and reshares. A feature extractor turns each post into a vector (hook style,
length band, question, list structure, CTA, emoji density, link presence, …),
the scoring model attributes performance to those features, and the resulting
weights are folded into the next generation prompt. The prompt gets better
because the numbers moved, not because the model was told to try harder.

## What's in the box

| Piece | What it does |
| --- | --- |
| **Draft** | Generates post variants from a topic, angle and audience, using the learned playbook as context. |
| **Score** | Rates a draft before publishing — a predicted engagement score plus per-feature reasoning. |
| **Schedule** | Queues posts to a publish slot, with a lightweight scheduler that advances state on time. |
| **Track** | Records real metrics per published post and computes a normalised engagement score. |
| **Learn** | Recomputes per-feature lift from tracked results and rewrites the playbook injected into the drafting prompt. |

## Layout

```
packages/core   pure domain logic — features, scoring, playbook, prompt assembly
server          Express API, SQLite persistence, model calls, scheduler
client          React + Vite frontend
```

`@autopilot/core` is published as **TypeScript source, not compiled JavaScript** —
its `main` points at `src/index.ts`. Both consumers transpile on the fly (`server`
runs under `tsx`, `client` goes through Vite), so there is no build step to keep in
sync and no stale `dist/` to debug. The tradeoff is that plain `node` cannot import
it: anything consuming `@autopilot/core` has to go through a bundler or a TS-aware
loader.

## Quickstart

```bash
npm install
cp .env.example .env      # add your ANTHROPIC_API_KEY
npm run dev               # API on :8787, UI on :5173
```

## The API

| Method | Route | Does |
| --- | --- | --- |
| `POST` | `/api/drafts` | Generate variants from a brief, each with a local predicted index |
| `POST` | `/api/critique` | Model critique of one draft, plus the playbook's own prediction |
| `GET` | `/api/posts` | List posts, optionally filtered by `?status=` |
| `POST` | `/api/posts` | Save a draft |
| `PATCH` | `/api/posts/:id` | Edit body or status |
| `DELETE` | `/api/posts/:id` | Remove a post |
| `POST` | `/api/posts/:id/schedule` | Queue for an ISO 8601 slot |
| `POST` | `/api/posts/:id/publish` | Mark published now |
| `PUT` | `/api/posts/:id/metrics` | Record real impressions, reactions, comments, reshares, clicks |
| `GET` | `/api/playbook` | Current learned playbook |
| `GET` | `/api/analytics` | Scored corpus and summary |

The playbook is **derived, never stored** — recomputing it costs one scan over
published posts and removes any chance of it drifting out of sync with the
metrics it claims to summarise.

### What "publish" means

LinkedIn does not offer post-creation access to ordinary applications, so this
app does not push anything to LinkedIn. Publishing flips the post's own state
and stamps the time, which drains the queue on schedule and makes the post
eligible for metrics. The actual posting is a copy and a paste, and recording
the numbers afterwards is manual. That is the honest boundary of the thing.

## Choosing a model

The default is `claude-sonnet-5`, and it was chosen by measurement rather than
by taste. Run the evaluation yourself:

```bash
npx tsx scripts/model-eval.ts
```

It drafts against three briefs on each model from cheapest upward and scores
the results. One failure mode is disqualifying rather than merely bad:
**fabricated specifics**. This app writes first-person claims about the
author's own work, so a model that invents "$4,200 a month" or "twelve
engineers" is not slightly worse — it publishes a lie under your name.

Measured over 18 drafts per model:

| Model | $/MTok in-out | Fabrications | Mean latency |
| --- | --- | --- | --- |
| `claude-haiku-4-5` | 1 / 5 | **3 of 18** | 6.4 s |
| `claude-sonnet-5` | 2 / 10 | **0 of 18** | 20 s |
| `claude-opus-5` | 5 / 25 | 0 of 18 | 16 s |

Haiku is cheapest and three times faster, and it is the wrong choice: it kept
inventing durations and figures the brief never supplied. Opus is also clean
but costs 2.5x sonnet with no measured advantage on this task. Sonnet is the
cheapest model that clears the bar, so that is the default.

Worth noting what actually fixed this. On the first pass haiku fabricated in
**every one of six** drafts and sonnet in one. Rather than reaching straight
for a bigger model, the house-style rule was rewritten to name the failure
concretely — "a shorter live session", not "a 45-minute session" — and that one
change took haiku from 6 to 1 and sonnet to 0. Most of the gap between models
here was a prompt problem wearing a model problem's clothes.

## Development

```bash
npm test          # unit tests (vitest)
npm run typecheck # tsc across all workspaces
npm run lint      # eslint
```

## Licence

MIT
