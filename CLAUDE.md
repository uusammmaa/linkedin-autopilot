# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

Package manager is **pnpm**, pinned by `packageManager`. `corepack enable` gets the right version.

```bash
pnpm install
pnpm dev              # both servers in parallel — API :8787, UI :5173
pnpm seed             # 9 invented posts, so the playbook has something to show
pnpm typecheck        # all 3 workspaces + scripts/ + e2e/
pnpm lint
pnpm test             # unit (vitest)
pnpm test:e2e         # end-to-end (playwright)
pnpm build            # client production bundle
pnpm eval:models      # re-derive the model choice against the live API
```

Running one thing:

```bash
pnpm vitest run --project core                       # core | server | client
pnpm vitest run packages/core/src/playbook.test.ts
pnpm vitest run -t "shrinks a large lift"
pnpm exec playwright test -g "keeps working when the API goes away"
```

`pnpm test:e2e` starts its own API on **:8788** and a preview client on **:4173**; it does not use the dev servers.

## Architecture

A LinkedIn writing tool whose distinguishing feature is a closed feedback loop: published posts are measured, the measurements become per-feature weights, and those weights are written into the next generation prompt.

```
packages/core   pure domain logic, zero I/O
server          Express + SQLite + the model
client          React + Vite
```

**`packages/core` must stay I/O-free.** The scoring model and the learning loop are the parts most worth testing exhaustively, and they should be testable without a database or a network. It ships **TypeScript source, not compiled JS** (`main` points at `src/index.ts`) — both consumers transpile on the fly, so plain `node` cannot import it.

### The loop, in order

1. **`features.ts`** — 15 interpretable signals per post, each in `[0,1]` with a plain-English label. Nothing learned or embedded, deliberately: these labels get written back into the prompt, so a feature nobody can read is a feature nobody can act on.
2. **`scoring.ts`** — weighted engagement (reshare 6, comment 4, reaction 1, click 0.5) over impressions, **log-transformed** before statistics because the distribution is right-skewed and one viral post would otherwise drag every other z-score negative. Output is a 0–100 index where **50 is the author's own average**.
3. **`playbook.ts`** — per-feature lift (mean index with minus mean index without), then **shrunk by effective sample size**. Confidence is governed by the *smaller* side of the split.
4. **`prompt.ts`** — the only place measurement changes behaviour.

### Invariants worth not breaking

- **Shrinkage is the point.** With eleven posts you will always find a +20 lift and it will be noise. `predictIndex` composes `adjustedDeviation` (distance from the corpus mean), **not** `adjustedLift` — lift spans both sides of the mean, so summing it double-counts. Contributions are damped by `1/√k` because the features are heavily correlated in real posts; without it every decent draft pins to 100 and the predictor can't rank.
- **Posts below `MIN_IMPRESSIONS_TO_SCORE` are excluded from the corpus.** A post published an hour ago has metrics of zero, which is the bottom of the scale and indistinguishable from being seen and ignored. A genuine zero-engagement post *with* impressions still counts — that's a real result.
- **The playbook is derived per request, never stored.** One scan over published posts; no chance of drifting from the metrics it summarises.
- **Metrics are refused on unpublished posts (409).** Learning from a post that never went out poisons the playbook with numbers describing nothing.
- **`PATCH /api/posts/:id` cannot set `published` or `scheduled`** — those have invariants (a timestamp, a slot) that only `/publish` and `/schedule` maintain. Bypassing them once produced a post with metrics that was silently invisible to `measured()`.

### Prompt assembly and caching

`AssembledPrompt` splits the system turn into `stable` (frozen house style, byte-identical across drafting *and* critique) and `volatile` (task + playbook). The generator sends them as two blocks with a cache breakpoint on each. Caching is a prefix match, so **appending the playbook last is load-bearing** — put anything volatile earlier and every recorded metric invalidates the house style too.

Minimum cacheable prefix is model-dependent: **512 tokens on Opus 5, 1024 on Sonnet 5, 4096 on Haiku 4.5.** Below it the marker is silently ignored — no error, no charge, no entry. The system turn is ~1,200 tokens, so caching engages on sonnet/opus and does nothing on the default model.

### Fabrication is the disqualifying failure

This app writes first-person claims about the author's own work, so an invented "$4,200 a month" is not a quality problem — it publishes a lie under their name. Two defences, and both matter:

1. The house-style rule in `prompt.ts` names the failure **concretely** (*"a shorter live session", not "a 45-minute session"*) and closes the loophole where invented specifics hide inside suggestions. This text is measured, not decorative: stating it abstractly left `claude-haiku-4-5` fabricating in 6 of 6 drafts; naming it took it to 0 of 18. A test pins it — shortening it should fail CI.
2. `fabrication.ts` is the deterministic backstop, since a prompt is probabilistic and haiku still slips ~1 in 40. It **over-reports by design**: being asked to glance at a number is cheaper than publishing a wrong one.

Default model is `claude-haiku-4-5` — cheapest, and it clears the bar. `pnpm eval:models` re-derives that from scratch and stops at the first model that passes.

## Testing

The tests that matter most assert **the loop actually closes** — that measured data reaches the system turn, and that inverting the results inverts the advice. That failure mode is invisible from outside: the app would still generate and still record, and the numbers would quietly stop mattering.

E2E runs the **production bundle** against a real server, real SQLite and the real scheduler, with **no API key on purpose** (a test asserts drafting fails legibly rather than with a 500). Only `/api/drafts` and `/api/critique` are intercepted — the only routes that cost money and the only non-deterministic ones. One in-memory DB serves the whole run, so each test clears it through the public API; nothing exists in production purely to make tests pass.

## Gotchas

- **pnpm 10 does not run dependency build scripts unless allow-listed.** `better-sqlite3`, `esbuild` and `@tailwindcss/oxide` are named in `pnpm-workspace.yaml`. A missing entry fails at *runtime*, not install — it looks like an application bug.
- **Tailwind v4 `@apply` takes utilities, not other component classes.** `.btn-primary { @apply btn }` fails the build; group the selectors instead.
- Publishing does **not** post to LinkedIn — no API access exists for ordinary apps. It flips state and stamps the time; posting and reading metrics back are manual. Don't let the UI imply otherwise.
- Renaming a `FeatureKey` is a breaking change: keys are persisted alongside historical scores.
