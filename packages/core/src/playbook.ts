/**
 * The feedback loop.
 *
 * Given posts that have been published and measured, work out which writing
 * choices actually moved the numbers, and express that as guidance the
 * generator can read.
 *
 * The method is deliberately the simplest thing that survives contact with
 * real data: for each feature, compare the mean score of posts that used it
 * against the mean score of posts that did not. That difference is the
 * feature's *lift*.
 *
 * The hard part is not computing lift, it is refusing to believe it. With
 * eleven published posts you will find a feature with a +20 point lift and it
 * will be noise. So every lift is shrunk toward zero in proportion to how
 * little evidence supports it, and the shrunk figure is what the prompt sees.
 * The loop is allowed to be slow to learn; it is not allowed to be confidently
 * wrong, because a confidently wrong playbook teaches the generator to write
 * worse and then congratulates it.
 */

import { FEATURES, isPresent, type FeatureKey, type FeatureVector } from "./features";
import type { ScoredPost } from "./scoring";

/** What one feature is worth, and how much of that we actually believe. */
export interface PlaybookEntry {
  feature: FeatureKey;
  /** Human-readable, e.g. "opens with a question". */
  label: string;
  /** Raw difference in mean index between posts with and without the feature. */
  lift: number;
  /** `lift` shrunk by `confidence`. This is the number that drives decisions. */
  adjustedLift: number;
  /** How much evidence there is, in [0, 1]. */
  confidence: number;
  withCount: number;
  withoutCount: number;
  /** Mean index of posts using the feature. */
  withMean: number;
  /** Mean index of posts not using the feature. */
  withoutMean: number;
  /**
   * How far posts using this feature sat from the corpus mean, shrunk by
   * `confidence`. Roughly half of `adjustedLift`, and the right quantity to
   * add to a baseline — see `predictIndex`.
   */
  adjustedDeviation: number;
}

export interface Playbook {
  /** Every feature, sorted by absolute adjusted lift, strongest first. */
  entries: PlaybookEntry[];
  /** Mean index across the whole corpus. 50 by construction, unless empty. */
  overallMean: number;
  /** Number of measured posts the playbook was derived from. */
  sampleSize: number;
  /** ISO 8601. */
  generatedAt: string;
  /**
   * True when there is not yet enough data to take the playbook seriously.
   * The generator still receives it, but framed as a weak prior.
   */
  provisional: boolean;
}

/**
 * Below this many measured posts, the playbook is labelled provisional. Five
 * is not a statistically meaningful threshold — nothing here is — it is the
 * point at which the numbers stop being pure superstition.
 */
export const MIN_CONFIDENT_SAMPLE = 5;

/**
 * Shrinkage constant, in units of effective sample size. At `n_eff == K` a
 * lift is halved; the larger K is, the more evidence a feature needs before
 * its lift is taken at face value.
 */
const SHRINKAGE_K = 4;

/** Adjusted lift below this is treated as "no signal" and left out of guidance. */
export const GUIDANCE_THRESHOLD = 2;

