import type { PlaybookEntry } from "@autopilot/core";

/**
 * The one chart in the app, and the only place its thesis is visible.
 *
 * A bar chart of lift would say "opens with a question is worth +40 points"
 * and be wrong, because that figure might rest on two posts. What the app
 * actually does is shrink every measurement by how much evidence supports it,
 * and that reluctance is the most important thing about it.
 *
 * So both numbers are drawn on one axis: the raw measurement as a hollow
 * outline, and the portion actually believed as a solid bar inside it. The gap
 * between them is the doubt, made visible. As posts accumulate the solid bar
 * grows to fill the outline, and you can watch the system make up its mind.
 */

/** Widest lift the axis shows. Beyond this, bars clip rather than rescale. */
const AXIS_MAX = 50;

function percent(points: number): number {
  return Math.min(100, (Math.abs(points) / AXIS_MAX) * 100);
}

function signed(points: number): string {
  return `${points >= 0 ? "+" : "−"}${Math.abs(points).toFixed(1)}`;
}

export function CalibrationBar({ entry, index }: { entry: PlaybookEntry; index: number }) {
  const positive = entry.adjustedLift >= 0;
  const raw = percent(entry.lift);
  const believed = percent(entry.adjustedLift);

  const tone = positive
    ? { solid: "bg-up", outline: "border-up/50", text: "text-up" }
    : { solid: "bg-down", outline: "border-down/50", text: "text-down" };

  return (
    <li className="flex flex-wrap items-center gap-x-6 gap-y-2 py-3.5 sm:flex-nowrap">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-tight">{entry.label}</p>
        <p className="mt-1 font-mono text-[11px] text-faint">
          <span className="tabular">{entry.withCount}</span> with ·{" "}
          <span className="tabular">{entry.withoutCount}</span> without · measured{" "}
          <span className="tabular">{signed(entry.lift)}</span>, believed{" "}
          <span className="tabular">{Math.round(entry.confidence * 100)}%</span> of it
        </p>
      </div>

      {/* Fixed-width axis so every row is read against the same scale, with
          zero in the same place. A fluid axis would make two rows in the same
          list incomparable, which defeats the point of drawing them at all. */}
      <div className="relative h-6 w-full shrink-0 sm:w-[260px]" aria-hidden="true">
        <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-rule-strong" />

        <div
          className={`absolute top-1 bottom-1 w-1/2 ${positive ? "left-1/2" : "right-1/2"}`}
        >
          {/* Hollow: what the raw difference in means said. */}
          <div
            className={`draw-in absolute top-0 bottom-0 border ${tone.outline} ${positive ? "left-0 rounded-r-[2px]" : "right-0 rounded-l-[2px]"}`}
            style={{
              width: `${raw}%`,
              ["--draw-origin" as string]: positive ? "left" : "right",
              animationDelay: `${index * 40}ms`,
            }}
          />
          {/* Solid: what survives the shrinkage, and what the prompt is told. */}
          <div
            className={`draw-in absolute top-[3px] bottom-[3px] ${tone.solid} ${positive ? "left-0 rounded-r-[1px]" : "right-0 rounded-l-[1px]"}`}
            style={{
              width: `${believed}%`,
              ["--draw-origin" as string]: positive ? "left" : "right",
              animationDelay: `${index * 40 + 60}ms`,
            }}
          />
        </div>
      </div>

      <span
        className={`tabular ml-auto w-14 shrink-0 text-right font-mono text-[13px] font-medium ${tone.text}`}
      >
        {signed(entry.adjustedLift)}
      </span>
    </li>
  );
}

/** Explains the two bars once, at the top of the list, rather than per row. */
export function CalibrationLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-rule pb-3 font-mono text-[11px] text-muted">
      <span className="flex items-center gap-2">
        <span className="inline-block h-3.5 w-7 rounded-[2px] border border-ink/35" />
        what the numbers said
      </span>
      <span className="flex items-center gap-2">
        <span className="inline-block h-2.5 w-7 rounded-[1px] bg-ink/70" />
        what the evidence supports
      </span>
      <span className="text-faint">the gap is doubt, and it closes as you publish more</span>
    </div>
  );
}
