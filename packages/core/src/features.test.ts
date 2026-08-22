import { describe, expect, it } from "vitest";
import {
  extractFeatures,
  featureDefinition,
  FEATURE_KEYS,
  isPresent,
  PRESENCE_THRESHOLD,
} from "./features";

describe("extractFeatures", () => {
  it("scores every known feature, and only known features", () => {
    const vector = extractFeatures("A post.");
    expect(Object.keys(vector).sort()).toEqual([...FEATURE_KEYS].sort());
  });

  it("keeps every value inside [0, 1]", () => {
    const extreme =
      "🚀🚀🚀🚀🚀 I I I my my we our 1 2 3 4 5 6 7 8 #a #b #c #d #e https://a.com https://b.com\n" +
      "- one\n- two\n- three\n";
    for (const [key, value] of Object.entries(extractFeatures(extreme))) {
      expect(value, key).toBeGreaterThanOrEqual(0);
      expect(value, key).toBeLessThanOrEqual(1);
    }
  });

  it("returns all-zero-ish values for an empty post without throwing", () => {
    const vector = extractFeatures("");
    expect(vector.length_short).toBe(0);
    expect(vector.emoji_density).toBe(0);
    expect(vector.personal_voice).toBe(0);
  });

  it("treats CRLF the same as LF", () => {
    const lf = extractFeatures("First line.\n\nSecond block.\n\nThird block.");
    const crlf = extractFeatures("First line.\r\n\r\nSecond block.\r\n\r\nThird block.");
    expect(crlf).toEqual(lf);
  });
});

describe("hook features", () => {
  // The hook is the first non-empty line, since that is all LinkedIn shows
  // before the "…see more" fold.
  it("reads the hook past leading blank lines", () => {
    expect(extractFeatures("\n\n   \nWhy does this happen?\n\nBecause.").hook_question).toBe(1);
  });

  it("detects a question only in the hook, not later in the post", () => {
    expect(extractFeatures("A flat statement.\n\nBut why?").hook_question).toBe(0);
  });

  it("detects numbers, first person and contrarian openers", () => {
    expect(extractFeatures("3 things I got wrong.").hook_number).toBe(1);
    expect(extractFeatures("Three things went wrong.").hook_number).toBe(0);

    expect(extractFeatures("I shipped it on a Friday.").hook_personal).toBe(1);
    expect(extractFeatures("Shipping on Friday is fine.").hook_personal).toBe(0);

    expect(extractFeatures("Stop writing cover letters.").hook_contrarian).toBe(1);
    expect(extractFeatures("Nobody reads them.").hook_contrarian).toBe(1);
    expect(extractFeatures("Cover letters are useful.").hook_contrarian).toBe(0);
  });

  it("does not match first person inside another word", () => {
    // "Iteration" and "Mine" as a noun would both be false positives on a
    // naive substring search.
    expect(extractFeatures("Iteration beats planning.").hook_personal).toBe(0);
  });
});

describe("length bands", () => {
  const bands = (body: string) => {
    const v = extractFeatures(body);
    return [v.length_short, v.length_medium, v.length_long];
  };

  it("assigns exactly one band to any non-empty post", () => {
    for (const length of [50, 599, 600, 1400, 1401, 3000]) {
      const active = bands("x".repeat(length)).filter((v) => v === 1);
      expect(active, `length ${length}`).toHaveLength(1);
    }
  });

  it("puts the boundaries where the labels say they are", () => {
    expect(bands("x".repeat(599))).toEqual([1, 0, 0]);
    expect(bands("x".repeat(600))).toEqual([0, 1, 0]);
    expect(bands("x".repeat(1400))).toEqual([0, 1, 0]);
    expect(bands("x".repeat(1401))).toEqual([0, 0, 1]);
  });

  it("assigns no band to an empty post", () => {
    expect(bands("")).toEqual([0, 0, 0]);
  });
});