function mean(values: readonly number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Effective sample size for a difference between two groups. A 40-vs-1 split
 * carries about as much information as a 2-vs-2 one, and the harmonic-style
 * combination below is what encodes that: it is dominated by the smaller
 * group, so a feature you have only tried once stays near zero confidence no
 * matter how many posts sit on the other side.
 */
function effectiveSampleSize(withCount: number, withoutCount: number): number {
  if (withCount === 0 || withoutCount === 0) return 0;
  return (withCount * withoutCount) / (withCount + withoutCount);
}

function entryFor(
  feature: (typeof FEATURES)[number],
  posts: readonly ScoredPost[],
  overallMean: number,
): PlaybookEntry {
  const withFeature: number[] = [];
  const withoutFeature: number[] = [];

  for (const post of posts) {
    const value = post.features[feature.key as FeatureKey];
    (isPresent(value ?? 0) ? withFeature : withoutFeature).push(post.index);
  }

  const withMean = mean(withFeature);
  const withoutMean = mean(withoutFeature);
  const comparable = withFeature.length > 0 && withoutFeature.length > 0;
  const lift = comparable ? withMean - withoutMean : 0;

  const nEff = effectiveSampleSize(withFeature.length, withoutFeature.length);
  const confidence = nEff === 0 ? 0 : nEff / (nEff + SHRINKAGE_K);

  return {
    feature: feature.key as FeatureKey,
    label: feature.label,
    lift,
    adjustedLift: lift * confidence,
    confidence,
    withCount: withFeature.length,
    withoutCount: withoutFeature.length,
    withMean,
    withoutMean,
    adjustedDeviation: comparable ? (withMean - overallMean) * confidence : 0,
  };
}

/** Recompute the playbook from every measured post. Cheap; just re-run it. */
export function buildPlaybook(posts: readonly ScoredPost[], now: Date = new Date()): Playbook {
  const overallMean = posts.length === 0 ? 50 : mean(posts.map((post) => post.index));

  const entries = FEATURES.map((feature) => entryFor(feature, posts, overallMean)).sort(
    (a, b) => Math.abs(b.adjustedLift) - Math.abs(a.adjustedLift),
  );

  return {
    entries,
    overallMean,
    sampleSize: posts.length,
    generatedAt: now.toISOString(),
    provisional: posts.length < MIN_CONFIDENT_SAMPLE,
  };
}

/** An empty playbook, for the cold-start case where nothing is measured yet. */
export function emptyPlaybook(now: Date = new Date()): Playbook {
  return buildPlaybook([], now);
}

export interface Guidance {
  /** Features worth doing more of, strongest first. */
  doMore: PlaybookEntry[];
  /** Features worth doing less of, strongest first. */
  doLess: PlaybookEntry[];
}

export interface GuidanceOptions {
  /** Maximum entries on each side. Keeps the prompt short and the advice sharp. */
  limit?: number;
  /** Minimum absolute adjusted lift to qualify. */
  threshold?: number;
}

export function guidanceFrom(playbook: Playbook, options: GuidanceOptions = {}): Guidance {
  const limit = options.limit ?? 4;
  const threshold = options.threshold ?? GUIDANCE_THRESHOLD;

  const significant = playbook.entries.filter(
    (entry) => Math.abs(entry.adjustedLift) >= threshold,
  );

  return {
    doMore: significant.filter((entry) => entry.adjustedLift > 0).slice(0, limit),
    doLess: significant.filter((entry) => entry.adjustedLift < 0).slice(0, limit),
  };
}

function describe(entry: PlaybookEntry): string {
  const direction = entry.adjustedLift > 0 ? "+" : "";
  const points = entry.adjustedLift.toFixed(1);
  return `${entry.label} — ${direction}${points} points vs. posts without it (${entry.withCount} of ${entry.withCount + entry.withoutCount} posts)`;
}

/**
 * Render the playbook as the block of text injected into the generation
 * prompt. Returns an empty string when there is nothing worth saying, so the
 * caller can omit the section entirely rather than telling the model "no data
 * available", which invites it to speculate about why.
 */
export function renderPlaybook(playbook: Playbook, options: GuidanceOptions = {}): string {
  const { doMore, doLess } = guidanceFrom(playbook, options);
  if (doMore.length === 0 && doLess.length === 0) return "";

  const lines: string[] = [
    `Measured against ${playbook.sampleSize} published post${playbook.sampleSize === 1 ? "" : "s"}, on a 0-100 index where 50 is this author's own average.`,
  ];

  if (playbook.provisional) {
    lines.push(
      `This is a small sample. Treat the following as a weak preference, not a rule, and do not distort the post to satisfy it.`,
    );
  }

  if (doMore.length > 0) {
    lines.push("", "Worked for this author:");
    for (const entry of doMore) lines.push(`- ${describe(entry)}`);
  }

  if (doLess.length > 0) {
    lines.push("", "Underperformed for this author:");
    for (const entry of doLess) lines.push(`- ${describe(entry)}`);
  }

  return lines.join("\n");
}

/**
 * Predict how a draft will do, using only the playbook — no model call. This
 * is the cheap sanity check that runs as you type; the model-based critique is
 * the expensive second opinion.
 *
 * Two things make this harder than adding lifts up.
 *
 * **Lift is the wrong quantity to add.** A lift is a with-minus-without
 * difference, so it spans both sides of the corpus mean and is about twice the
 * distance from the mean to the "with" group. Adding lifts to a baseline
 * double-counts every feature. `adjustedDeviation` — how far the "with" group
 * sat from the corpus mean — is the quantity that composes.
 *
 * **The features are not independent.** Real posts that open with a question
 * also tend to be short, airy and first-person, so a summed prediction stacks
 * five correlated pieces of the same underlying signal and pins every decent
 * draft to 100. Dividing by the square root of the number of contributing
 * features is the standard damping for a sum of correlated terms: agreement
 * still raises the prediction, but sub-linearly, so drafts stay rankable
 * instead of all saturating at the ceiling.
 *
 * The result is a ranking signal, not a calibrated forecast. It is good for
 * "is this draft better than that one"; it is not a promise about impressions.
 */
export function predictIndex(features: FeatureVector, playbook: Playbook): number {
  const threshold = GUIDANCE_THRESHOLD;

  const contributions = playbook.entries
    // Only features the playbook has an actual opinion about. Without this,
    // sub-threshold noise from all fifteen features is summed as if it meant
    // something.
    .filter((entry) => Math.abs(entry.adjustedLift) >= threshold)
    .filter((entry) => isPresent(features[entry.feature] ?? 0))
    .map((entry) => entry.adjustedDeviation);

  if (contributions.length === 0) return Math.round(playbook.overallMean);

  const total = contributions.reduce((sum, value) => sum + value, 0);
  const damped = total / Math.sqrt(contributions.length);

  return Math.round(Math.min(100, Math.max(0, playbook.overallMean + damped)));
}
