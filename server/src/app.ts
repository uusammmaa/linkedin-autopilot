import express, { type NextFunction, type Request, type Response } from "express";
import cors from "cors";
import { z } from "zod";
import {
  BriefSchema,
  MetricsSchema,
  buildPlaybook,
  extractFeatures,
  findFabricatedNumbers,
  predictIndex,
  scoreCorpus,
  type Playbook,
  type PostStatus,
} from "@autopilot/core";
import type { PostRepository } from "./repository";
import { GeneratorError, type Generator } from "./generator";

export interface AppDeps {
  repository: PostRepository;
  generator: Generator;
  /**
   * Origin the browser client is served from. Anything else is refused.
   * This matters more than it looks: the API is unauthenticated and runs on
   * localhost, so a permissive `Access-Control-Allow-Origin: *` would let any
   * page the user happens to be visiting read, edit and delete their posts.
   */
  corsOrigin?: string;
  /** Injected so scheduling and publishing are testable without waiting. */
  now?: () => Date;
}

/** Thrown by handlers; turned into a JSON response by the error middleware. */
class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const StatusSchema = z.enum(["draft", "scheduled", "published", "archived"]);

const ScheduleSchema = z.object({
  scheduledFor: z.iso.datetime({ message: "scheduledFor must be an ISO 8601 timestamp" }),
});

/**
 * PATCH may only move a post between the two states that carry no side
 * effects. `published` and `scheduled` both have invariants attached -- a
 * publish timestamp, a slot -- and setting them here would skip both.
 *
 * That failure was silent, which is what made it worth closing: a post
 * PATCHed to `published` got no `published_at`, so it passed the status check
 * on the metrics route and accepted real numbers, while `measured()` filtered
 * it out for having no timestamp. The metrics were stored and never learned
 * from, and nothing anywhere reported a problem.
 */
const EditableStatusSchema = z.enum(["draft", "archived"], {
  message: "use /schedule or /publish to change a post's lifecycle state",
});

const UpdatePostSchema = z
  .object({
    body: z.string().min(1).optional(),
    status: EditableStatusSchema.optional(),
  })
  .refine((value) => value.body !== undefined || value.status !== undefined, {
    message: "provide at least one of body or status",
  });

const CritiqueRequestSchema = z.object({ body: z.string().min(1, "body is required") });

const CreatePostSchema = z.object({
  body: z.string().min(1, "body is required"),
  topic: z.string().optional(),
  audience: z.string().optional(),
  angle: z.string().optional(),
});

/**
 * Express types `params` as an index signature, which `noUncheckedIndexedAccess`
 * widens to `string | undefined`. The route pattern guarantees it is there, so
 * this narrows once rather than asserting at every call site.
 */
function param(req: Request, name: string): string {
  const value = req.params[name];
  if (value === undefined) throw new HttpError(400, `missing ${name}`);
  return value;
}

/** Wraps an async handler so a rejected promise reaches the error middleware. */
function handle(
  fn: (req: Request, res: Response) => Promise<void> | void,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ");
    throw new HttpError(400, detail);
  }
  return result.data;
}

