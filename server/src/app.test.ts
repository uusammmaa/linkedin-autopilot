import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "./app";
import { GeneratorError } from "./generator";
import type { PostRepository } from "./repository";
import { FakeGenerator, testRepository } from "./testing";

let repository: PostRepository;
let generator: FakeGenerator;
let app: Express;
let clock: Date;

beforeEach(() => {
  repository = testRepository();
  generator = new FakeGenerator();
  clock = new Date("2026-05-01T09:00:00.000Z");
  app = createApp({ repository, generator, now: () => clock });
});

/** Publishes a post with the given text and metrics, the way the API would. */
async function publishWithMetrics(
  body: string,
  metrics: { impressions: number; reactions: number },
): Promise<string> {
  const created = await request(app).post("/api/posts").send({ body }).expect(201);
  const id = created.body.post.id as string;

  await request(app).post(`/api/posts/${id}/publish`).expect(200);
  await request(app)
    .put(`/api/posts/${id}/metrics`)
    .send({ comments: 0, reshares: 0, clicks: 0, ...metrics })
    .expect(200);

  return id;
}

describe("GET /api/health", () => {
  it("reports ok and the post count", async () => {
    const response = await request(app).get("/api/health").expect(200);
    expect(response.body).toEqual({ status: "ok", posts: 0 });
  });
});

describe("posts", () => {
  it("creates, reads, updates and deletes", async () => {
    const created = await request(app)
      .post("/api/posts")
      .send({ body: "First draft.", topic: "hiring" })
      .expect(201);

    const id = created.body.post.id as string;
    expect(created.body.post.status).toBe("draft");
    expect(created.body.post.topic).toBe("hiring");

    await request(app).get(`/api/posts/${id}`).expect(200);

    const patched = await request(app)
      .patch(`/api/posts/${id}`)
      .send({ body: "Second draft." })
      .expect(200);
    expect(patched.body.post.body).toBe("Second draft.");

    await request(app).delete(`/api/posts/${id}`).expect(204);
    await request(app).get(`/api/posts/${id}`).expect(404);
  });

  it("filters by status and rejects an unknown one", async () => {
    await request(app).post("/api/posts").send({ body: "A draft." }).expect(201);
    await publishWithMetrics("A published post.", { impressions: 100, reactions: 5 });

    const drafts = await request(app).get("/api/posts?status=draft").expect(200);
    expect(drafts.body.posts).toHaveLength(1);

    await request(app).get("/api/posts?status=nonsense").expect(400);
  });

  it("rejects an empty body rather than storing it", async () => {
    const response = await request(app).post("/api/posts").send({ body: "" }).expect(400);
    expect(response.body.error).toContain("body");
  });

  it("returns 404 for every operation on a post that does not exist", async () => {
    await request(app).get("/api/posts/missing").expect(404);
    await request(app).patch("/api/posts/missing").send({ body: "x" }).expect(404);
    await request(app).delete("/api/posts/missing").expect(404);
    await request(app).post("/api/posts/missing/publish").expect(404);
  });
});

describe("scheduling", () => {
  it("moves a draft into the queue", async () => {
    const created = await request(app).post("/api/posts").send({ body: "Queued." }).expect(201);
    const id = created.body.post.id as string;

    const scheduled = await request(app)
      .post(`/api/posts/${id}/schedule`)
      .send({ scheduledFor: "2026-05-02T08:00:00.000Z" })
      .expect(200);

    expect(scheduled.body.post.status).toBe("scheduled");
    expect(scheduled.body.post.scheduledFor).toBe("2026-05-02T08:00:00.000Z");
  });

  it("rejects a timestamp that is not ISO 8601", async () => {
    const created = await request(app).post("/api/posts").send({ body: "Queued." }).expect(201);
    await request(app)
      .post(`/api/posts/${created.body.post.id}/schedule`)
      .send({ scheduledFor: "next tuesday" })
      .expect(400);
  });

  it("refuses to reschedule or republish something already published", async () => {
    const id = await publishWithMetrics("Out already.", { impressions: 10, reactions: 1 });

    await request(app)
      .post(`/api/posts/${id}/schedule`)
      .send({ scheduledFor: "2026-06-01T08:00:00.000Z" })
      .expect(409);
    await request(app).post(`/api/posts/${id}/publish`).expect(409);
  });

  it("stamps the publish time from the injected clock and clears the slot", async () => {
    const created = await request(app).post("/api/posts").send({ body: "Now." }).expect(201);
    const id = created.body.post.id as string;
    await request(app)
      .post(`/api/posts/${id}/schedule`)
      .send({ scheduledFor: "2026-05-02T08:00:00.000Z" })
      .expect(200);

    const published = await request(app).post(`/api/posts/${id}/publish`).expect(200);
    expect(published.body.post.publishedAt).toBe(clock.toISOString());
    expect(published.body.post.scheduledFor).toBeNull();
  });
});

