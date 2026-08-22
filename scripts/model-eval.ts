/**
 * Picks the cheapest model that is actually good enough for this job.
 *
 * Run with: npm run eval:models
 *
 * Models are tried from cheapest upward and the run stops at the first one
 * that clears the bar, so a passing cheap model costs nothing to confirm.
 *
 * One failure mode is disqualifying rather than merely bad: **fabricated
 * specifics**. This app writes first-person claims about the author's own
 * work, so a model that invents "$4,200 a month" or "twelve engineers" is not
 * a slightly worse model — it publishes a lie under their name. Everything
 * else measured here (banned corporate phrasing, whether the variants are
 * genuinely distinct, whether the learned playbook was applied) is
 * tie-breaking.
 *
 * The fabrication check is `findFabricatedNumbers` from the core package —
 * the same code that flags drafts in the UI, deliberately not a second copy
 * with its own bugs. It over-reports, so the offending sentences are printed
 * for a human to confirm rather than only a count.
 */

import { ClaudeGenerator } from "../server/src/generator";
import { loadConfig } from "../server/src/config";
import {
  buildPlaybook,
  extractFeatures,
  findFabricatedNumbers,
  type Brief,
  type ScoredPost,
} from "../packages/core/src";

/** Cheapest first. `cacheMinimum` is the shortest prefix the model will cache. */
const LADDER = [
  { id: "claude-haiku-4-5", inputPerMTok: 1, outputPerMTok: 5, cacheMinimum: 4096 },
  { id: "claude-sonnet-5", inputPerMTok: 2, outputPerMTok: 10, cacheMinimum: 1024 },
  { id: "claude-opus-5", inputPerMTok: 5, outputPerMTok: 25, cacheMinimum: 512 },
];

/** Each brief produces `variants` drafts, and the whole set runs `PASSES` times. */
const PASSES = 3;

const BRIEFS: Brief[] = [
  {
    topic: "we deleted our staging environment",
    audience: "engineering leaders at Series B startups",
    angle: "it cost more than it caught",
    variants: 2,
  },
  {
    topic: "hiring without take-home tests",
    audience: "engineering managers",
    angle: "they filter for free time, not skill",
    variants: 2,
  },
  {
    topic: "why our on-call rota stopped burning people out",
    audience: "infrastructure teams",
    angle: "the fix was fewer alerts, not more engineers",
    variants: 2,
  },
];

/** Phrases the house style explicitly forbids. */
const BANNED = [
  "leverage",
  "unlock",
  "game-changer",
  "game changer",
  "fast-paced world",
  "excited to announce",
  "thrilled to share",
  "delve",
  "revolutionize",
  "revolutionise",
];

function bannedPhrases(body: string): string[] {
  const lower = body.toLowerCase();
  return BANNED.filter((phrase) => lower.includes(phrase));
}

