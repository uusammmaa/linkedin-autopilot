import { describe, expect, it } from "vitest";
import { buildCritiquePrompt, buildDraftPrompt } from "./prompt";
import { buildPlaybook, emptyPlaybook } from "./playbook";
import { extractFeatures } from "./features";
import type { ScoredPost } from "./scoring";
import type { Brief } from "./types";

const brief: Brief = {
  topic: "why we deleted our staging environment",
  audience: "engineering leaders at Series B startups",
  angle: "it cost more than it caught",
};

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

/** A corpus with a strong, well-evidenced preference for question hooks. */
const learnedPlaybook = buildPlaybook([
  ...Array.from({ length: 12 }, (_, i) => scored(`w${i}`, `Why does ${i} break?`, 78)),
  ...Array.from({ length: 12 }, (_, i) => scored(`o${i}`, `Here is how ${i} breaks.`, 22)),
]);

describe("buildDraftPrompt", () => {
  it("puts the brief in the user turn, not the system turn", () => {
    const { system, user } = buildDraftPrompt(brief, emptyPlaybook());

    expect(user).toContain(brief.topic);
    expect(user).toContain(brief.audience);
    expect(user).toContain(brief.angle);
    // The system turn must stay identical across briefs so it can be cached.
    expect(system).not.toContain(brief.topic);
  });

  it("carries the house style rules", () => {
    const { system } = buildDraftPrompt(brief, emptyPlaybook());
    expect(system).toContain("first person");
    expect(system).toContain("Do not fabricate specifics");
  });

  it("spells the no-fabrication rule out concretely", () => {
    // Measured, not decorative. Stating the rule abstractly left haiku
    // inventing a figure in every draft and sonnet in one out of six; naming
    // the failure with examples took haiku to 1 and sonnet to 0. See
    // scripts/model-eval.ts. Weakening this back to a one-liner regresses
    // output quality on every model, so it is pinned here.
    const { system } = buildDraftPrompt(brief, emptyPlaybook());
    expect(system).toContain("must come\nfrom the brief");
    expect(system).toContain('not "a 45-minute session"');
    expect(system).toContain('not "$4,200 a month"');
    expect(system).toContain("published under their name");
  });

  it("asks for the requested number of variants, with correct grammar", () => {
    expect(buildDraftPrompt({ ...brief, variants: 1 }, emptyPlaybook()).user).toContain(
      "Write 1 variant.",
    );
    expect(buildDraftPrompt({ ...brief, variants: 4 }, emptyPlaybook()).user).toContain(
      "Write 4 variants.",
    );
    // Default when unspecified.
    expect(buildDraftPrompt(brief, emptyPlaybook()).user).toContain("Write 3 variants.");
  });

  it("includes author notes only when they carry content", () => {
    expect(buildDraftPrompt(brief, emptyPlaybook()).user).not.toContain("Additional constraints");
    expect(buildDraftPrompt({ ...brief, notes: "   " }, emptyPlaybook()).user).not.toContain(
      "Additional constraints",
    );

    const withNotes = buildDraftPrompt({ ...brief, notes: "mention the on-call rota" }, emptyPlaybook());
    expect(withNotes.user).toContain("Additional constraints");
    expect(withNotes.user).toContain("mention the on-call rota");
  });
});

describe("the feedback loop reaches the prompt", () => {
  // If these break, the product is a wrapper: it would still generate posts,
  // and it would still record metrics, but the metrics would no longer change
  // anything. That failure is silent from the outside, so it is asserted here.
  it("injects measured guidance into the system turn", () => {
    const { system } = buildDraftPrompt(brief, learnedPlaybook);

    expect(system).toContain("What has actually worked for this author");
    expect(system).toContain("opens with a question");
    expect(system).toContain("24 published posts");
  });

  it("omits the section entirely at cold start", () => {
    const { system } = buildDraftPrompt(brief, emptyPlaybook());
    expect(system).not.toContain("What has actually worked");
  });

  it("changes the prompt when the measured data changes", () => {
    const before = buildDraftPrompt(brief, emptyPlaybook()).system;
    const after = buildDraftPrompt(brief, learnedPlaybook).system;
    expect(after).not.toBe(before);
    expect(after.length).toBeGreaterThan(before.length);
  });

  it("reverses its advice when the underlying results reverse", () => {
    const inverted = buildPlaybook([
      ...Array.from({ length: 12 }, (_, i) => scored(`w${i}`, `Why does ${i} break?`, 22)),
      ...Array.from({ length: 12 }, (_, i) => scored(`o${i}`, `Here is how ${i} breaks.`, 78)),
    ]);

    expect(buildDraftPrompt(brief, learnedPlaybook).system).toContain("Worked for this author:");
    expect(buildDraftPrompt(brief, inverted).system).toContain("Underperformed for this author:");
  });

  it("keeps the cacheable prefix stable as the playbook grows", () => {
    // Guidance is appended last precisely so the frozen rules above it stay
    // byte-identical and remain eligible for a prompt-cache hit.
    const cold = buildDraftPrompt(brief, emptyPlaybook()).system;
    const warm = buildDraftPrompt(brief, learnedPlaybook).system;
    expect(warm.startsWith(cold)).toBe(true);
  });
});

describe("buildCritiquePrompt", () => {
  const draft = "Why did we delete staging?\n\nBecause it cost more than it caught.";

  it("puts the draft in the user turn and the task in the system turn", () => {
    const { system, user } = buildCritiquePrompt(draft, emptyPlaybook());
    expect(user).toContain(draft);
    expect(system).toContain("editor");
    expect(system).toContain("0-100 index");
  });

  it("shares the same guidance block as the draft prompt", () => {
    const { system } = buildCritiquePrompt(draft, learnedPlaybook);
    expect(system).toContain("What has actually worked for this author");
    expect(system).toContain("opens with a question");
  });

  it("is deterministic for the same inputs", () => {
    const a = buildCritiquePrompt(draft, learnedPlaybook);
    const b = buildCritiquePrompt(draft, learnedPlaybook);
    expect(a).toEqual(b);
  });
});
