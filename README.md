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

![The playbook view, showing measured lift against believed lift for each writing feature](docs/playbook.png)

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
corepack enable           # pnpm, at the version this repo pins
pnpm install
cp .env.example .env      # add your ANTHROPIC_API_KEY
pnpm seed                 # optional: a fake history so the playbook has something to show
pnpm dev                  # API on :8787, UI on :5173
```

`pnpm seed` writes nine invented posts with invented numbers, so the
learning loop is visible immediately instead of after a month of publishing. It
refuses to run against a database that already has posts in it, so it cannot
mix fake numbers into real ones.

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

## Choosing a model, and what it costs

The default is `claude-haiku-4-5` — the cheapest current model. That was not
the obvious answer, and it is not a guess:

```bash
pnpm eval:models
```

The script drafts 18 posts on each model from cheapest upward and stops at the
first that clears the bar. One failure mode is disqualifying rather than merely
bad: **fabricated specifics**. This app writes first-person claims about your
own work, so a model that invents "$4,200 a month" or "twelve engineers" is not
slightly worse — it publishes a lie under your name.

On the first pass every model was priced out of the running or failing:

| Model | Fabrications (6 drafts) |
| --- | --- |
| `claude-haiku-4-5` | **6 of 6** |
| `claude-sonnet-5` | 1 of 6 |
| `claude-opus-5` | 0 of 6 |

The tempting move is to buy a bigger model. Instead the house-style rule was
rewritten twice, each time naming the failure more concretely:

1. Give examples of the substitution wanted — *"a shorter live session", not "a 45-minute session"*. Haiku went 6 → 1.
2. Close the loophole the residual failures all used. Every remaining slip was an invented duration inside a **suggestion** ("try a 30-minute pairing session"), which the model treated as exempt from a rule about reporting. Saying so explicitly, plus a final "find every digit and point to where it came from" pass, took haiku to **0 of 18**.

**The entire gap between the cheapest and most expensive model here was a
prompt problem wearing a model problem's clothes.** Final measurement:

| Model | $/MTok in-out | Fabrications | Latency | Cost / 100 drafts |
| --- | --- | --- | --- | --- |
| `claude-haiku-4-5` | 1 / 5 | **0 of 18** | 7.3 s | **$0.18** |
| `claude-sonnet-5` | 2 / 10 | 0 of 18 | 20 s | $1.26 |
| `claude-opus-5` | 5 / 25 | 0 of 18 | 16 s | $2.77 |

Haiku is ~7x cheaper than sonnet per draft and roughly three times faster. All
three pass, so the more expensive ones are there if you prefer their prose.

### The guard behind the prompt

A prompt is a probabilistic instrument, and across every run haiku still slipped
about **once in forty drafts**. For a sentence that publishes under your name,
that is not good enough to leave to instructions alone — so the last check is
deterministic. `findFabricatedNumbers` pulls every figure out of a draft and
flags any that cannot be traced back to your brief, and the API returns those
flags alongside each variant.

It deliberately over-reports: it cannot know whether "three things" is real, so
it surfaces the sentence and lets you decide. Being asked to glance at a number
is far cheaper than publishing a wrong one. The same function backs the
evaluation script, so the thing measuring the models and the thing protecting
you in the UI cannot drift apart.

### Prompt caching

The system turn is sent as two blocks with a cache breakpoint on each: the
frozen house style first, then the task and the measured playbook. Caching is a
prefix match, so this is what lets the house style survive as a cache entry
every time you record a metric — and lets drafting and critique share one,
since that half is byte-identical between them.

The minimum cacheable prefix is model-dependent, and this is a real trap: it is
**512 tokens on Opus 5, 1024 on Sonnet 5, but 4096 on Haiku 4.5**. Below the
minimum the marker is silently ignored — no error, no charge, no cache entry.
This app's system turn is around 1,200 tokens, so caching engages on sonnet and
opus (confirmed: billed input drops from 1,534 tokens to 53) and does nothing at
all on the default model. Haiku is still far cheaper without it, which is why it
remains the default. `pnpm eval:models` prints whether caching actually hit,
rather than assuming it did.

## The interface

Three views, and one idea holding them together.

**Compose** takes a brief and returns variants, each carrying the score your
own published posts predict for it — before you spend a second model call on a
critique. Any figure the model produced that isn't in your brief is flagged in
red above the draft.

**Queue** is the lifecycle: draft → queued → published, with a five-field form
for pasting back what LinkedIn reported.

![The compose view, with the empty state listing what the next draft will be written against](docs/compose.png)

**Playbook** is the only screen that justifies the app existing, so it leads
with evidence rather than a verdict. Each learned signal is drawn twice on one
axis: a hollow outline for what the raw numbers said, and a solid bar inside it
for the portion actually believed after shrinkage. **The gap between them is
the doubt**, and it visibly closes as you publish more. A conventional bar
chart would show "+40" and be confidently wrong about two posts' worth of
evidence.

The design leans on that: plotting-paper ground, Space Grotesk over IBM Plex
Sans and Mono, and exactly two signal colours. It reads as a measuring
instrument because that is what it is.

## Development

```bash
pnpm test          # unit tests (vitest)
pnpm test:e2e      # end-to-end (playwright)
pnpm typecheck     # tsc across every workspace, plus scripts and e2e
pnpm lint          # eslint
```

The repo uses **pnpm**, pinned by the `packageManager` field so CI and local
development cannot drift. `corepack enable` is enough to get the right version;
no global install needed. Note that pnpm 10 does not run dependency build
scripts unless they are allow-listed — `better-sqlite3`, `esbuild` and
`@tailwindcss/oxide` are named in `pnpm-workspace.yaml`, and adding a dependency
that needs to compile something means adding it there too.

The end-to-end suite runs the production bundle against a real server, a real
SQLite database and the real scheduler. Only the two model-backed routes are
intercepted — they are the only ones that cost money and the only ones that are
non-deterministic, and neither is what the tests are checking. It runs with **no
API key on purpose**: the app has to stay usable without one, and a test asserts
that drafting fails with a legible message rather than a 500.

## Licence

MIT
