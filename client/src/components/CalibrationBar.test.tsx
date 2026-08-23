import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { PlaybookEntry } from "@autopilot/core";
import { CalibrationBar } from "./CalibrationBar";

function entry(over: Partial<PlaybookEntry> = {}): PlaybookEntry {
  return {
    feature: "hook_question",
    label: "opens with a question",
    lift: 40,
    adjustedLift: 20,
    adjustedDeviation: 10,
    confidence: 0.5,
    withCount: 6,
    withoutCount: 6,
    withMean: 70,
    withoutMean: 30,
    ...over,
  };
}

/** The two bars, in DOM order: hollow (raw) then solid (believed). */
function bars(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(".draw-in"));
}

describe("CalibrationBar", () => {
  it("states the evidence behind the number, not just the number", () => {
    // The whole point of the component: a reader must be able to see that a
    // +40 measurement is only half believed, and why.
    render(
      <ul>
        <CalibrationBar entry={entry()} index={0} />
      </ul>,
    );

    expect(screen.getByText("opens with a question")).toBeInTheDocument();
    // The caption is assembled from several spans, so assert on the whole line.
    expect(screen.getByText(/measured/)).toHaveTextContent(
      "6 with · 6 without · measured +40.0, believed 50% of it",
    );
    expect(screen.getByText("+20.0")).toBeInTheDocument();
  });

  it("draws the believed bar shorter than the measured one", () => {
    const { container } = render(
      <ul>
        <CalibrationBar entry={entry()} index={0} />
      </ul>,
    );

    const [raw, believed] = bars(container);
    expect(raw!.style.width).toBe("80%");
    expect(believed!.style.width).toBe("40%");
  });

  it("collapses the believed bar to nothing when there is no confidence", () => {
    // A feature that was never varied has a lift of 0 and no evidence. The
    // outline should still show, so the reader sees it was measured at all.
    const { container } = render(
      <ul>
        <CalibrationBar entry={entry({ lift: 0, adjustedLift: 0, confidence: 0 })} index={0} />
      </ul>,
    );

    const [, believed] = bars(container);
    expect(believed!.style.width).toBe("0%");
  });

  it("clips rather than rescaling past the axis maximum", () => {
    // A single runaway feature must not silently shrink every other row.
    const { container } = render(
      <ul>
        <CalibrationBar entry={entry({ lift: 90, adjustedLift: 85 })} index={0} />
      </ul>,
    );

    for (const bar of bars(container)) expect(bar.style.width).toBe("100%");
  });

  it("grows the bars leftward for a negative lift", () => {
    const { container } = render(
      <ul>
        <CalibrationBar entry={entry({ lift: -40, adjustedLift: -20 })} index={0} />
      </ul>,
    );

    expect(screen.getByText("−20.0")).toBeInTheDocument();
    for (const bar of bars(container)) {
      expect(bar.style.getPropertyValue("--draw-origin")).toBe("right");
    }
  });

  it("staggers the reveal so the list draws in as a sequence", () => {
    const { container } = render(
      <ul>
        <CalibrationBar entry={entry()} index={3} />
      </ul>,
    );

    expect(bars(container)[0]!.style.animationDelay).toBe("120ms");
  });
});
