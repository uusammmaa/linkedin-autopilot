/**
 * A score on the 0–100 index, with 50 marked.
 *
 * The number on its own is meaningless — 62 is only good relative to this
 * author's own average — so the tick and the "50" label travel with it
 * everywhere it appears.
 */

export function IndexGauge({
  value,
  label,
  size = "normal",
}: {
  value: number;
  label: string;
  size?: "normal" | "large";
}) {
  const large = size === "large";
  const tone = value >= 58 ? "text-up" : value <= 42 ? "text-down" : "text-ink";

  return (
    <div className="flex items-center gap-3">
      <div className="shrink-0">
        <div className={`tabular font-display font-semibold leading-none ${tone} ${large ? "text-4xl" : "text-2xl"}`}>
          {value}
        </div>
        <div className="eyebrow mt-1">{label}</div>
      </div>

      <div className="relative h-8 min-w-24 flex-1" aria-hidden="true">
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-rule" />
        {/* Your own average. Everything else is read against this. */}
        <div className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-rule-strong" />
        <div className="absolute top-[calc(50%+9px)] left-1/2 -translate-x-1/2 font-mono text-[10px] text-faint">
          50
        </div>
        <div
          className={`absolute top-1/2 h-4 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full ${
            value >= 58 ? "bg-up" : value <= 42 ? "bg-down" : "bg-ink"
          }`}
          style={{ left: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </div>
    </div>
  );
}
