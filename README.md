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

## Development

```bash
npm test          # unit tests (vitest)
npm run typecheck # tsc across all workspaces
npm run lint      # eslint
```

## Licence

MIT
