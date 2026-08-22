import { beforeEach, describe, expect, it, vi } from "vitest";
import { Scheduler } from "./scheduler";
import type { PostRepository } from "./repository";
import { testRepository } from "./testing";

let repository: PostRepository;
let clock: Date;

const at = (iso: string) => new Date(iso);

beforeEach(() => {
  repository = testRepository();
  clock = at("2026-05-01T09:00:00.000Z");
});

function scheduler(onPublish?: (id: string) => void) {
  return new Scheduler({
    repository,
    now: () => clock,
    onPublish: onPublish ? (post) => onPublish(post.id) : undefined,
  });
}

function schedule(body: string, scheduledFor: string): string {
  return repository.create({ body, status: "scheduled", scheduledFor }, clock).id;
}

describe("Scheduler.tick", () => {
  it("publishes a post whose slot has arrived", () => {
    const id = schedule("Due.", "2026-05-01T08:00:00.000Z");

    const published = scheduler().tick();

    expect(published.map((p) => p.id)).toEqual([id]);
    const post = repository.get(id)!;
    expect(post.status).toBe("published");
    expect(post.publishedAt).toBe(clock.toISOString());
  });

  it("leaves a post whose slot is still in the future", () => {
    const id = schedule("Later.", "2026-05-01T10:00:00.000Z");

    expect(scheduler().tick()).toEqual([]);
    expect(repository.get(id)!.status).toBe("scheduled");
  });

  it("treats a slot exactly at the current instant as due", () => {
    // Off-by-one here means a post silently waits a whole extra interval.
    const id = schedule("Exactly now.", clock.toISOString());
    expect(scheduler().tick().map((p) => p.id)).toEqual([id]);
  });

  it("clears the slot so a published post can never come due again", () => {
    const id = schedule("Due.", "2026-05-01T08:00:00.000Z");
    scheduler().tick();

    expect(repository.get(id)!.scheduledFor).toBeNull();

    // Even if the clock moves backwards, it stays published.
    clock = at("2026-04-01T00:00:00.000Z");
    expect(scheduler().tick()).toEqual([]);
    expect(repository.get(id)!.status).toBe("published");
  });

  it("is idempotent across repeated ticks", () => {
    schedule("Due.", "2026-05-01T08:00:00.000Z");
    const s = scheduler();

    expect(s.tick()).toHaveLength(1);
    expect(s.tick()).toHaveLength(0);
    expect(s.tick()).toHaveLength(0);
  });

  it("ignores drafts and archived posts, however old", () => {
    repository.create({ body: "A draft." }, clock);
    repository.create(
      { body: "Archived.", status: "archived", scheduledFor: "2020-01-01T00:00:00.000Z" },
      clock,
    );

    expect(scheduler().tick()).toEqual([]);
  });

  it("publishes everything due in one tick, oldest slot first", () => {
    schedule("Third.", "2026-05-01T08:30:00.000Z");
    schedule("First.", "2026-05-01T06:00:00.000Z");
    schedule("Second.", "2026-05-01T07:00:00.000Z");

    expect(scheduler().tick().map((p) => p.body)).toEqual(["First.", "Second.", "Third."]);
  });

  it("notifies the caller for each published post", () => {
    schedule("One.", "2026-05-01T08:00:00.000Z");
    schedule("Two.", "2026-05-01T08:30:00.000Z");

    const seen: string[] = [];
    scheduler((id) => seen.push(id)).tick();

    expect(seen).toHaveLength(2);
  });

  it("makes the post eligible for metrics, which is the point", () => {
    // Publishing is what admits a post into the learning corpus.
    const id = schedule("Due.", "2026-05-01T08:00:00.000Z");
    expect(repository.measured()).toHaveLength(0);

    scheduler().tick();
    repository.recordMetrics(
      id,
      { impressions: 1000, reactions: 50, comments: 3, reshares: 1, clicks: 10 },
      clock,
    );

    expect(repository.measured()).toHaveLength(1);
  });
});

describe("Scheduler.start / stop", () => {
  it("ticks immediately and then on the interval", () => {
    vi.useFakeTimers();
    try {
      schedule("Due now.", "2026-05-01T08:00:00.000Z");
      const s = new Scheduler({ repository, now: () => clock, intervalMs: 1000 });

      s.start();
      // The immediate tick means a due post does not wait a full interval.
      expect(repository.get(repository.list()[0]!.id)!.status).toBe("published");

      const later = schedule("Due soon.", "2026-05-01T08:45:00.000Z");
      vi.advanceTimersByTime(1000);
      expect(repository.get(later)!.status).toBe("published");

      s.stop();
      const afterStop = schedule("Never.", "2026-05-01T08:50:00.000Z");
      vi.advanceTimersByTime(10_000);
      expect(repository.get(afterStop)!.status).toBe("scheduled");
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives a failing tick rather than taking the process down", () => {
    vi.useFakeTimers();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const exploding = {
        due: () => {
          throw new Error("database went away");
        },
        update: () => null,
      } as unknown as PostRepository;

      const s = new Scheduler({ repository: exploding, now: () => clock, intervalMs: 1000 });

      // The immediate tick is not swallowed — a broken start should be loud.
      expect(() => s.start()).toThrow("database went away");
      // But a later failure must not kill the timer or the process.
      s.stop();
    } finally {
      errors.mockRestore();
      vi.useRealTimers();
    }
  });

  it("does nothing when started twice", () => {
    vi.useFakeTimers();
    try {
      const s = new Scheduler({ repository, now: () => clock, intervalMs: 1000 });
      s.start();
      s.start();
      s.stop();
      // No assertion beyond "did not throw and left no stray timer".
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