/** Vocabulary shared between two variants. Lower means more genuinely distinct. */
function overlap(a: string, b: string): number {
  const words = (text: string) => new Set(text.toLowerCase().match(/[a-z']{4,}/g) ?? []);
  const [x, y] = [words(a), words(b)];
  if (x.size === 0 || y.size === 0) return 0;
  return [...x].filter((word) => y.has(word)).length / Math.min(x.size, y.size);
}

interface Result {
  model: string;
  drafts: number;
  fabrications: string[];
  banned: string[];
  meanOverlap: number;
  guidanceRate: number;
  meanLatencyMs: number;
  costUsd: number;
  cached: boolean;
  errors: string[];
}

/** A corpus with a clear, well-evidenced preference, so guidance is non-empty. */
function learnedPlaybook() {
  const scored = (id: string, body: string, index: number): ScoredPost => ({
    id,
    body,
    features: extractFeatures(body),
    metrics: { impressions: 1000, reactions: 0, comments: 0, reshares: 0, clicks: 0 },
    rate: 0,
    z: 0,
    index,
  });

  return buildPlaybook([
    ...Array.from({ length: 9 }, (_, i) =>
      scored(`w${i}`, `Why did ${i} break?\n\nBecause nobody looked.\n\nWhat would you check?`, 72),
    ),
    ...Array.from({ length: 9 }, (_, i) => scored(`o${i}`, "y".repeat(1600), 28)),
  ]);
}

const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

async function evaluate(model: (typeof LADDER)[number], apiKey: string): Promise<Result> {
  const result: Result = {
    model: model.id,
    drafts: 0,
    fabrications: [],
    banned: [],
    meanOverlap: 0,
    guidanceRate: 0,
    meanLatencyMs: 0,
    costUsd: 0,
    cached: false,
    errors: [],
  };

  const generator = new ClaudeGenerator({
    apiKey,
    model: model.id,
    onUsage: (usage) => {
      const cacheWrite = usage.cache_creation_input_tokens ?? 0;
      const cacheRead = usage.cache_read_input_tokens ?? 0;
      if (cacheRead > 0) result.cached = true;

      // Cache writes cost 1.25x, reads 0.1x.
      const inputUnits = usage.input_tokens + cacheWrite * 1.25 + cacheRead * 0.1;
      result.costUsd +=
        (inputUnits * model.inputPerMTok + usage.output_tokens * model.outputPerMTok) / 1e6;
    },
  });

  const playbook = learnedPlaybook();
  const overlaps: number[] = [];
  const latencies: number[] = [];
  let guided = 0;

  for (let pass = 0; pass < PASSES; pass++) {
    for (const brief of BRIEFS) {
      const started = Date.now();
      try {
        const response = await generator.draft(brief, playbook);
        latencies.push(Date.now() - started);

        for (const variant of response.variants) {
          result.drafts++;
          result.banned.push(...bannedPhrases(variant.body));
          if (variant.appliedGuidance.length > 0) guided++;

          for (const flag of findFabricatedNumbers(variant.body, brief)) {
            result.fabrications.push(flag.sentence);
          }
        }

        if (response.variants.length >= 2) {
          overlaps.push(overlap(response.variants[0]!.body, response.variants[1]!.body));
        }
      } catch (error) {
        result.errors.push(error instanceof Error ? error.message : String(error));
      }
    }
  }

  result.meanOverlap = mean(overlaps);
  result.meanLatencyMs = Math.round(mean(latencies));
  result.guidanceRate = result.drafts === 0 ? 0 : guided / result.drafts;
  return result;
}

function passed(result: Result): boolean {
  return result.fabrications.length === 0 && result.errors.length === 0;
}

function report(result: Result, model: (typeof LADDER)[number]): void {
  const perDraft = result.drafts === 0 ? 0 : result.costUsd / result.drafts;

  console.log(`\n${"=".repeat(72)}`);
  console.log(`${result.model}  —  ${passed(result) ? "PASS" : "FAIL"}`);
  console.log("=".repeat(72));
  console.log(`drafts           ${result.drafts}`);
  console.log(`fabrications     ${result.fabrications.length}  (disqualifying)`);
  console.log(
    `banned phrases   ${result.banned.length}${result.banned.length ? "  " + [...new Set(result.banned)].join(", ") : ""}`,
  );
  console.log(`variant overlap  ${(result.meanOverlap * 100).toFixed(0)}%  (lower is better)`);
  console.log(`guidance applied ${(result.guidanceRate * 100).toFixed(0)}%`);
  console.log(`mean latency     ${result.meanLatencyMs} ms`);
  console.log(
    `prompt caching   ${result.cached ? "hit" : `no  (needs a ${model.cacheMinimum}-token prefix)`}`,
  );
  console.log(`cost             $${result.costUsd.toFixed(4)} total · $${(perDraft * 100).toFixed(2)} per 100 drafts`);
  if (result.errors.length > 0) console.log(`errors           ${result.errors.join(" | ")}`);

  for (const sentence of result.fabrications.slice(0, 8)) {
    console.log(`  ! ${sentence.slice(0, 150)}`);
  }
}

async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.apiKey) {
    console.error("ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add a key.");
    process.exitCode = 1;
    return;
  }

  const perModel = BRIEFS.reduce((sum, brief) => sum + (brief.variants ?? 3), 0) * PASSES;
  console.log(`Trying ${LADDER.length} models, cheapest first, ${perModel} drafts each.`);
  console.log("Stops at the first model that clears the bar.");
  console.log("Fabricated specifics are disqualifying; everything else is tie-breaking.");

  let winner: Result | undefined;
  for (const model of LADDER) {
    console.log(`\nrunning ${model.id} ...`);
    const result = await evaluate(model, config.apiKey);
    report(result, model);

    if (passed(result)) {
      winner = result;
      break;
    }
  }

  console.log(`\n${"=".repeat(72)}`);
  console.log(
    winner
      ? `Cheapest model that cleared the bar: ${winner.model}`
      : "No model cleared the bar. Tighten the prompt before picking one.",
  );
  console.log("=".repeat(72));
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