export function createApp(deps: AppDeps): express.Express {
  const { repository, generator } = deps;
  const now = deps.now ?? (() => new Date());

  /**
   * The playbook is derived, never stored. Recomputing it costs a table scan
   * over published posts and removes any chance of it drifting out of sync
   * with the metrics it claims to summarise.
   */
  const currentPlaybook = (): Playbook => buildPlaybook(scoreCorpus(repository.measured()), now());

  const app = express();
  app.use(cors({ origin: deps.corsOrigin ?? "http://localhost:5173" }));
  app.use(express.json({ limit: "1mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", posts: repository.count() });
  });

  // ---- Drafting and critique -------------------------------------------

  app.post(
    "/api/drafts",
    handle(async (req, res) => {
      const brief = parseBody(BriefSchema, req.body);
      const playbook = currentPlaybook();
      const response = await generator.draft(brief, playbook);

      // Each variant carries the local prediction alongside the model's text,
      // so the UI can show what the measured playbook expects before anyone
      // spends a second model call on a critique.
      //
      // It also carries any numeric claim that cannot be traced back to the
      // brief. The prompt tells the model not to invent figures and mostly it
      // obeys, but "mostly" is not good enough for a sentence that publishes
      // under the author's name, so the last check is deterministic.
      res.json({
        variants: response.variants.map((variant) => ({
          ...variant,
          features: extractFeatures(variant.body),
          predictedIndex: predictIndex(extractFeatures(variant.body), playbook),
          fabricationFlags: findFabricatedNumbers(variant.body, brief),
        })),
        playbook,
      });
    }),
  );

  app.post(
    "/api/critique",
    handle(async (req, res) => {
      const { body } = parseBody(CritiqueRequestSchema, req.body);
      const playbook = currentPlaybook();
      const critique = await generator.critique(body, playbook);

      res.json({
        critique,
        features: extractFeatures(body),
        predictedIndex: predictIndex(extractFeatures(body), playbook),
      });
    }),
  );

  // ---- Posts -----------------------------------------------------------

  app.get(
    "/api/posts",
    handle((req, res) => {
      const raw = req.query.status;
      let status: PostStatus | undefined;
      if (typeof raw === "string") {
        const parsed = StatusSchema.safeParse(raw);
        if (!parsed.success) throw new HttpError(400, `unknown status: ${raw}`);
        status = parsed.data;
      }
      res.json({ posts: repository.list(status) });
    }),
  );

  app.post(
    "/api/posts",
    handle((req, res) => {
      const input = parseBody(CreatePostSchema, req.body);
      res.status(201).json({ post: repository.create(input, now()) });
    }),
  );

  app.get(
    "/api/posts/:id",
    handle((req, res) => {
      const post = repository.get(param(req, "id"));
      if (!post) throw new HttpError(404, "post not found");
      res.json({ post });
    }),
  );

  app.patch(
    "/api/posts/:id",
    handle((req, res) => {
      const input = parseBody(UpdatePostSchema, req.body);

      // Neither draft nor archived has a slot, so moving into either releases
      // one. Otherwise a post taken out of the queue keeps a stale timestamp
      // that the UI still displays.
      const releaseSlot = input.status !== undefined ? { scheduledFor: null } : {};

      const post = repository.update(param(req, "id"), { ...input, ...releaseSlot }, now());
      if (!post) throw new HttpError(404, "post not found");
      res.json({ post });
    }),
  );

  app.delete(
    "/api/posts/:id",
    handle((req, res) => {
      if (!repository.delete(param(req, "id"))) throw new HttpError(404, "post not found");
      res.status(204).end();
    }),
  );

  app.post(
    "/api/posts/:id/schedule",
    handle((req, res) => {
      const { scheduledFor } = parseBody(ScheduleSchema, req.body);
      const id = param(req, "id");
      const existing = repository.get(id);
      if (!existing) throw new HttpError(404, "post not found");
      if (existing.status === "published") {
        throw new HttpError(409, "post has already been published");
      }
      if (existing.status === "archived") {
        throw new HttpError(409, "restore the post before scheduling it");
      }

      const post = repository.update(id, { status: "scheduled", scheduledFor }, now());
      res.json({ post });
    }),
  );

  app.post(
    "/api/posts/:id/publish",
    handle((req, res) => {
      const id = param(req, "id");
      const existing = repository.get(id);
      if (!existing) throw new HttpError(404, "post not found");
      if (existing.status === "published") {
        throw new HttpError(409, "post has already been published");
      }
      // Archived means deliberately shelved. Publishing one would pull it into
      // the measured corpus that trains the playbook, so restore it first.
      if (existing.status === "archived") {
        throw new HttpError(409, "restore the post before publishing it");
      }

      const timestamp = now();
      const post = repository.update(
        id,
        { status: "published", publishedAt: timestamp.toISOString(), scheduledFor: null },
        timestamp,
      );
      res.json({ post });
    }),
  );

  app.put(
    "/api/posts/:id/metrics",
    handle((req, res) => {
      const metrics = parseBody(MetricsSchema, req.body);
      const id = param(req, "id");
      const existing = repository.get(id);
      if (!existing) throw new HttpError(404, "post not found");
      if (existing.status !== "published") {
        // Learning from a post that never went out would poison the playbook
        // with numbers that describe nothing.
        throw new HttpError(409, "metrics can only be recorded against a published post");
      }

      res.json({ post: repository.recordMetrics(id, metrics, now()) });
    }),
  );

  // ---- Learning --------------------------------------------------------

  app.get("/api/playbook", (_req, res) => {
    res.json({ playbook: currentPlaybook() });
  });

  app.get("/api/analytics", (_req, res) => {
    const scored = scoreCorpus(repository.measured());
    const playbook = buildPlaybook(scored, now());
    const indices = scored.map((post) => post.index);

    res.json({
      playbook,
      posts: scored.map(({ id, body, index, rate, z, metrics }) => ({
        id,
        body,
        index,
        rate,
        z,
        metrics,
      })),
      summary: {
        measured: scored.length,
        bestIndex: indices.length > 0 ? Math.max(...indices) : null,
        worstIndex: indices.length > 0 ? Math.min(...indices) : null,
        totalImpressions: scored.reduce((sum, post) => sum + post.metrics.impressions, 0),
      },
    });
  });

  // ---- Errors ----------------------------------------------------------

  app.use((_req, res) => {
    res.status(404).json({ error: "not found" });
  });

  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    if (error instanceof GeneratorError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    // express.json() throws errors that already carry a status and are safe
    // to surface -- malformed JSON is 400, an oversized body is 413. Reporting
    // those as 500 tells the caller the server broke when in fact they did.
    const status = (error as { status?: unknown; expose?: unknown }).status;
    if (typeof status === "number" && status >= 400 && status < 500) {
      res.status(status).json({
        error: error instanceof Error ? error.message : "bad request",
      });
      return;
    }

    console.error("unhandled error", error);
    res.status(500).json({ error: "internal error" });
  });

  return app;
}
