import { describe, expect, it } from "vitest";
import {
  buildPlaybook,
  emptyPlaybook,
  guidanceFrom,
  MIN_CONFIDENT_SAMPLE,
  predictIndex,
  renderPlaybook,
  type Playbook,
} from "./playbook";
import { extractFeatures, type FeatureKey } from "./features";
import type { ScoredPost } from "./scoring";

/**
 * Builds a scored post directly rather than going through `scoreCorpus`, so a
 * test can state "this post used a question hook and landed at 80" without
 * having to reverse-engineer impression counts that produce an index of 80.
 */
function scored(id: string, body: string, index: number): ScoredPost {
  return {
    id,
    body,
    features: extractFeatures(body),
    metrics: { impressions: 1000, reactions: 0, comments: 0, reshares: 0, clicks: 0 },
    rate: 0,
    z: 0,
    index,
  };
}

const withQuestion = (id: string, index: number) => scored(id, `Why does ${id} happen?`, index);
const withoutQuestion = (id: string, index: number) => scored(id, `This is how ${id} happens.`, index);

function entry(playbook: Playbook, feature: FeatureKey) {
  const found = playbook.entries.find((e) => e.feature === feature);
  if (!found) throw new Error(`missing entry: ${feature}`);
  return found;
}

describe("buildPlaybook", () => {
  it("covers every feature, even ones never used", () => {
    const playbook = buildPlaybook([scored("a", "Flat statement.", 50)]);
    expect(playbook.entries.length).toBeGreaterThan(0);
    expect(new Set(playbook.entries.map((e) => e.feature)).size).toBe(playbook.entries.length);
  });

  it("computes lift as the difference in mean index", () => {
    const posts = [
      withQuestion("a", 70),
      withQuestion("b", 80),
      withoutQuestion("c", 40),
      withoutQuestion("d", 50),
    ];
    const hook = entry(buildPlaybook(posts), "hook_question");

    expect(hook.withMean).toBe(75);
    expect(hook.withoutMean).toBe(45);
    expect(hook.lift).toBe(30);
    expect(hook.withCount).toBe(2);
    expect(hook.withoutCount).toBe(2);
  });

  it("reports zero lift and zero confidence when a feature was never varied", () => {
    // Every post asks a question, so there is no counterfactual to learn from.
    const playbook = buildPlaybook([withQuestion("a", 90), withQuestion("b", 10)]);
    const hook = entry(playbook, "hook_question");

    expect(hook.withoutCount).toBe(0);
    expect(hook.lift).toBe(0);
    expect(hook.confidence).toBe(0);
    expect(hook.adjustedLift).toBe(0);
  });

  it("sorts by absolute adjusted lift, so the loudest signal is first", () => {
    const playbook = buildPlaybook([
      withQuestion("a", 90),
      withQuestion("b", 85),
      withoutQuestion("c", 20),
      withoutQuestion("d", 15),
    ]);
    const magnitudes = playbook.entries.map((e) => Math.abs(e.adjustedLift));
    expect(magnitudes).toEqual([...magnitudes].sort((x, y) => y - x));
  });

  it("marks small samples provisional", () => {
    expect(buildPlaybook([]).provisional).toBe(true);
    const enough = Array.from({ length: MIN_CONFIDENT_SAMPLE }, (_, i) =>
      withQuestion(`p${i}`, 50),
    );
    expect(buildPlaybook(enough).provisional).toBe(false);
  });

  it("stamps the generation time from the injected clock", () => {
    const now = new Date("2026-03-04T05:06:07.000Z");
    expect(buildPlaybook([], now).generatedAt).toBe("2026-03-04T05:06:07.000Z");
  });
});

