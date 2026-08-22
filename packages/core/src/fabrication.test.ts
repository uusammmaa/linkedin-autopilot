import { describe, expect, it } from "vitest";
import { findFabricatedNumbers, type FabricationSource } from "./fabrication";

const brief: FabricationSource = {
  topic: "hiring without take-home tests",
  audience: "engineering managers",
  angle: "they filter for free time, not skill",
};

const values = (body: string, source = brief) =>
  findFabricatedNumbers(body, source).map((flag) => flag.value);

describe("findFabricatedNumbers", () => {
  it("flags a figure the brief never supplied", () => {
    // The exact failure observed from the cheapest model: a plausible,
    // specific, entirely invented duration, published in the first person.
    expect(values("Now we do 90 minutes together, live.")).toEqual(["90"]);
  });

  it("returns the sentence, so the author can judge it in context", () => {
    const [flag] = findFabricatedNumbers(
      "We changed the process.\n\nIt was costing $4,200 a month.",
      brief,
    );
    expect(flag!.sentence).toBe("It was costing $4,200 a month.");
    expect(flag!.value).toBe("$4,200");
  });

  it("says nothing about a post with no numbers in it", () => {
    expect(values("We replaced the take-home with a shorter live session.")).toEqual([]);
  });

  it("accepts a figure that came from the brief", () => {
    expect(
      values("We cut it to 30 minutes.", { ...brief, notes: "the new session is 30 minutes" }),
    ).toEqual([]);
  });

  it("matches on digits, so punctuation does not cause a false flag", () => {
    // The author should not have to write a figure identically in two places.
    expect(values("It cost $4,200.", { ...brief, notes: "monthly spend was 4200" })).toEqual([]);
    expect(values("It cost 4200.", { ...brief, notes: "monthly spend was $4,200" })).toEqual([]);
  });

  it("reports each distinct figure once, however often it recurs", () => {
    expect(values("90 minutes. Always 90 minutes. Ninety, or 90.")).toEqual(["90"]);
  });
});

describe("what it deliberately ignores", () => {
  it("lets small structural counts through", () => {
    // "Three things I got wrong" is a shape, not a claim.
    expect(values("3 things went wrong.\n\nHere are all 5 of them.")).toEqual([]);
  });

  it("lets plausible years through", () => {
    expect(values("Back in 2019 we did this differently.")).toEqual([]);
    expect(values("Since 1998, apparently.")).toEqual([]);
  });

  it("does NOT let four-figure amounts through as if they were years", () => {
    // A whitelist of /1[0-9]{3}/ would swallow every figure from 1000-1999 —
    // precisely the inventions worth catching.
    expect(values("It cost $1,200 a month.")).toEqual(["$1,200"]);
    expect(values("We got 1,500 signups.")).toEqual(["1,500"]);
    expect(values("It fired 1800 alerts.")).toEqual(["1800"]);
  });
});

describe("source matching is exact, not substring", () => {
  it("does not treat 12 as supplied just because the brief mentions 2012", () => {
    // A bare `source.includes("12")` would call this traceable. It is not.
    expect(values("We do 12 of them a week.", { ...brief, notes: "started in 2012" })).toEqual([
      "12",
    ]);
  });

  it("does not treat 20 as supplied because the brief mentions 200", () => {
    expect(values("It saved 20 hours.", { ...brief, notes: "we have 200 engineers" })).toEqual([
      "20",
    ]);
  });
});

describe("robustness", () => {
  it("handles an empty post and an empty brief", () => {
    expect(findFabricatedNumbers("", {})).toEqual([]);
    expect(findFabricatedNumbers("Some text with 4,200 in it.", {})).toHaveLength(1);
  });

  it("does not crash on a post that is only punctuation", () => {
    expect(findFabricatedNumbers("... !!! ???", brief)).toEqual([]);
  });
});
