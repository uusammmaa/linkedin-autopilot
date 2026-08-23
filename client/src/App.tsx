import { useCallback, useEffect, useRef, useState } from "react";
import type { Post } from "@autopilot/core";
import { api, ApiError, type Analytics } from "./api";
import { Compose } from "./components/Compose";
import { Queue } from "./components/Queue";
import { PlaybookView } from "./components/PlaybookView";

type Tab = "compose" | "queue" | "playbook";

const TABS: Array<{ id: Tab; label: string }> = [
  { id: "compose", label: "Compose" },
  { id: "queue", label: "Queue" },
  { id: "playbook", label: "Playbook" },
];

export function App() {
  const [tab, setTab] = useState<Tab>("compose");
  const [posts, setPosts] = useState<Post[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState<string | null>(null);

  // Refreshes come from two places at once: the poll below, and every
  // mutation. Without sequencing they can resolve out of order — a poll that
  // started before a delete can land after it and put the deleted post back on
  // screen, where clicking Delete again produces a confusing 404. Only the
  // newest request is allowed to write.
  const generation = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++generation.current;
    try {
      const [postList, stats] = await Promise.all([api.listPosts(), api.analytics()]);
      if (mine !== generation.current) return;

      setPosts(postList.posts);
      setAnalytics(stats);
      setOffline(null);
    } catch (cause) {
      if (mine !== generation.current) return;
      setOffline(cause instanceof ApiError ? cause.message : "Something went wrong.");
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // The scheduler publishes on its own, so the queue can change without anyone
  // touching the page. Poll gently rather than leaving it visibly stale.
  useEffect(() => {
    const timer = setInterval(() => void refresh(), 30_000);
    return () => clearInterval(timer);
  }, [refresh]);

  const measured = analytics?.summary.measured ?? 0;
  const queued = posts.filter((post) => post.status === "scheduled").length;

  return (
    <div className="min-h-screen">
      <header className="border-b border-rule-strong bg-card/85 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl flex-wrap items-baseline gap-x-6 gap-y-2 px-5 pt-5">
          <h1 className="font-display text-[19px] font-bold tracking-tight">
            LinkedIn Autopilot
          </h1>
          <p className="font-mono text-[11px] text-faint">
            drafts against what your posts actually did
          </p>

          <div className="ml-auto flex items-center gap-4 font-mono text-[11px] text-muted">
            <span className="tabular">
              {measured} measured
              {analytics?.playbook.provisional && measured > 0 && (
                <span className="ml-1.5 text-down">provisional</span>
              )}
            </span>
            {queued > 0 && <span className="tabular">{queued} queued</span>}
          </div>
        </div>

        <nav className="mx-auto max-w-6xl px-5" aria-label="Views">
          <ul className="-mb-px flex gap-1">
            {TABS.map(({ id, label }) => (
              <li key={id}>
                <button
                  onClick={() => setTab(id)}
                  aria-current={tab === id ? "page" : undefined}
                  className={`border-b-2 px-3 py-3 font-mono text-[12px] uppercase tracking-[0.1em] transition-colors ${
                    tab === id
                      ? "border-ink text-ink"
                      : "border-transparent text-faint hover:text-muted"
                  }`}
                >
                  {label}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      </header>

      {offline && (
        <div className="border-b border-down/30 bg-down/[0.07]">
          <p className="mx-auto max-w-6xl px-5 py-2.5 text-[13px] text-down">{offline}</p>
        </div>
      )}

      <main className="mx-auto max-w-6xl px-5 py-8">
        {tab === "compose" && (
          <Compose playbook={analytics?.playbook ?? null} onSaved={() => void refresh()} />
        )}
        {tab === "queue" && (
          <Queue posts={posts} loading={loading} onChanged={() => void refresh()} />
        )}
        {tab === "playbook" && <PlaybookView analytics={analytics} />}
      </main>

      <footer className="mx-auto max-w-6xl px-5 pb-10">
        <p className="border-t border-rule pt-4 font-mono text-[11px] leading-relaxed text-faint">
          Publishing marks the post here and drains the queue. LinkedIn does not let ordinary
          applications post on your behalf, so the posting itself is still a copy and a paste, and
          the numbers come back the same way.
        </p>
      </footer>
    </div>
  );
}
