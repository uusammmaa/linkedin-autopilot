import type { Post } from "@autopilot/core";
import type { PostRepository } from "./repository";

export interface SchedulerOptions {
  repository: PostRepository;
  intervalMs?: number;
  now?: () => Date;
  /** Called after each post is advanced. Used for logging and by tests. */
  onPublish?: (post: Post) => void;
}

/**
 * Advances scheduled posts to published when their slot arrives.
 *
 * Worth being explicit about what "published" means here: LinkedIn does not
 * offer post-creation access to ordinary applications, so this does not push
 * anything to LinkedIn. It flips the post's own state and stamps the time, so
 * the queue drains on schedule and the post becomes eligible to have real
 * metrics recorded against it. The actual posting is a copy and a paste.
 */
export class Scheduler {
  private timer: NodeJS.Timeout | null = null;
  private readonly repository: PostRepository;
  private readonly intervalMs: number;
  private readonly now: () => Date;
  private readonly onPublish: (post: Post) => void;

  constructor(options: SchedulerOptions) {
    this.repository = options.repository;
    this.intervalMs = options.intervalMs ?? 30_000;
    this.now = options.now ?? (() => new Date());
    this.onPublish = options.onPublish ?? (() => {});
  }

  /**
   * Publishes everything currently due and returns what changed. Separate
   * from `start` so tests can drive it a tick at a time instead of waiting on
   * a real timer.
   */
  tick(): Post[] {
    const timestamp = this.now();
    const published: Post[] = [];

    for (const due of this.repository.due(timestamp)) {
      const updated = this.repository.update(
        due.id,
        {
          status: "published",
          publishedAt: timestamp.toISOString(),
          // Clearing the slot keeps a published post out of `due()` forever,
          // even if the clock moves backwards.
          scheduledFor: null,
        },
        timestamp,
      );
      if (updated) {
        published.push(updated);
        this.onPublish(updated);
      }
    }

    return published;
  }

  start(): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch (error) {
        // A failed tick must not take the process down; the next one retries.
        console.error("scheduler tick failed", error);
      }
    }, this.intervalMs);
    // Do not hold the event loop open on this timer alone.
    this.timer.unref?.();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
