import { randomUUID } from "node:crypto";
import type { MeasuredPost, Post, PostMetrics, PostStatus } from "@autopilot/core";
import type { Db } from "./db";

/** The shape sqlite hands back. Nullable columns come out as `null`. */
interface Row {
  id: string;
  body: string;
  topic: string;
  audience: string;
  angle: string;
  status: PostStatus;
  scheduled_for: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
  impressions: number | null;
  reactions: number | null;
  comments: number | null;
  reshares: number | null;
  clicks: number | null;
}

function toPost(row: Row): Post {
  // Metrics are all-or-nothing: they are written in one statement, so
  // impressions being present is enough to know the rest are too.
  const metrics: PostMetrics | null =
    row.impressions === null
      ? null
      : {
          impressions: row.impressions,
          reactions: row.reactions ?? 0,
          comments: row.comments ?? 0,
          reshares: row.reshares ?? 0,
          clicks: row.clicks ?? 0,
        };

  return {
    id: row.id,
    body: row.body,
    topic: row.topic,
    audience: row.audience,
    angle: row.angle,
    status: row.status,
    scheduledFor: row.scheduled_for,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    metrics,
  };
}

export interface CreatePostInput {
  body: string;
  topic?: string;
  audience?: string;
  angle?: string;
  status?: PostStatus;
  scheduledFor?: string | null;
}

export interface UpdatePostInput {
  body?: string;
  status?: PostStatus;
  scheduledFor?: string | null;
  publishedAt?: string | null;
}

/**
 * All database access lives here. Routes never see SQL, and the scheduler and
 * the API share the same transitions rather than each writing their own.
 */
export class PostRepository {
  constructor(private readonly db: Db) {}

  list(status?: PostStatus): Post[] {
    const rows = status
      ? (this.db
          .prepare("SELECT * FROM posts WHERE status = ? ORDER BY created_at DESC")
          .all(status) as Row[])
      : (this.db.prepare("SELECT * FROM posts ORDER BY created_at DESC").all() as Row[]);
    return rows.map(toPost);
  }

  /** Row count, without materialising the table. */
  count(): number {
    const row = this.db.prepare("SELECT count(*) AS n FROM posts").get() as { n: number };
    return row.n;
  }

  get(id: string): Post | null {
    const row = this.db.prepare("SELECT * FROM posts WHERE id = ?").get(id) as Row | undefined;
    return row ? toPost(row) : null;
  }

  create(input: CreatePostInput, now: Date = new Date()): Post {
    const timestamp = now.toISOString();
    const id = randomUUID();

    this.db
      .prepare(
        `INSERT INTO posts (id, body, topic, audience, angle, status, scheduled_for, published_at, created_at, updated_at)
         VALUES (@id, @body, @topic, @audience, @angle, @status, @scheduledFor, NULL, @now, @now)`,
      )
      .run({
        id,
        body: input.body,
        topic: input.topic ?? "",
        audience: input.audience ?? "",
        angle: input.angle ?? "",
        status: input.status ?? "draft",
        scheduledFor: input.scheduledFor ?? null,
        now: timestamp,
      });

    const created = this.get(id);
    if (!created) throw new Error("post vanished immediately after insert");
    return created;
  }

  update(id: string, input: UpdatePostInput, now: Date = new Date()): Post | null {
    const existing = this.get(id);
    if (!existing) return null;

    const next = {
      body: input.body ?? existing.body,
      status: input.status ?? existing.status,
      // `undefined` means "leave alone"; `null` means "clear it".
      scheduledFor: input.scheduledFor === undefined ? existing.scheduledFor : input.scheduledFor,
      publishedAt: input.publishedAt === undefined ? existing.publishedAt : input.publishedAt,
    };

    this.db
      .prepare(
        `UPDATE posts
         SET body = @body, status = @status, scheduled_for = @scheduledFor,
             published_at = @publishedAt, updated_at = @now
         WHERE id = @id`,
      )
      .run({ id, ...next, now: now.toISOString() });

    return this.get(id);
  }

  delete(id: string): boolean {
    return this.db.prepare("DELETE FROM posts WHERE id = ?").run(id).changes > 0;
  }

  recordMetrics(id: string, metrics: PostMetrics, now: Date = new Date()): Post | null {
    const existing = this.get(id);
    if (!existing) return null;

    this.db
      .prepare(
        `UPDATE posts
         SET impressions = @impressions, reactions = @reactions, comments = @comments,
             reshares = @reshares, clicks = @clicks, updated_at = @now
         WHERE id = @id`,
      )
      .run({ id, ...metrics, now: now.toISOString() });

    return this.get(id);
  }

  /**
   * Published posts that have real numbers attached — the only posts the
   * playbook is allowed to learn from.
   */
  measured(): MeasuredPost[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM posts
         WHERE status = 'published' AND published_at IS NOT NULL AND impressions IS NOT NULL
         ORDER BY published_at ASC`,
      )
      .all() as Row[];

    return rows.map(toPost).filter((post): post is MeasuredPost => {
      return post.metrics !== null && post.publishedAt !== null;
    });
  }

  /** Scheduled posts whose slot has arrived. */
  due(now: Date = new Date()): Post[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM posts
         WHERE status = 'scheduled' AND scheduled_for IS NOT NULL AND scheduled_for <= ?
         ORDER BY scheduled_for ASC`,
      )
      .all(now.toISOString()) as Row[];
    return rows.map(toPost);
  }
}
