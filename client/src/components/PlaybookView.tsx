import { GUIDANCE_THRESHOLD } from "@autopilot/core";
import type { Analytics } from "../api";
import { CalibrationBar, CalibrationLegend } from "./CalibrationBar";

/**
 * What the app has learned, and how much of it it believes.
 *
 * This is the only screen that justifies the product existing, so it leads
 * with the evidence rather than with a verdict.
 */
export function PlaybookView({ analytics }: { analytics: Analytics | null }) {
  if (!analytics) return <p className="eyebrow py-10 text-center">Loading</p>;

  const { playbook, summary, posts } = analytics;

  if (summary.measured === 0) return <PlaybookEmpty />;

  const signal = playbook.entries.filter(
    (entry) => Math.abs(entry.adjustedLift) >= GUIDANCE_THRESHOLD,
  );
  const quiet = playbook.entries.filter(
    (entry) => Math.abs(entry.adjustedLift) < GUIDANCE_THRESHOLD,
  );

  const best = [...posts].sort((a, b) => b.index - a.index)[0];
  const worst = [...posts].sort((a, b) => a.index - b.index)[0];

  return (
    <div className="space-y-8">
      <section className="panel p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="font-display text-[17px] font-semibold">
            Learned from {summary.measured} post{summary.measured === 1 ? "" : "s"}
          </h2>
          {playbook.provisional && (
            <span className="rounded-sm border border-down/40 px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.1em] text-down">
              provisional
            </span>
          )}
        </div>

        <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-muted">
          {playbook.provisional
            ? "Too little to act on yet. Everything below is drawn, but almost none of it is believed — that is what the thin bars mean."
            : "Every figure below is shrunk by how much evidence supports it. The prompt is given the shrunk number, never the raw one."}
        </p>

        <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
          <Stat label="impressions" value={summary.totalImpressions.toLocaleString()} />
          <Stat label="best post" value={summary.bestIndex ?? "—"} />
          <Stat label="weakest post" value={summary.worstIndex ?? "—"} />
          <Stat label="signals found" value={signal.length} />
        </dl>
      </section>

      <section className="panel p-5">
        <h2 className="eyebrow mb-3">What moved the numbers</h2>

        {signal.length === 0 ? (
          <p className="py-4 text-[15px] leading-relaxed text-muted">
            Nothing clears the bar yet. The differences measured so far are small enough, or rest
            on few enough posts, that acting on them would be chasing noise. Keep publishing.
          </p>
        ) : (
          <>
            <CalibrationLegend />
            <ul className="divide-y divide-rule">
              {signal.map((entry, i) => (
                <CalibrationBar key={entry.feature} entry={entry} index={i} />
              ))}
            </ul>
          </>
        )}
      </section>

      {quiet.length > 0 && (
        <section className="panel p-5">
          <h2 className="eyebrow mb-1">Measured, not yet meaningful</h2>
          <p className="mb-3 text-[14px] leading-relaxed text-muted">
            Tracked on every post, but below the threshold where the prompt is told about them.
          </p>
          <ul className="flex flex-wrap gap-1.5">
            {quiet.map((entry) => (
              <li
                key={entry.feature}
                className="rounded-sm border border-rule px-2 py-1 font-mono text-[11px] text-faint"
                title={`${entry.withCount} with, ${entry.withoutCount} without`}
              >
                {entry.label}
              </li>
            ))}
          </ul>
        </section>
      )}

      {best && worst && best.id !== worst.id && (
        <section className="grid gap-4 md:grid-cols-2">
          <Extreme title="Best performing" post={best} />
          <Extreme title="Weakest" post={worst} />
        </section>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="tabular mt-1 font-display text-2xl font-semibold">{value}</dd>
    </div>
  );
}

function Extreme({ title, post }: { title: string; post: Analytics["posts"][number] }) {
  return (
    <div className="panel p-5">
      <div className="flex items-baseline justify-between">
        <h3 className="eyebrow">{title}</h3>
        <span
          className={`tabular font-display text-2xl font-semibold ${post.index >= 50 ? "text-up" : "text-down"}`}
        >
          {post.index}
        </span>
      </div>
      <p className="mt-3 line-clamp-6 text-[14px] leading-relaxed whitespace-pre-wrap text-muted">
        {post.body}
      </p>
      <p className="tabular mt-3 font-mono text-[11px] text-faint">
        {post.metrics.impressions.toLocaleString()} impressions · {post.metrics.reactions} reactions
      </p>
    </div>
  );
}

function PlaybookEmpty() {
  return (
    <div className="panel border-dashed p-10 text-center">
      <p className="font-display text-lg">Nothing measured yet</p>
      <p className="mx-auto mt-2 max-w-lg text-[15px] leading-relaxed text-muted">
        Publish a few posts, then record what they actually did on the Queue tab. The playbook
        fills in from there, and every draft after that is written against it.
      </p>
    </div>
  );
}