describe("metrics", () => {
  it("records numbers against a published post", async () => {
    const created = await request(app).post("/api/posts").send({ body: "Live." }).expect(201);
    const id = created.body.post.id as string;
    await request(app).post(`/api/posts/${id}/publish`).expect(200);

    const response = await request(app)
      .put(`/api/posts/${id}/metrics`)
      .send({ impressions: 4200, reactions: 88, comments: 12, reshares: 4, clicks: 30 })
      .expect(200);

    expect(response.body.post.metrics).toEqual({
      impressions: 4200,
      reactions: 88,
      comments: 12,
      reshares: 4,
      clicks: 30,
    });
  });

  it("refuses metrics for a post that was never published", async () => {
    // Learning from a post that never went out would poison the playbook with
    // numbers that describe nothing.
    const created = await request(app).post("/api/posts").send({ body: "Draft." }).expect(201);
    const response = await request(app)
      .put(`/api/posts/${created.body.post.id}/metrics`)
      .send({ impressions: 100, reactions: 5, comments: 0, reshares: 0, clicks: 0 })
      .expect(409);

    expect(response.body.error).toContain("published");
  });

  it("rejects negative and non-integer counters", async () => {
    const id = await publishWithMetrics("Live.", { impressions: 10, reactions: 1 });

    await request(app)
      .put(`/api/posts/${id}/metrics`)
      .send({ impressions: -1, reactions: 0, comments: 0, reshares: 0, clicks: 0 })
      .expect(400);
    await request(app)
      .put(`/api/posts/${id}/metrics`)
      .send({ impressions: 1.5, reactions: 0, comments: 0, reshares: 0, clicks: 0 })
      .expect(400);
  });
});

describe("drafting", () => {
  it("returns variants with a local prediction attached", async () => {
    const response = await request(app)
      .post("/api/drafts")
      .send({ topic: "staging", audience: "CTOs", angle: "delete it", variants: 2 })
      .expect(200);

    expect(response.body.variants).toHaveLength(2);
    for (const variant of response.body.variants) {
      expect(typeof variant.body).toBe("string");
      expect(variant.predictedIndex).toBeGreaterThanOrEqual(0);
      expect(variant.predictedIndex).toBeLessThanOrEqual(100);
      expect(variant.features).toHaveProperty("hook_question");
    }
  });

  it("validates the brief", async () => {
    await request(app).post("/api/drafts").send({ topic: "only a topic" }).expect(400);
    await request(app)
      .post("/api/drafts")
      .send({ topic: "t", audience: "a", angle: "g", variants: 99 })
      .expect(400);
  });

  it("surfaces the generator's own status code rather than a blanket 500", async () => {
    generator.failWith = new GeneratorError("rate limited", 429);
    await request(app)
      .post("/api/drafts")
      .send({ topic: "t", audience: "a", angle: "g" })
      .expect(429);
  });

  it("critiques a draft and pairs it with the local prediction", async () => {
    const response = await request(app)
      .post("/api/critique")
      .send({ body: "Why did we delete staging?" })
      .expect(200);

    expect(response.body.critique.verdict).toBe("ship");
    expect(response.body.features.hook_question).toBe(1);
    expect(response.body.predictedIndex).toBeGreaterThanOrEqual(0);
  });
});

describe("the loop closes end to end", () => {
  // The integration-level version of the property the core tests pin down:
  // recording real metrics must change what the generator is asked to write.
  it("feeds recorded metrics into the playbook handed to the generator", async () => {
    // Cold start: nothing measured, so no guidance exists.
    await request(app)
      .post("/api/drafts")
      .send({ topic: "t", audience: "a", angle: "g" })
      .expect(200);
    expect(generator.draftCalls[0]!.playbook.sampleSize).toBe(0);

    // Publish a run of posts where question hooks clearly did better.
    for (let i = 0; i < 6; i++) {
      await publishWithMetrics(`Why does ${i} break?`, { impressions: 1000, reactions: 200 });
      await publishWithMetrics(`Here is how ${i} breaks.`, { impressions: 1000, reactions: 5 });
    }

    await request(app)
      .post("/api/drafts")
      .send({ topic: "t", audience: "a", angle: "g" })
      .expect(200);

    const playbook = generator.draftCalls[1]!.playbook;
    expect(playbook.sampleSize).toBe(12);
    expect(playbook.provisional).toBe(false);

    const hook = playbook.entries.find((e) => e.feature === "hook_question")!;
    expect(hook.adjustedLift).toBeGreaterThan(5);
    expect(hook.withMean).toBeGreaterThan(hook.withoutMean);
  });

  it("excludes unpublished and unmeasured posts from what it learns", async () => {
    await request(app).post("/api/posts").send({ body: "Why? A draft." }).expect(201);

    const published = await request(app)
      .post("/api/posts")
      .send({ body: "Why? Published but unmeasured." })
      .expect(201);
    await request(app).post(`/api/posts/${published.body.post.id}/publish`).expect(200);

    const response = await request(app).get("/api/playbook").expect(200);
    expect(response.body.playbook.sampleSize).toBe(0);
  });
});

describe("GET /api/analytics", () => {
  it("summarises an empty corpus without dividing by zero", async () => {
    const response = await request(app).get("/api/analytics").expect(200);
    expect(response.body.summary).toEqual({
      measured: 0,
      bestIndex: null,
      worstIndex: null,
      totalImpressions: 0,
    });
  });

  it("scores measured posts against each other", async () => {
    await publishWithMetrics("Best post.", { impressions: 1000, reactions: 300 });
    await publishWithMetrics("Middling post.", { impressions: 1000, reactions: 40 });
    await publishWithMetrics("Worst post.", { impressions: 1000, reactions: 2 });

    const response = await request(app).get("/api/analytics").expect(200);
    expect(response.body.summary.measured).toBe(3);
    expect(response.body.summary.totalImpressions).toBe(3000);
    expect(response.body.summary.bestIndex).toBeGreaterThan(response.body.summary.worstIndex);
  });
});

describe("unknown routes", () => {
  it("returns a JSON 404, not an HTML error page", async () => {
    const response = await request(app).get("/api/nope").expect(404);
    expect(response.body).toEqual({ error: "not found" });
  });
});