describe("shrinkage", () => {
  // The single most important property here. A big lift measured on almost no
  // data must not reach the prompt at full strength, or the loop teaches the
  // generator to chase noise.
  it("shrinks a large lift measured on one post per side almost to nothing", () => {
    const playbook = buildPlaybook([withQuestion("a", 100), withoutQuestion("b", 0)]);
    const hook = entry(playbook, "hook_question");

    expect(hook.lift).toBe(100);
    expect(hook.confidence).toBeLessThan(0.2);
    expect(Math.abs(hook.adjustedLift)).toBeLessThan(20);
  });

  it("lets the same lift through more strongly as evidence accumulates", () => {
    const build = (perSide: number) =>
      buildPlaybook([
        ...Array.from({ length: perSide }, (_, i) => withQuestion(`w${i}`, 70)),
        ...Array.from({ length: perSide }, (_, i) => withoutQuestion(`o${i}`, 30)),
      ]);

    const small = entry(build(1), "hook_question");
    const medium = entry(build(5), "hook_question");
    const large = entry(build(40), "hook_question");

    // Raw lift is identical at every sample size...
    expect(small.lift).toBe(40);
    expect(large.lift).toBe(40);
    // ...but belief in it is not.
    expect(small.adjustedLift).toBeLessThan(medium.adjustedLift);
    expect(medium.adjustedLift).toBeLessThan(large.adjustedLift);

    // Even at 80 posts a deliberate discount remains — confidence approaches
    // 1 asymptotically and never reaches it. 40-vs-40 gives an effective
    // sample of 20, so ~83% of the raw lift survives.
    expect(large.confidence).toBeGreaterThan(0.8);
    expect(large.confidence).toBeLessThan(1);
    expect(large.adjustedLift).toBeGreaterThan(32);
  });

  it("is governed by the smaller side of the split, not the total", () => {
    // 40 posts is a lot of data, but only one of them tried the alternative.
    const lopsided = buildPlaybook([
      ...Array.from({ length: 40 }, (_, i) => withQuestion(`w${i}`, 70)),
      withoutQuestion("o0", 30),
    ]);
    const balanced = buildPlaybook([
      ...Array.from({ length: 5 }, (_, i) => withQuestion(`w${i}`, 70)),
      ...Array.from({ length: 5 }, (_, i) => withoutQuestion(`o${i}`, 30)),
    ]);

    expect(entry(lopsided, "hook_question").confidence).toBeLessThan(
      entry(balanced, "hook_question").confidence,
    );
  });

  it("keeps confidence in [0, 1] and never flips the sign of a lift", () => {
    const playbook = buildPlaybook([
      withQuestion("a", 10),
      withQuestion("b", 20),
      withoutQuestion("c", 80),
      withoutQuestion("d", 90),
    ]);
    for (const e of playbook.entries) {
      expect(e.confidence).toBeGreaterThanOrEqual(0);
      expect(e.confidence).toBeLessThanOrEqual(1);
      if (e.lift !== 0) expect(Math.sign(e.adjustedLift)).toBe(Math.sign(e.lift));
      expect(Math.abs(e.adjustedLift)).toBeLessThanOrEqual(Math.abs(e.lift));
    }
  });
});

describe("guidanceFrom", () => {
  const strong = buildPlaybook([
    ...Array.from({ length: 10 }, (_, i) => withQuestion(`w${i}`, 75)),
    ...Array.from({ length: 10 }, (_, i) => withoutQuestion(`o${i}`, 25)),
  ]);

  it("splits positive and negative signals", () => {
    const { doMore, doLess } = guidanceFrom(strong);
    expect(doMore.map((e) => e.feature)).toContain("hook_question");
    expect(doMore.every((e) => e.adjustedLift > 0)).toBe(true);
    expect(doLess.every((e) => e.adjustedLift < 0)).toBe(true);
  });

  it("suppresses signals below the threshold", () => {
    const noise = buildPlaybook([withQuestion("a", 51), withoutQuestion("b", 50)]);
    const { doMore, doLess } = guidanceFrom(noise);
    expect(doMore).toHaveLength(0);
    expect(doLess).toHaveLength(0);
  });

  it("caps each side so the prompt stays short", () => {
    const { doMore } = guidanceFrom(strong, { limit: 2 });
    expect(doMore.length).toBeLessThanOrEqual(2);
  });
});

describe("renderPlaybook", () => {
  it("returns an empty string when there is nothing worth saying", () => {
    // Better to omit the section than to tell the model "no data available",
    // which invites it to speculate about why.
    expect(renderPlaybook(emptyPlaybook())).toBe("");
    expect(renderPlaybook(buildPlaybook([withQuestion("a", 50)]))).toBe("");
  });

  it("states the sample size and the meaning of the scale", () => {
    const playbook = buildPlaybook([
      ...Array.from({ length: 10 }, (_, i) => withQuestion(`w${i}`, 75)),
      ...Array.from({ length: 10 }, (_, i) => withoutQuestion(`o${i}`, 25)),
    ]);
    const text = renderPlaybook(playbook);

    expect(text).toContain("20 published posts");
    expect(text).toContain("50 is this author's own average");
    expect(text).toContain("opens with a question");
    expect(text).toContain("Worked for this author:");
  });

  it("warns the reader off a provisional playbook", () => {
    const playbook = buildPlaybook([
      withQuestion("a", 100),
      withQuestion("b", 95),
      withoutQuestion("c", 0),
    ]);
    expect(playbook.provisional).toBe(true);
    expect(renderPlaybook(playbook)).toContain("small sample");
  });

  it("uses the singular for a one-post corpus", () => {
    const playbook = buildPlaybook([withQuestion("a", 90)]);
    // Force a renderable entry by lowering the threshold to zero.
    const text = renderPlaybook(playbook, { threshold: 0 });
    if (text !== "") expect(text).toContain("1 published post,");
  });
});

