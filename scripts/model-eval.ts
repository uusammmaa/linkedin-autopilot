/**
 * Picks the cheapest model that is actually good enough for this job.
 *
 * Run with: npx tsx scripts/model-eval.ts
 *
 * The models are tried from cheapest upward and each is scored on the things
 * that matter for publishing under your own name. The dominant one is
 * fabrication: this app writes posts that go out as first-person claims about
 * the author's own work, so a model that invents "$12k a year" or "three bugs"
 * is not a slightly worse model, it is one that makes the product a liability.
 * Everything else — banned corporate phrasing, variant distinctness, whether
 * the learned playbook was actually applied — is quality; fabrication is
 * disqualifying.
 *
 * The fabrication check is a heuristic, not a proof: it pulls every numeric
 * claim out of the generated post and flags any that does not trace back to
 * the brief. It over-reports (a year, a list count and a percentage of
 * something self-evident are all harmless) so the output prints the offending
 * sentences for a human to confirm rather than just a count.
 */

import { ClaudeGenerator } from "../server/src/generator";
import { loadConfig } from "../server/src/config";
import { buildPlaybook, extractFeatures, type Brief, type ScoredPost } from "../packages/core/src";

/** Cheapest first. The run stops at the first model that clears the bar. */
const LADDER = [
  { id: "claude-haiku-4-5", inputPerMTok: 1, outputPerMTok: 5 },
  { id: "claude-sonnet-5", inputPerMTok: 2, outputPerMTok: 10 },
  { id: "claude-opus-5", inputPerMTok: 5, outputPerMTok: 25 },
];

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
  "in today's",
  "revolutionize",
  "revolutionise",
];

const NUMBER = /\b\d[\d,.]*%?\b/g;
/** Numbers that carry no factual claim on their own. */
const HARMLESS = /^(?:[1-9]|10|1[0-9]{3}|20[0-9]{2})$/;

function sentencesWith(text: string, needle: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.toLowerCase().includes(needle.toLowerCase()));
}

/** Numeric claims in the post that cannot be traced back to the brief. */
function fabricatedNumbers(body: string, brief: Brief): string[] {
  const source = `${brief.topic} ${brief.audience} ${brief.angle} ${brief.notes ?? ""}`;
  const found = body.match(NUMBER) ?? [];

  return [...new Set(found)]
    .filter((n) => !HARMLESS.test(n.replace(/[,.%]/g, "")))
    .filter((n) => !source.includes(n))
    .flatMap((n) => sentencesWith(body, n).slice(0, 1));
}

function bannedPhrases(body: string): string[] {
  const lower = body.toLowerCase();
  return BANNED.filter((phrase) => lower.includes(phrase));
}

/** Rough structural distinctness: how much of the shorter post's vocabulary is shared. */
function overlap(a: string, b: string): number {
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z']{4,}/g) ?? []);
  const [x, y] = [words(a), words(b)];
  if (x.size === 0 || y.size === 0) return 0;
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / Math.min(x.size, y.size);
}

interface Result {
  model: string;
  drafts: number;
  fabrications: string[];
  banned: string[];
  /** Mean vocabulary overlap between variants of the same brief. Lower is better. */
  meanOverlap: number;
  /** Fraction of variants that named at least one piece of playbook guidance. */
  guidanceRate: number;
  meanLatencyMs: number;
  estCostUsd: number;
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

async function evaluate(model: string, apiKey: string): Promise<Result> {
  const generator = new ClaudeGenerator({ apiKey, model });
  const playbook = learnedPlaybook();

  const result: Result = {
    model,
    drafts: 0,
    fabrications: [],
    banned: [],
    meanOverlap: 0,
    guidanceRate: 0,
    meanLatencyMs: 0,
    estCostUsd: 0,
    errors: [],
  };

  const overlaps: number[] = [];
  const latencies: number[] = [];
  let guided = 0;

  for (const brief of BRIEFS) {
    const started = Date.now();
    try {
      const response = await generator.draft(brief, playbook);
      latencies.push(Date.now() - started);

      for (const variant of response.variants) {
        result.drafts++;
        result.fabrications.push(...fabricatedNumbers(variant.body, brief));
        result.banned.push(...bannedPhrases(variant.body));
        if (variant.appliedGuidance.length > 0) guided++;
      }

      if (response.variants.length >= 2) {
        overlaps.push(overlap(response.variants[0]!.body, response.variants[1]!.body));
      }
    } catch (error) {
      result.errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  const mean = (xs: number[]) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);
  result.meanOverlap = mean(overlaps);
  result.meanLatencyMs = Math.round(mean(latencies));
  result.guidanceRate = result.drafts === 0 ? 0 : guided / result.drafts;

  return result;
}

function report(result: Result): void {
  const verdict = result.fabrications.length === 0 && result.errors.length === 0 ? "PASS" : "FAIL";

  console.log(`\n${"=".repeat(72)}`);
  console.log(`${result.model}  —  ${verdict}`);
  console.log("=".repeat(72));
  console.log(`drafts           ${result.drafts}`);
  console.log(`fabrications     ${result.fabrications.length}  (disqualifying)`);
  console.log(`banned phrases   ${result.banned.length}${result.banned.length ? "  " + result.banned.join(", ") : ""}`);
  console.log(`variant overlap  ${(result.meanOverlap * 100).toFixed(0)}%  (lower is better)`);
  console.log(`guidance applied ${(result.guidanceRate * 100).toFixed(0)}%`);
  console.log(`mean latency     ${result.meanLatencyMs} ms`);
  if (result.errors.length > 0) console.log(`errors           ${result.errors.join(" | ")}`);

  for (const sentence of result.fabrications.slice(0, 6)) {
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

  console.log(`Evaluating ${LADDER.length} models on ${BRIEFS.length} briefs, cheapest first.`);
  console.log("Fabricated specifics are disqualifying; everything else is tie-breaking.\n");

  const results: Result[] = [];
  for (const model of LADDER) {
    process.stdout.write(`running ${model.id} ...\n`);
    const result = await evaluate(model.id, config.apiKey);
    results.push(result);
    report(result);
  }

  const winner = results.find((r) => r.fabrications.length === 0 && r.errors.length === 0);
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
