import { useState } from "react";
import { GUIDANCE_THRESHOLD, type Playbook } from "@autopilot/core";
import { api, ApiError, type CritiqueResult, type DraftVariant } from "../api";
import { IndexGauge } from "./IndexGauge";

interface Props {
  playbook: Playbook | null;
  onSaved: () => void;
}

const EMPTY = { topic: "", audience: "", angle: "", notes: "" };

export function Compose({ playbook, onSaved }: Props) {
  const [brief, setBrief] = useState(EMPTY);
  const [variantCount, setVariantCount] = useState(3);
  const [variants, setVariants] = useState<DraftVariant[] | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = brief.topic.trim() && brief.audience.trim() && brief.angle.trim();

  async function draft(event: React.FormEvent) {
    event.preventDefault();
    setDrafting(true);
    setError(null);
    try {
      const result = await api.draft({
        topic: brief.topic.trim(),
        audience: brief.audience.trim(),
        angle: brief.angle.trim(),
        notes: brief.notes.trim() || undefined,
        variants: variantCount,
      });
      setVariants(result.variants);
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "Drafting failed.");
    } finally {
      setDrafting(false);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
      <form onSubmit={draft} className="panel p-5 lg:sticky lg:top-6">
        <h2 className="eyebrow mb-4">The brief</h2>

        <div className="space-y-4">
          <div>
            <label className="field-label" htmlFor="topic">
              Topic
            </label>
            <input
              id="topic"
              className="field"
              placeholder="we deleted our staging environment"
              value={brief.topic}
              onChange={(e) => setBrief({ ...brief, topic: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="audience">
              Audience
            </label>
            <input
              id="audience"
              className="field"
              placeholder="engineering leaders at Series B startups"
              value={brief.audience}
              onChange={(e) => setBrief({ ...brief, audience: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="angle">
              Angle
            </label>
            <input
              id="angle"
              className="field"
              placeholder="it cost more than it caught"
              value={brief.angle}
              onChange={(e) => setBrief({ ...brief, angle: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="notes">
              Anything else <span className="normal-case tracking-normal">(optional)</span>
            </label>
            <textarea
              id="notes"
              className="field min-h-20 resize-y"
              placeholder="Facts to work from. Every number in the post has to come from here."
              value={brief.notes}
              onChange={(e) => setBrief({ ...brief, notes: e.target.value })}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="variants">
              Variants
            </label>
            <input
              id="variants"
              type="range"
              min={1}
              max={5}
              className="w-full accent-ink"
              value={variantCount}
              onChange={(e) => setVariantCount(Number(e.target.value))}
            />
            <div className="tabular mt-1 font-mono text-[11px] text-faint">{variantCount}</div>
          </div>
        </div>

        <button type="submit" className="btn-primary mt-5 w-full" disabled={!ready || drafting}>
          {drafting ? "Writing…" : "Write drafts"}
        </button>

        {error && (
          <p className="mt-3 border-l-2 border-down bg-down/5 px-3 py-2 text-[13px] text-down">
            {error}
          </p>
        )}
      </form>

      <div>
        {variants === null && !drafting && <ComposeEmpty playbook={playbook} />}
        {drafting && <ComposeWaiting count={variantCount} />}
        {variants !== null && !drafting && (
          <ol className="space-y-5">
            {variants.map((variant, i) => (
              <VariantCard key={i} variant={variant} ordinal={i + 1} brief={brief} onSaved={onSaved} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

/**
 * The empty state earns its space by showing what the next draft will be
 * written against. Before you type anything, you can see what the app has
 * learned and decide whether you believe it — which is more useful than a
 * paragraph explaining that the box is empty.
 */
function ComposeEmpty({ playbook }: { playbook: Playbook | null }) {
  const guidance = (playbook?.entries ?? [])
    .filter((entry) => Math.abs(entry.adjustedLift) >= GUIDANCE_THRESHOLD)
    .slice(0, 5);

  return (
    <div className="panel border-dashed p-8">
      <p className="font-display text-lg text-ink">Nothing drafted yet</p>
      <p className="mt-2 max-w-lg text-[15px] leading-relaxed text-muted">
        Describe the post on the left. Each draft comes back scored against what your published
        posts actually did, before anything is written to the queue.
      </p>

      {guidance.length > 0 ? (
        <div className="mt-7 border-t border-rule pt-5">
          <p className="eyebrow">
            Drafts will be written against {playbook?.sampleSize} measured post
            {playbook?.sampleSize === 1 ? "" : "s"}
          </p>
          <ul className="mt-3 space-y-1.5">
            {guidance.map((entry) => (
              <li key={entry.feature} className="flex items-baseline gap-3 text-[14px]">
                <span
                  className={`tabular w-12 shrink-0 text-right font-mono text-[12px] ${
                    entry.adjustedLift > 0 ? "text-up" : "text-down"
                  }`}
                >
                  {entry.adjustedLift > 0 ? "+" : "−"}
                  {Math.abs(entry.adjustedLift).toFixed(1)}
                </span>
                <span className="text-muted">{entry.label}</span>
              </li>
            ))}
          </ul>
          {playbook?.provisional && (
            <p className="mt-3 font-mono text-[11px] text-down">
              Provisional — too few posts to lean on this yet.
            </p>
          )}
        </div>
      ) : (
        <p className="mt-7 border-t border-rule pt-5 font-mono text-[11px] text-faint">
          Nothing measured yet, so drafts are written on house style alone. Publish a few and
          record what they did.
        </p>
      )}
    </div>
  );
}

function ComposeWaiting({ count }: { count: number }) {
  return (
    <ol className="space-y-5" aria-live="polite">
      {Array.from({ length: count }, (_, i) => (
        <li key={i} className="panel p-5">
          <div className="h-3 w-24 rounded-sm bg-rule" />
          <div className="mt-4 space-y-2">
            <div className="h-3 w-full rounded-sm bg-rule/70" />
            <div className="h-3 w-[92%] rounded-sm bg-rule/70" />
            <div className="h-3 w-[68%] rounded-sm bg-rule/70" />
          </div>
        </li>
      ))}
    </ol>
  );
}

function VariantCard({
  variant,
  ordinal,
  brief,
  onSaved,
}: {
  variant: DraftVariant;
  ordinal: number;
  brief: typeof EMPTY;
  onSaved: () => void;
}) {
  const [critique, setCritique] = useState<CritiqueResult | null>(null);
  const [busy, setBusy] = useState<"critique" | "save" | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(kind: "critique" | "save") {
    setBusy(kind);
    setError(null);
    try {
      if (kind === "critique") {
        setCritique(await api.critique(variant.body));
      } else {
        await api.createPost({
          body: variant.body,
          topic: brief.topic,
          audience: brief.audience,
          angle: brief.angle,
        });
        setSaved(true);
        onSaved();
      }
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "That didn't work.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-rule px-5 py-3.5">
        <span className="eyebrow">Variant {ordinal}</span>
        <IndexGauge value={variant.predictedIndex} label="predicted" />
      </div>

      {variant.fabricationFlags.length > 0 && <FabricationWarning variant={variant} />}

      <p className="px-5 py-5 text-[15px] leading-[1.65] whitespace-pre-wrap">{variant.body}</p>

      <div className="border-t border-rule bg-paper/40 px-5 py-3.5">
        <p className="text-[13px] leading-relaxed text-muted">
          <span className="eyebrow mr-2">Hook</span>
          {variant.hookRationale}
        </p>
        {variant.appliedGuidance.length > 0 && (
          <ul className="mt-2.5 flex flex-wrap gap-1.5">
            {variant.appliedGuidance.map((item, i) => (
              <li
                key={i}
                className="rounded-sm border border-rule bg-card px-2 py-1 font-mono text-[11px] text-muted"
              >
                {item}
              </li>
            ))}
          </ul>
        )}
      </div>

      {critique && <CritiquePanel result={critique} />}

      <div className="flex flex-wrap items-center gap-2 border-t border-rule px-5 py-3.5">
        <button
          className="btn-primary"
          onClick={() => run("save")}
          disabled={busy !== null || saved}
        >
          {saved ? "Saved to queue" : busy === "save" ? "Saving…" : "Save to queue"}
        </button>
        <button
          className="btn-quiet"
          onClick={() => run("critique")}
          disabled={busy !== null || critique !== null}
        >
          {busy === "critique" ? "Reading…" : critique ? "Critiqued" : "Ask for a critique"}
        </button>
        <button
          className="btn-quiet"
          onClick={() => void navigator.clipboard?.writeText(variant.body)}
        >
          Copy
        </button>
        {error && <span className="text-[13px] text-down">{error}</span>}
      </div>
    </li>
  );
}

function FabricationWarning({ variant }: { variant: DraftVariant }) {
  return (
    <div className="border-b border-down/25 bg-down/[0.06] px-5 py-3">
      <p className="font-mono text-[11px] uppercase tracking-[0.12em] text-down">
        Check these numbers
      </p>
      <p className="mt-1.5 text-[13px] leading-relaxed text-ink">
        {variant.fabricationFlags.length === 1 ? "A figure" : "Figures"} here{" "}
        {variant.fabricationFlags.length === 1 ? "does" : "do"} not appear in your brief. This post
        goes out in your name, so confirm or cut{" "}
        {variant.fabricationFlags.length === 1 ? "it" : "them"} before publishing.
      </p>
      <ul className="mt-2 space-y-1">
        {variant.fabricationFlags.map((flag, i) => (
          <li key={i} className="text-[13px] text-muted">
            <span className="tabular font-mono font-medium text-down">{flag.value}</span>
            <span className="mx-2 text-faint">·</span>
            {flag.sentence}
          </li>
        ))}
      </ul>
    </div>
  );
}

function CritiquePanel({ result }: { result: CritiqueResult }) {
  const { critique } = result;
  const verdictTone =
    critique.verdict === "ship"
      ? "text-up border-up/40"
      : critique.verdict === "rework"
        ? "text-down border-down/40"
        : "text-ink border-rule-strong";

  return (
    <div className="border-t border-rule px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="eyebrow">Editor's read</span>
        <span
          className={`rounded-sm border px-2 py-0.5 font-mono text-[11px] uppercase tracking-[0.1em] ${verdictTone}`}
        >
          {critique.verdict}
        </span>
      </div>

      <div className="mt-3">
        <IndexGauge value={critique.predictedIndex} label="editor's score" />
      </div>

      {critique.strengths.length > 0 && (
        <CritiqueList title="Working" items={critique.strengths} tone="text-up" />
      )}
      {critique.risks.length > 0 && (
        <CritiqueList title="Not working" items={critique.risks} tone="text-down" />
      )}

      {critique.rewriteSuggestion && (
        <div className="mt-4">
          <p className="eyebrow mb-1.5">Suggested rewrite</p>
          <p className="border-l-2 border-rule-strong pl-3 text-[14px] leading-relaxed whitespace-pre-wrap text-muted">
            {critique.rewriteSuggestion}
          </p>
        </div>
      )}
    </div>
  );
}

function CritiqueList({ title, items, tone }: { title: string; items: string[]; tone: string }) {
  return (
    <div className="mt-4">
      <p className={`eyebrow mb-1.5 ${tone}`}>{title}</p>
      <ul className="space-y-1.5">
        {items.map((item, i) => (
          <li key={i} className="text-[14px] leading-relaxed text-muted">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