describe("predictIndex", () => {
  const playbook = buildPlaybook([
    ...Array.from({ length: 20 }, (_, i) => withQuestion(`w${i}`, 75)),
    ...Array.from({ length: 20 }, (_, i) => withoutQuestion(`o${i}`, 25)),
  ]);

  it("predicts a question-hook draft above a flat one", () => {
    const good = predictIndex(extractFeatures("Why did this fail?"), playbook);
    const flat = predictIndex(extractFeatures("This is how it failed."), playbook);
    expect(good).toBeGreaterThan(flat);
  });

  it("predicts exactly average against an empty playbook", () => {
    expect(predictIndex(extractFeatures("Anything at all."), emptyPlaybook())).toBe(50);
  });

  it("stays on the 0-100 scale even when many signals stack", () => {
    const stacked = predictIndex(extractFeatures("Why? 1 2 3 I we our\n- a\n- b\n- c"), playbook);
    expect(stacked).toBeGreaterThanOrEqual(0);
    expect(stacked).toBeLessThanOrEqual(100);
  });
});

describe("predictIndex does not saturate", () => {
  // A corpus where six correlated features all co-occur in the winners:
  // question hook, short, list, airy, CTA, first person. Summing raw lifts
  // over these pinned every decent draft to exactly 100, which made the
  // predictor useless for its actual job of ranking two drafts.
  const strongBody = "Why did I stop?\n\nI cut three things:\n\n- one\n- two\n- three\n\nWhat would you cut?";
  const weakBody = "y".repeat(1600);

  const correlated = buildPlaybook([
    ...Array.from({ length: 10 }, (_, i) => scored(`w${i}`, strongBody, 70)),
    ...Array.from({ length: 10 }, (_, i) => scored(`o${i}`, weakBody, 30)),
  ]);

  it("leaves headroom above a strong draft instead of pinning it to 100", () => {
    const prediction = predictIndex(extractFeatures(strongBody), correlated);
    expect(prediction).toBeGreaterThan(correlated.overallMean);
    expect(prediction).toBeLessThan(100);
  });

  it("leaves headroom below a weak draft instead of pinning it to 0", () => {
    const prediction = predictIndex(extractFeatures(weakBody), correlated);
    expect(prediction).toBeLessThanOrEqual(correlated.overallMean);
    expect(prediction).toBeGreaterThan(0);
  });

  it("can still rank two good drafts against each other", () => {
    // The whole point of the predictor. Both are decent; one carries more of
    // what worked.
    const better = predictIndex(extractFeatures(strongBody), correlated);
    const fewer = predictIndex(extractFeatures("Why did I stop?\n\nI just did."), correlated);
    expect(better).not.toBe(fewer);
  });

  it("grows sub-linearly as more good signals pile up", () => {
    const one = predictIndex(extractFeatures("Why did I stop?"), correlated);
    const many = predictIndex(extractFeatures(strongBody), correlated);
    const gain = many - one;

    // More agreeing signals should help...
    expect(many).toBeGreaterThanOrEqual(one);
    // ...but five extra correlated features must not be worth five times one.
    expect(gain).toBeLessThan(5 * Math.max(1, one - correlated.overallMean));
  });

  it("ignores sub-threshold noise from features the playbook has no opinion on", () => {
    // Fifteen features each contributing a fraction of a point used to add up
    // to a confident-looking number built entirely from nothing.
    const noise = buildPlaybook([
      scored("a", "Why? A short one.", 51),
      scored("b", "A flat one instead.", 50),
      scored("c", "Why? Another short one.", 50),
      scored("d", "Another flat one.", 51),
    ]);
    expect(predictIndex(extractFeatures("Why? Anything."), noise)).toBe(
      Math.round(noise.overallMean),
    );
  });

  it("uses deviation from the corpus mean, which is about half the lift", () => {
    const hook = entry(correlated, "hook_question");
    expect(Math.abs(hook.adjustedDeviation)).toBeCloseTo(Math.abs(hook.adjustedLift) / 2, 6);
  });

  it("falls back to the corpus mean when nothing applies", () => {
    expect(predictIndex(extractFeatures("Nothing notable."), emptyPlaybook())).toBe(50);
  });
});