describe("structural features", () => {
  it("scores a bulleted post above a prose post", () => {
    const list = extractFeatures("What I learned:\n\n- One thing\n- Another thing\n- A third");
    const prose = extractFeatures("What I learned. One thing, another thing, and a third.");
    expect(list.list_structure).toBeGreaterThan(prose.list_structure);
    expect(isPresent(list.list_structure)).toBe(true);
  });

  it("recognises numbered lists as lists", () => {
    const numbered = extractFeatures("Steps:\n\n1. First\n2. Second\n3. Third");
    expect(isPresent(numbered.list_structure)).toBe(true);
  });

  it("rewards short paragraphs over a wall of text", () => {
    const airy = extractFeatures("A short line.\n\nAnother short line.\n\nAnd one more.");
    const wall = extractFeatures("x".repeat(900));
    expect(airy.airy_formatting).toBeGreaterThan(wall.airy_formatting);
    expect(wall.airy_formatting).toBe(0);
  });

  it("finds a call to action only near the end", () => {
    expect(extractFeatures("A point.\n\nWhat do you think?").call_to_action).toBe(1);
    // Same phrase, but buried at the top with plenty of text after it.
    const buried = "What do you think?\n\n" + Array(6).fill("A middle line.").join("\n\n");
    expect(extractFeatures(buried).call_to_action).toBe(0);
  });

  it("detects links and hashtags", () => {
    expect(extractFeatures("Read it: https://example.com/x").external_link).toBe(1);
    expect(extractFeatures("No link here.").external_link).toBe(0);
    expect(extractFeatures("Post. #hiring #remote #jobs").hashtags).toBe(1);
    expect(extractFeatures("Post. #hiring").hashtags).toBeCloseTo(1 / 3, 5);
  });
});

describe("density features", () => {
  it("normalises by length, so a long post is not penalised", () => {
    const short = "🚀 Shipped it today with the team here.";
    // The same emoji rate, in a post four times longer.
    const long = Array(4).fill(short).join(" ");
    expect(extractFeatures(long).emoji_density).toBeCloseTo(
      extractFeatures(short).emoji_density,
      5,
    );
  });

  it("saturates rather than running away", () => {
    expect(extractFeatures("🚀🚀🚀🚀🚀🚀🚀🚀 hi").emoji_density).toBe(1);
  });
});

describe("featureDefinition", () => {
  it("returns a label and description for every key", () => {
    for (const key of FEATURE_KEYS) {
      const definition = featureDefinition(key);
      expect(definition.label, key).not.toBe("");
      expect(definition.description, key).not.toBe("");
    }
  });

  it("throws on an unknown key rather than returning undefined", () => {
    // Persisted feature keys are load-bearing; a typo should be loud.
    expect(() => featureDefinition("not_a_feature" as never)).toThrow(/Unknown feature/);
  });
});

describe("isPresent", () => {
  it("splits at the documented threshold, inclusive", () => {
    expect(isPresent(PRESENCE_THRESHOLD)).toBe(true);
    expect(isPresent(PRESENCE_THRESHOLD - 0.001)).toBe(false);
  });
});

describe("regressions", () => {
  it("scores a curly apostrophe the same as a straight one", () => {
    // LinkedIn's composer, Word and most model output emit U+2019. Without
    // folding, the same post scores differently depending on where it was
    // typed, and the historical corpus gets labelled by text editor.
    expect(extractFeatures("Don’t do this.").hook_contrarian).toBe(1);
    expect(extractFeatures("Don't do this.").hook_contrarian).toBe(1);
    expect(extractFeatures("I’ve shipped it.").hook_personal).toBe(1);
    expect(extractFeatures("What’s your take?")).toEqual(extractFeatures("What's your take?"));
  });

  it("still finds the call to action behind trailing hashtags and links", () => {
    // The house style tells the generator to put hashtags at the very end, so
    // a two-line hashtag sign-off used to push the CTA out of the window.
    expect(extractFeatures("A point.\n\nWhat do you think?\n\n#hiring\n#remote").call_to_action).toBe(1);
    expect(extractFeatures("A point.\n\nWhat do you think?\n\nhttps://example.com").call_to_action).toBe(1);
  });

  it("does not call an unbroken post airy just because it is short", () => {
    // Otherwise this feature is a near-duplicate of length_short, and two
    // correlated features double-count in the prediction.
    expect(extractFeatures("y".repeat(100)).airy_formatting).toBe(0);
    expect(extractFeatures("Short line.").airy_formatting).toBe(0);
    expect(extractFeatures("One line.\n\nTwo line.").airy_formatting).toBeGreaterThan(0);
  });
});
