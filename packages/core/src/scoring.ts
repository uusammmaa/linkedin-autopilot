/**
 * Turns raw LinkedIn counters into a single comparable number.
 *
 * Two problems have to be solved before performance can be compared across
 * posts. First, not all engagement is equal — a reshare costs the reader far
 * more than a reaction, so it should not count the same. Second, raw
 * engagement rate is useless in isolation: 2.1% means nothing until you know
 * what *your* posts normally do. So every post is scored against your own
 * corpus, not against an industry benchmark someone made up.
 */

import type { MeasuredPost, PostMetrics } from "./types";
import { extractFeatures, type FeatureVector } from "./features";

/**
 * How much each interaction counts toward the weighted engagement total,
 * roughly in proportion to the effort it costs a reader. A reshare puts the
 * reader's own name on your post; a click costs one tap and often a regret.
 */
export interface EngagementWeights {
  reactions: number;
  comments: number;
  reshares: number;
  clicks: number;
}

export const DEFAULT_WEIGHTS: EngagementWeights = {
  reactions: 1,
  comments: 4,
  reshares: 6,
  clicks: 0.5,
};

/** Sum of interactions, weighted by how much effort each one takes. */
export function weightedEngagements(
  metrics: PostMetrics,
  weights: EngagementWeights = DEFAULT_WEIGHTS,
): number {
  return (
    metrics.reactions * weights.reactions +
    metrics.comments * weights.comments +
    metrics.reshares * weights.reshares +
    metrics.clicks * weights.clicks
  );
}

/**
 * Weighted engagements per impression. Returns 0 rather than dividing by zero
 * for a post that has been published but has not been served to anyone yet.
 */
export function engagementRate(
  metrics: PostMetrics,
  weights: EngagementWeights = DEFAULT_WEIGHTS,
): number {
  if (metrics.impressions <= 0) return 0;
  return weightedEngagements(metrics, weights) / metrics.impressions;
}

/**
 * Engagement rates are strongly right-skewed — most posts cluster low and the
 * occasional one goes wide by an order of magnitude. Taking a mean and a
 * standard deviation straight off that distribution lets a single viral post
 * dominate the corpus and drag every other post's z-score negative. The log
 * transform pulls the tail in so the statistics describe the typical post
 * instead of the outlier.
 */
export function transformRate(rate: number): number {
  return Math.log1p(Math.max(0, rate) * 100);
}

/** Summary statistics of your own published corpus, in transformed space. */
export interface ScoreDistribution {
  mean: number;
  /** Sample standard deviation. Zero when there is nothing to compare. */
  stdDev: number;
  count: number;
}

export function buildDistribution(rates: readonly number[]): ScoreDistribution {
  const values = rates.map(transformRate);
  const count = values.length;
  if (count === 0) return { mean: 0, stdDev: 0, count: 0 };

  const mean = values.reduce((sum, value) => sum + value, 0) / count;
  if (count < 2) return { mean, stdDev: 0, count };

  // Sample (n-1) variance: the corpus is a sample of the posts you could
  // write, not the whole population of them.
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (count - 1);
  return { mean, stdDev: Math.sqrt(variance), count };
}

/**
 * Standard deviations above or below your own average. Zero when the corpus
 * is too small or too uniform to have an opinion — which is the honest answer,
 * not a hedge.
 */
export function zScore(rate: number, distribution: ScoreDistribution): number {
  if (distribution.count < 2 || distribution.stdDev === 0) return 0;
  return (transformRate(rate) - distribution.mean) / distribution.stdDev;
}

/**
 * A 0–100 index where **50 is your own average** and each 15 points is one
 * standard deviation, borrowed from the way IQ scales are presented. Clamped,
 * so a runaway post reads as 100 rather than 137.
 */
export function toIndex(z: number): number {
  return Math.round(Math.min(100, Math.max(0, 50 + 15 * z)));
}

/** A published post with its performance resolved into comparable numbers. */
export interface ScoredPost {
  id: string;
  body: string;
  features: FeatureVector;
  metrics: PostMetrics;
  /** Weighted engagements per impression, untransformed. */
  rate: number;
  /** Standard deviations from your own mean. */
  z: number;
  /** 0–100, where 50 is your average. */
  index: number;
}

/**
 * Impressions below this and the post is treated as not yet measured.
 *
 * A post published an hour ago has real, recorded metrics of zero — and
 * `engagementRate` returns 0 for it, which sits at the very bottom of the
 * transformed scale, indistinguishable from a post that was seen a thousand
 * times and ignored. Left in the corpus it does two kinds of damage: it drags
 * the mean and standard deviation everyone else is measured against, and the
 * playbook then attributes that fake failure to whatever the fresh post
 * happened to do. A post that has not been served yet has not failed; it has
 * not been asked.
 */
export const MIN_IMPRESSIONS_TO_SCORE = 1;

/** Whether a post has been seen by enough people to have told us anything. */
export function isMeasurable(post: MeasuredPost): boolean {
  return post.metrics.impressions >= MIN_IMPRESSIONS_TO_SCORE;
}

/**
 * Score a whole corpus at once. The distribution is derived from the same
 * posts being scored, so this is a self-relative ranking — adding a post
 * changes everyone's score slightly, which is intended.
 *
 * Posts with no impressions yet are dropped rather than scored, so the result
 * may be shorter than the input.
 */
export function scoreCorpus(
  posts: readonly MeasuredPost[],
  weights: EngagementWeights = DEFAULT_WEIGHTS,
): ScoredPost[] {
  const measurable = posts.filter(isMeasurable);
  const rates = measurable.map((post) => engagementRate(post.metrics, weights));
  const distribution = buildDistribution(rates);

  return measurable.map((post, i) => {
    const rate = rates[i] ?? 0;
    const z = zScore(rate, distribution);
    return {
      id: post.id,
      body: post.body,
      features: extractFeatures(post.body),
      metrics: post.metrics,
      rate,
      z,
      index: toIndex(z),
    };
  });
}
