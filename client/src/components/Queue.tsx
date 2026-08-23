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
        <SchedulePanel
          id={post.id}
          busy={busy}
          onSubmit={(when) => act(() => api.schedulePost(post.id, when))}
        />
      )}
      {panel === "metrics" && (
        <MetricsPanel
          id={post.id}
          busy={busy}
          initial={post.metrics}
          onSubmit={(metrics) => act(() => api.recordMetrics(post.id, metrics))}
        />
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-rule px-4 py-3">
        {/* Only a live post can be published. An archived post was shelved on
            purpose, and publishing it would pull it into the measured corpus
            that trains the playbook. */}
        {(post.status === "draft" || post.status === "scheduled") && (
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

        {/* A way out of the queue. Without this, cancelling a slot means
            deleting the post, since the scheduler fires regardless. */}
        {post.status === "scheduled" && (
          <button
            className="btn-quiet"
            disabled={busy}
            onClick={() => act(() => api.updatePost(post.id, { status: "draft" }))}
          >
            Take out of queue
          </button>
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

        {(post.status === "draft" || post.status === "scheduled") && (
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

function SchedulePanel({
  id,
  busy,
  onSubmit,
}: {
  id: string;
  busy: boolean;
  onSubmit: (iso: string) => void;
}) {
  const [when, setWhen] = useState(defaultSlot);
  // Ids are scoped to the post: two rows can have their panels open at once,
  // and a shared id would point every label at the first row's input.
  const slotId = `slot-${id}`;

  return (
    <div className="border-t border-rule bg-paper/40 px-4 py-3">
      <label className="field-label" htmlFor={slotId}>
        Publish at
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <input
          id={slotId}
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
  id,
  busy,
  initial,
  onSubmit,
}: {
  id: string;
  busy: boolean;
  initial: PostMetrics | null;
  onSubmit: (metrics: PostMetrics) => void;
}) {
  const [values, setValues] = useState<Record<keyof PostMetrics, string>>(() => ({
    impressions: initial ? String(initial.impressions) : "",
    reactions: initial ? String(initial.reactions) : "",
    comments: initial ? String(initial.comments) : "",
    reshares: initial ? String(initial.reshares) : "",
    clicks: initial ? String(initial.clicks) : "",
  }));

  const parsed: PostMetrics = {
    impressions: toCount(values.impressions),
    reactions: toCount(values.reactions),
    comments: toCount(values.comments),
    reshares: toCount(values.reshares),
    clicks: toCount(values.clicks),
  };

  // Impressions is the one field that must be real. A post recorded with zero
  // impressions is dropped from the corpus by `isMeasurable`, so a mistyped
  // save would remove the "no numbers recorded yet" warning while the post
  // silently never reaches the playbook — wrong in both directions at once.
  const impressionsGiven = values.impressions.trim() !== "";

  return (
    <div className="border-t border-rule bg-paper/40 px-4 py-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {FIELDS.map(({ key, label }) => (
          <div key={key}>
            <label className="field-label" htmlFor={`m-${key}-${id}`}>
              {label}
            </label>
            <input
              id={`m-${key}-${id}`}
              // Text rather than number, so pasting "1,234" straight out of
              // LinkedIn's analytics works. A number input silently discards
              // the whole value the moment it sees a separator.
              type="text"
              inputMode="numeric"
              className="field tabular"
              placeholder="0"
              value={values[key]}
              onChange={(event) => setValues({ ...values, [key]: event.target.value })}
            />
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button
          className="btn-primary"
          disabled={busy || !impressionsGiven}
          onClick={() => onSubmit(parsed)}
        >
          Save numbers
        </button>
        {!impressionsGiven && (
          <span className="font-mono text-[11px] text-faint">Impressions is required</span>
        )}
      </div>

      <p className="mt-2 font-mono text-[11px] text-faint">
        Copy these off LinkedIn&rsquo;s own analytics. A post that genuinely got nothing is worth
        recording as zeros &mdash; that is a real result.
      </p>
    </div>
  );
}

/** Digits only, so "1,234" and "1 234" both read as 1234. */
function toCount(value: string): number {
  const digits = value.replace(/[^\d]/g, "");
  return digits === "" ? 0 : Number(digits);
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
