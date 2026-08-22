import { beforeEach, describe, expect, it } from "vitest";
import { migrate, openDatabase } from "./db";
import type { PostRepository } from "./repository";
import { testRepository } from "./testing";

let repository: PostRepository;
const clock = new Date("2026-05-01T09:00:00.000Z");

beforeEach(() => {
  repository = testRepository();
});

describe("migrations", () => {
  it("are idempotent, so a restart is not a schema change", () => {
    const db = openDatabase(":memory:");
    expect(() => {
      migrate(db);
      migrate(db);
    }).not.toThrow();
    expect(db.pragma("user_version", { simple: true })).toBeGreaterThan(0);
  });

  it("refuse a status the domain does not define", () => {
    const db = openDatabase(":memory:");
    expect(() =>
      db
        .prepare(
          `INSERT INTO posts (id, body, status, created_at, updated_at)
           VALUES ('x', 'b', 'wat', 'now', 'now')`,
        )
        .run(),
    ).toThrow(/CHECK constraint/i);
  });
});

describe("create and read", () => {
  it("defaults a new post to draft with no metrics", () => {
    const post = repository.create({ body: "Draft." }, clock);

    expect(post.status).toBe("draft");
    expect(post.metrics).toBeNull();
    expect(post.publishedAt).toBeNull();
    expect(post.createdAt).toBe(clock.toISOString());
  });

  it("returns null for an id that does not exist", () => {
    expect(repository.get("nope")).toBeNull();
  });

  it("lists newest first", () => {
    repository.create({ body: "Older." }, new Date("2026-05-01T08:00:00.000Z"));
    repository.create({ body: "Newer." }, new Date("2026-05-01T10:00:00.000Z"));

    expect(repository.list().map((p) => p.body)).toEqual(["Newer.", "Older."]);
  });
});

describe("update", () => {
  it("distinguishes 'leave alone' from 'clear it'", () => {
    // undefined means untouched; null means explicitly cleared. Collapsing the
    // two would make it impossible to edit a scheduled post's text without
    // also wiping its slot.
    const post = repository.create(
      { body: "Queued.", status: "scheduled", scheduledFor: "2026-06-01T08:00:00.000Z" },
      clock,
    );

    const edited = repository.update(post.id, { body: "Edited." }, clock)!;
    expect(edited.scheduledFor).toBe("2026-06-01T08:00:00.000Z");

    const cleared = repository.update(post.id, { scheduledFor: null }, clock)!;
    expect(cleared.scheduledFor).toBeNull();
  });

  it("returns null rather than creating a post that was not there", () => {
    expect(repository.update("nope", { body: "x" }, clock)).toBeNull();
  });

  it("advances updatedAt but not createdAt", () => {
    const post = repository.create({ body: "One." }, clock);
    const later = new Date("2026-05-02T09:00:00.000Z");
    const updated = repository.update(post.id, { body: "Two." }, later)!;

    expect(updated.createdAt).toBe(clock.toISOString());
    expect(updated.updatedAt).toBe(later.toISOString());
  });
});

describe("metrics", () => {
  it("round-trips every counter", () => {
    const post = repository.create({ body: "Live." }, clock);
    const metrics = { impressions: 4200, reactions: 88, comments: 12, reshares: 4, clicks: 30 };

    expect(repository.recordMetrics(post.id, metrics, clock)!.metrics).toEqual(metrics);
  });

  it("treats all-zero metrics as recorded, not as absent", () => {
    // A post that genuinely got nothing is a real data point, and one the
    // playbook needs. It must not read as "not yet measured".
    const post = repository.create({ body: "Flopped." }, clock);
    repository.update(post.id, { status: "published", publishedAt: clock.toISOString() }, clock);
    repository.recordMetrics(
      post.id,
      { impressions: 0, reactions: 0, comments: 0, reshares: 0, clicks: 0 },
      clock,
    );

    expect(repository.get(post.id)!.metrics).not.toBeNull();
    expect(repository.measured()).toHaveLength(1);
  });
});

describe("measured", () => {
  function publish(body: string, withMetrics: boolean) {
    const post = repository.create({ body }, clock);
    repository.update(post.id, { status: "published", publishedAt: clock.toISOString() }, clock);
    if (withMetrics) {
      repository.recordMetrics(
        post.id,
        { impressions: 100, reactions: 5, comments: 0, reshares: 0, clicks: 0 },
        clock,
      );
    }
    return post.id;
  }

  it("returns only published posts that have numbers", () => {
    repository.create({ body: "Draft." }, clock);
    publish("Published, unmeasured.", false);
    const measured = publish("Published and measured.", true);

    expect(repository.measured().map((p) => p.id)).toEqual([measured]);
  });

  it("orders oldest first, so the corpus reads chronologically", () => {
    const first = repository.create({ body: "First." }, clock);
    repository.update(
      first.id,
      { status: "published", publishedAt: "2026-01-01T00:00:00.000Z" },
      clock,
    );
    repository.recordMetrics(
      first.id,
      { impressions: 10, reactions: 1, comments: 0, reshares: 0, clicks: 0 },
      clock,
    );

    const second = repository.create({ body: "Second." }, clock);
    repository.update(
      second.id,
      { status: "published", publishedAt: "2026-02-01T00:00:00.000Z" },
      clock,
    );
    repository.recordMetrics(
      second.id,
      { impressions: 10, reactions: 1, comments: 0, reshares: 0, clicks: 0 },
      clock,
    );

    expect(repository.measured().map((p) => p.body)).toEqual(["First.", "Second."]);
  });
});

describe("due", () => {
  it("returns scheduled posts at or before the given instant only", () => {
    repository.create(
      { body: "Past.", status: "scheduled", scheduledFor: "2026-05-01T08:00:00.000Z" },
      clock,
    );
    repository.create(
      { body: "Exactly now.", status: "scheduled", scheduledFor: clock.toISOString() },
      clock,
    );
    repository.create(
      { body: "Future.", status: "scheduled", scheduledFor: "2026-05-01T10:00:00.000Z" },
      clock,
    );
    repository.create({ body: "Draft with no slot." }, clock);

    expect(repository.due(clock).map((p) => p.body)).toEqual(["Past.", "Exactly now."]);
  });
});

describe("delete", () => {
  it("reports whether anything was removed", () => {
    const post = repository.create({ body: "Bye." }, clock);
    expect(repository.delete(post.id)).toBe(true);
    expect(repository.delete(post.id)).toBe(false);
  });
});
