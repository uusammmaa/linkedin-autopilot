import { describe, expect, it } from "vitest";
import {
  buildDistribution,
  DEFAULT_WEIGHTS,
  engagementRate,
  scoreCorpus,
  toIndex,
  transformRate,
  weightedEngagements,
  zScore,
} from "./scoring";
import type { MeasuredPost, PostMetrics } from "./types";

const metrics = (over: Partial<PostMetrics> = {}): PostMetrics => ({
  impressions: 1000,
  reactions: 0,
  comments: 0,
  reshares: 0,
  clicks: 0,
  ...over,
});

const post = (id: string, body: string, m: PostMetrics): MeasuredPost => ({
  id,
  body,
  topic: "t",
  audience: "a",
  angle: "g",
  status: "published",
  scheduledFor: null,
  publishedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  metrics: m,
});

describe("weightedEngagements", () => {
  it("weights interactions by the effort they cost a reader", () => {
    expect(weightedEngagements(metrics({ reactions: 10 }))).toBe(10);
    expect(weightedEngagements(metrics({ comments: 10 }))).toBe(40);
    expect(weightedEngagements(metrics({ reshares: 10 }))).toBe(60);
    expect(weightedEngagements(metrics({ clicks: 10 }))).toBe(5);
  });

  it("ranks a reshare above a comment above a reaction", () => {
    expect(DEFAULT_WEIGHTS.reshares).toBeGreaterThan(DEFAULT_WEIGHTS.comments);
    expect(DEFAULT_WEIGHTS.comments).toBeGreaterThan(DEFAULT_WEIGHTS.reactions);
  });

  it("accepts custom weights", () => {
    const flat = { reactions: 1, comments: 1, reshares: 1, clicks: 1 };
    expect(weightedEngagements(metrics({ reactions: 2, comments: 3 }), flat)).toBe(5);
  });
});

describe("engagementRate", () => {
  it("divides weighted engagement by impressions", () => {
    expect(engagementRate(metrics({ impressions: 1000, reactions: 20 }))).toBeCloseTo(0.02, 10);
  });

  it("returns 0 rather than NaN or Infinity when nothing was served", () => {
    // A post can be marked published before LinkedIn reports any impressions.
    expect(engagementRate(metrics({ impressions: 0, reactions: 5 }))).toBe(0);
    expect(engagementRate(metrics({ impressions: 0 }))).toBe(0);
  });
});

describe("transformRate", () => {
  it("is monotonic, so ordering is never changed by the transform", () => {
    const rates = [0, 0.001, 0.01, 0.05, 0.2, 1];
    const transformed = rates.map(transformRate);
    for (let i = 1; i < transformed.length; i++) {
      expect(transformed[i]!).toBeGreaterThan(transformed[i - 1]!);
    }
  });

  it("compresses the top of the range more than the bottom", () => {
    // This is the whole point: one viral post must not swamp the corpus.
    const lowStep = transformRate(0.02) - transformRate(0.01);
    const highStep = transformRate(0.42) - transformRate(0.41);
    expect(lowStep).toBeGreaterThan(highStep);
  });

  it("maps a zero rate to zero and never returns NaN for negatives", () => {
    expect(transformRate(0)).toBe(0);
    expect(transformRate(-1)).toBe(0);
  });
});

describe("buildDistribution", () => {
  it("reports no spread for an empty or single-post corpus", () => {
    expect(buildDistribution([])).toEqual({ mean: 0, stdDev: 0, count: 0 });
    const one = buildDistribution([0.03]);
    expect(one.count).toBe(1);
    expect(one.stdDev).toBe(0);
  });

  it("uses the sample standard deviation, not the population one", () => {
    // Two points at ±d from the mean: sample sd is d*sqrt(2), population is d.
    const values = [0.01, 0.05];
    const t = values.map(transformRate);
    const mean = (t[0]! + t[1]!) / 2;
    const expected = Math.sqrt(((t[0]! - mean) ** 2 + (t[1]! - mean) ** 2) / 1);
    expect(buildDistribution(values).stdDev).toBeCloseTo(expected, 10);
  });
});

