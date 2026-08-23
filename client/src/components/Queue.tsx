import { useState } from "react";
import type { Post, PostMetrics } from "@autopilot/core";
import { api, ApiError } from "../api";

interface Props {
  posts: Post[];
  loading: boolean;
  onChanged: () => void;
}

const ORDER: Post["status"][] = ["draft", "scheduled", "published", "archived"];

const HEADINGS: Record<Post["status"], { title: string; note: string }> = {
  draft: { title: "Drafts", note: "Written, not committed to a slot" },
  scheduled: { title: "Queued", note: "Publishes itself when the slot arrives" },
  published: { title: "Published", note: "Record what they did and the playbook learns" },
  archived: { title: "Archived", note: "Kept, but out of the way" },
};

export function Queue({ posts, loading, onChanged }: Props) {
  if (loading && posts.length === 0) {
    return <p className="eyebrow py-10 text-center">Loading</p>;
  }

  if (posts.length === 0) {
    return (
      <div className="panel border-dashed p-10 text-center">
        <p className="font-display text-lg">The queue is empty</p>
        <p className="mx-auto mt-2 max-w-md text-[15px] leading-relaxed text-muted">
          Write something on the Compose tab and save it here. Posts move draft → queued →
          published, and only published posts with numbers against them teach the playbook
          anything.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {ORDER.map((status) => {
        const group = posts.filter((post) => post.status === status);
        if (group.length === 0) return null;

        return (
          <section key={status}>
            <div className="mb-3 flex items-baseline justify-between border-b border-rule pb-2">
              <h2 className="font-display text-[17px] font-semibold">{HEADINGS[status].title}</h2>
              <span className="font-mono text-[11px] text-faint">
                <span className="tabular">{group.length}</span> · {HEADINGS[status].note}
              </span>
            </div>
            <ul className="space-y-3">
              {group.map((post) => (
                <PostRow key={post.id} post={post} onChanged={onChanged} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function PostRow({ post, onChanged }: { post: Post; onChanged: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<"schedule" | "metrics" | null>(null);

  async function act(work: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await work();
      setPanel(null);
      onChanged();
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : "That didn't work.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="panel">
      <p className="px-4 py-3.5 text-[15px] leading-[1.6] whitespace-pre-wrap">{post.body}</p>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-rule px-4 py-2 font-mono text-[11px] text-faint">
        {post.scheduledFor && <span>slot {formatWhen(post.scheduledFor)}</span>}
        {post.publishedAt && <span>published {formatWhen(post.publishedAt)}</span>}
        {post.metrics && (
          <span className="tabular text-muted">
            {post.metrics.impressions.toLocaleString()} impressions · {post.metrics.reactions}{" "}
            reactions · {post.metrics.comments} comments · {post.metrics.reshares} reshares
          </span>
        )}
        {post.status === "published" && !post.metrics && (
          <span className="text-down">no numbers recorded yet</span>
        )}
      </div>

      {panel === "schedule" && (
        <SchedulePanel busy={busy} onSubmit={(when) => act(() => api.schedulePost(post.id, when))} />
      )}
      {panel === "metrics" && (
        <MetricsPanel
          busy={busy}
          initial={post.metrics}
          onSubmit={(metrics) => act(() => api.recordMetrics(post.id, metrics))}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-rule px-4 py-3">
        {post.status !== "published" && (
          <>
            <button
              className="btn-quiet"
              disabled={busy}
              onClick={() => setPanel(panel === "schedule" ? null : "schedule")}
            >
              {post.status === "scheduled" ? "Reschedule" : "Schedule"}
            </button>
            <button
              className="btn-primary"
              disabled={busy}
              onClick={() => act(() => api.publishPost(post.id))}
            >
              Publish now
            </button>
          </>
        )}

        {post.status === "published" && (
          <button
            className="btn-primary"
            disabled={busy}
            onClick={() => setPanel(panel === "metrics" ? null : "metrics")}
          >
            {post.metrics ? "Update numbers" : "Record numbers"}
          </button>
        )}

        <button
          className="btn-quiet"
          onClick={() => void navigator.clipboard?.writeText(post.body)}
        >
          Copy
        </button>

        {post.status === "draft" && (
          <button
            className="btn-quiet"
            disabled={busy}
            onClick={() => act(() => api.updatePost(post.id, { status: "archived" }))}
          >
            Archive
          </button>
        )}
        {post.status === "archived" && (
          <button
            className="btn-quiet"
            disabled={busy}
            onClick={() => act(() => api.updatePost(post.id, { status: "draft" }))}
          >
            Restore
          </button>
        )}

        <button
          className="btn-quiet ml-auto"
          disabled={busy}
          onClick={() => act(() => api.deletePost(post.id))}
        >
          Delete
        </button>

        {error && <span className="basis-full text-[13px] text-down">{error}</span>}
      </div>
    </li>
  );
}

function SchedulePanel({ busy, onSubmit }: { busy: boolean; onSubmit: (iso: string) => void }) {
  const [when, setWhen] = useState(defaultSlot);

  return (
    <div className="border-t border-rule bg-paper/40 px-4 py-3">
      <label className="field-label" htmlFor="slot">
        Publish at
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id="slot"
          type="datetime-local"
          className="field max-w-60"
          value={when}
          onChange={(event) => setWhen(event.target.value)}
        />
        <button
          className="btn-primary"
          disabled={busy || when === ""}
          onClick={() => onSubmit(new Date(when).toISOString())}
        >
          Queue it
        </button>
      </div>
      <p className="mt-2 font-mono text-[11px] text-faint">
        Your local time. The server checks every 30 seconds.
      </p>
    </div>
  );
}

const FIELDS: Array<{ key: keyof PostMetrics; label: string }> = [
  { key: "impressions", label: "Impressions" },
  { key: "reactions", label: "Reactions" },
  { key: "comments", label: "Comments" },
  { key: "reshares", label: "Reshares" },
  { key: "clicks", label: "Clicks" },
];

function MetricsPanel({
  busy,
  initial,
  onSubmit,
}: {
  busy: boolean;
  initial: PostMetrics | null;
  onSubmit: (metrics: PostMetrics) => void;
}) {
  const [values, setValues] = useState<Record<keyof PostMetrics, string>>(() => ({
    impressions: String(initial?.impressions ?? ""),
    reactions: String(initial?.reactions ?? ""),
    comments: String(initial?.comments ?? ""),
    reshares: String(initial?.reshares ?? ""),
    clicks: String(initial?.clicks ?? ""),
  }));

  const parsed: PostMetrics = {
    impressions: Number(values.impressions) || 0,
    reactions: Number(values.reactions) || 0,
    comments: Number(values.comments) || 0,
    reshares: Number(values.reshares) || 0,
    clicks: Number(values.clicks) || 0,
  };

  return (
    <div className="border-t border-rule bg-paper/40 px-4 py-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {FIELDS.map(({ key, label }) => (
          <div key={key}>
            <label className="field-label" htmlFor={`m-${key}`}>
              {label}
            </label>
            <input
              id={`m-${key}`}
              type="number"
              min={0}
              className="field tabular"
              placeholder="0"
              value={values[key]}
              onChange={(event) => setValues({ ...values, [key]: event.target.value })}
            />
          </div>
        ))}
      </div>
      <button className="btn-primary mt-3" disabled={busy} onClick={() => onSubmit(parsed)}>
        Save numbers
      </button>
      <p className="mt-2 font-mono text-[11px] text-faint">
        Copy these off LinkedIn's own analytics. A post that genuinely got nothing is worth
        recording as zeros — that is a real result.
      </p>
    </div>
  );
}

function defaultSlot(): string {
  const when = new Date(Date.now() + 24 * 60 * 60 * 1000);
  when.setMinutes(0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T${pad(when.getHours())}:${pad(when.getMinutes())}`;
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