describe("zScore", () => {
  const distribution = buildDistribution([0.01, 0.02, 0.03, 0.04, 0.05]);

  it("is positive above the mean and negative below it", () => {
    expect(zScore(0.05, distribution)).toBeGreaterThan(0);
    expect(zScore(0.01, distribution)).toBeLessThan(0);
  });

  it("abstains rather than guessing when the corpus cannot support a comparison", () => {
    expect(zScore(0.05, { mean: 0, stdDev: 0, count: 0 })).toBe(0);
    expect(zScore(0.05, { mean: 1, stdDev: 0, count: 1 })).toBe(0);
    // Every post identical: no spread, so no post is above average.
    expect(zScore(0.03, buildDistribution([0.03, 0.03, 0.03]))).toBe(0);
  });
});

describe("toIndex", () => {
  it("puts your own average at 50 and one sigma at 15 points", () => {
    expect(toIndex(0)).toBe(50);
    expect(toIndex(1)).toBe(65);
    expect(toIndex(-1)).toBe(35);
  });

  it("clamps instead of running off the scale", () => {
    expect(toIndex(20)).toBe(100);
    expect(toIndex(-20)).toBe(0);
  });
});

describe("scoreCorpus", () => {
  it("scores relative to the corpus itself, with the best post above 50", () => {
    const posts = [
      post("a", "Worst.", metrics({ reactions: 5 })),
      post("b", "Middle.", metrics({ reactions: 20 })),
      post("c", "Best.", metrics({ reactions: 100, comments: 20 })),
    ];
    const scored = scoreCorpus(posts);

    expect(scored.map((s) => s.id)).toEqual(["a", "b", "c"]);
    expect(scored[2]!.index).toBeGreaterThan(scored[1]!.index);
    expect(scored[1]!.index).toBeGreaterThan(scored[0]!.index);
    expect(scored[2]!.z).toBeGreaterThan(0);
    expect(scored[0]!.z).toBeLessThan(0);
  });

  it("attaches the feature vector, so scoring and learning cannot disagree", () => {
    const scored = scoreCorpus([post("a", "Why now?", metrics({ reactions: 5 }))]);
    expect(scored[0]!.features.hook_question).toBe(1);
  });

  it("gives a single post an index of exactly 50", () => {
    // With nothing to compare against, "average" is the only honest answer.
    const scored = scoreCorpus([post("a", "Only post.", metrics({ reactions: 50 }))]);
    expect(scored[0]!.index).toBe(50);
  });

  it("returns an empty array for an empty corpus", () => {
    expect(scoreCorpus([])).toEqual([]);
  });

  it("is unaffected by the order posts are passed in", () => {
    const a = post("a", "One.", metrics({ reactions: 5 }));
    const b = post("b", "Two.", metrics({ reactions: 50 }));
    const forward = scoreCorpus([a, b]);
    const backward = scoreCorpus([b, a]);
    expect(forward[0]!.index).toBe(backward[1]!.index);
    expect(forward[1]!.index).toBe(backward[0]!.index);
  });
});

describe("posts with no impressions yet", () => {
  // A post published an hour ago has recorded metrics of zero, which sits at
  // the very bottom of the transformed scale and is indistinguishable from a
  // post that was seen a thousand times and ignored. It has not failed; it
  // has not been asked.
  it("is excluded from the corpus rather than scored as a failure", () => {
    const scored = scoreCorpus([
      post("fresh", "Just published.", metrics({ impressions: 0 })),
      post("a", "Measured.", metrics({ impressions: 1000, reactions: 10 })),
      post("b", "Measured.", metrics({ impressions: 1000, reactions: 20 })),
    ]);

    expect(scored.map((s) => s.id)).toEqual(["a", "b"]);
  });

  it("does not drag the distribution the other posts are measured against", () => {
    const real = [
      post("a", "Measured.", metrics({ impressions: 1000, reactions: 10 })),
      post("b", "Measured.", metrics({ impressions: 1000, reactions: 20 })),
    ];
    const withFresh = [post("fresh", "Just published.", metrics({ impressions: 0 })), ...real];

    expect(scoreCorpus(withFresh).map((s) => s.index)).toEqual(
      scoreCorpus(real).map((s) => s.index),
    );
  });

  it("keeps a genuine zero-engagement post, which is a real data point", () => {
    // Seen by 900 people and ignored is exactly the kind of result the
    // playbook needs to learn from.
    const scored = scoreCorpus([
      post("flop", "Nobody cared.", metrics({ impressions: 900 })),
      post("hit", "They cared.", metrics({ impressions: 900, reactions: 90 })),
    ]);

    expect(scored).toHaveLength(2);
    expect(scored[0]!.index).toBeLessThan(scored[1]!.index);
  });
});
