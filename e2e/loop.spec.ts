import { expect, request, test, type Page } from "@playwright/test";

/**
 * The feedback loop, end to end, through the actual UI.
 *
 * Only the two model-backed routes are stubbed. Everything else is real: the
 * Express server, SQLite, the scheduler, the scoring model and the playbook.
 * The property under test is the one the whole product rests on and the one
 * that fails silently if it breaks — that recording real numbers changes what
 * the next draft is written against.
 */

const BRIEF = {
  topic: "we deleted our staging environment",
  audience: "engineering leaders",
  angle: "it cost more than it caught",
};

/** Replaces the model with fixed text, so a test asserts on the app, not on a sample. */
async function stubDrafts(page: Page, bodies: string[]) {
  await page.route("**/api/drafts", async (route) => {
    const sent = route.request().postDataJSON() as { topic: string };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        // The server normally decorates variants with features, a prediction
        // and fabrication flags. The route is replaced wholesale here, so the
        // stub supplies the same shape.
        variants: bodies.map((body) => ({
          body,
          hookRationale: `a hook about ${sent.topic}`,
          appliedGuidance: [],
          features: {},
          predictedIndex: 50,
          fabricationFlags: numbersNotIn(body, sent.topic),
        })),
        playbook: { entries: [], overallMean: 50, sampleSize: 0, generatedAt: "", provisional: true },
      }),
    });
  });
}

function numbersNotIn(body: string, source: string) {
  return [...new Set(body.match(/\d[\d,.]*/g) ?? [])]
    .filter((value) => !source.includes(value))
    .map((value) => ({ value, sentence: body }));
}

async function writeBrief(page: Page) {
  await page.getByLabel("Topic").fill(BRIEF.topic);
  await page.getByLabel("Audience").fill(BRIEF.audience);
  await page.getByLabel("Angle").fill(BRIEF.angle);
  await page.getByRole("button", { name: "Write drafts" }).click();
}

/**
 * Publishes the post carrying `excerpt` and records the numbers it earned.
 *
 * Addressed by its text rather than by position: posts move between sections
 * as their status changes, so "the first panel" means something different
 * before and after a publish.
 */
async function publishWithMetrics(page: Page, excerpt: string, reactions: number) {
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  const post = page.locator("li.panel").filter({ hasText: excerpt }).first();
  await post.getByRole("button", { name: "Publish now" }).click();
  await expect(post.getByRole("button", { name: "Record numbers" })).toBeVisible();

  await post.getByRole("button", { name: "Record numbers" }).click();
  await post.getByLabel("Impressions").fill("1000");
  await post.getByLabel("Reactions").fill(String(reactions));
  await post.getByLabel("Comments").fill("0");
  await post.getByLabel("Reshares").fill("0");
  await post.getByLabel("Clicks").fill("0");
  await post.getByRole("button", { name: "Save numbers" }).click();

  await expect(post.getByText(/1,000 impressions/)).toBeVisible();
}

/**
 * One server serves the whole run, so each test clears the database first.
 * Done through the public API rather than a test-only reset route — nothing
 * exists in production purely to make tests pass.
 */
test.beforeEach(async ({ page, baseURL }) => {
  const api = await request.newContext({ baseURL });
  const { posts } = (await (await api.get("/api/posts")).json()) as { posts: Array<{ id: string }> };
  for (const post of posts) await api.delete(`/api/posts/${post.id}`);
  await api.dispose();

  await page.goto("/");
});

test("starts on Compose with nothing measured", async ({ page }) => {
  await expect(page.getByRole("heading", { name: "LinkedIn Autopilot" })).toBeVisible();
  await expect(page.getByText("0 measured")).toBeVisible();
  await expect(page.getByText("Nothing drafted yet")).toBeVisible();
  await expect(page.getByText(/Nothing measured yet, so drafts are written on house style/))
    .toBeVisible();
});

test("says so plainly when no API key is configured", async ({ page }) => {
  // The e2e server runs without a key on purpose. Everything except drafting
  // must still work, and drafting must fail legibly rather than with a 500.
  await writeBrief(page);
  await expect(page.getByText(/No ANTHROPIC_API_KEY is configured/)).toBeVisible();
});

test("drafts, then saves a variant to the queue", async ({ page }) => {
  await stubDrafts(page, ["Why did we delete staging?\n\nBecause it cost more than it caught."]);
  await writeBrief(page);

  await expect(page.getByText(/Why did we delete staging\?/)).toBeVisible();
  await page.getByRole("button", { name: "Save to queue" }).click();
  await expect(page.getByRole("button", { name: "Saved to queue" })).toBeVisible();

  await page.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  await expect(page.getByText(/Why did we delete staging\?/)).toBeVisible();
});

test("warns about a number the brief never supplied", async ({ page }) => {
  // The deterministic guard, surfaced where it matters: before publishing.
  await stubDrafts(page, ["We saved $4,200 a month by deleting staging."]);
  await writeBrief(page);

  await expect(page.getByText("Check these numbers")).toBeVisible();
  await expect(page.getByText(/does not appear in your brief/)).toBeVisible();
});

test("does not warn when every number came from the brief", async ({ page }) => {
  await stubDrafts(page, ["Three things changed when we deleted our staging environment."]);
  await writeBrief(page);

  await expect(page.getByText(/Why|Three/)).toBeVisible();
  await expect(page.getByText("Check these numbers")).toBeHidden();
});

test("refuses to record numbers against a post that was never published", async ({ page }) => {
  await stubDrafts(page, ["A draft that stays a draft."]);
  await writeBrief(page);
  await page.getByRole("button", { name: "Save to queue" }).click();
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  // There is no way to reach the metrics form from a draft at all — the
  // affordance only exists once a post is published.
  const post = page.locator("li.panel").first();
  await expect(post.getByRole("button", { name: /Record numbers/ })).toBeHidden();
  await expect(post.getByRole("button", { name: "Publish now" })).toBeVisible();
});

test("publishes a queued post on its own when the slot arrives", async ({ page }) => {
  await stubDrafts(page, ["A post with a slot in the past."]);
  await writeBrief(page);
  await page.getByRole("button", { name: "Save to queue" }).click();
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  const post = page.locator("li.panel").first();
  await post.getByRole("button", { name: "Schedule" }).click();

  // A slot a minute in the past is immediately due; the scheduler ticks every
  // second in this configuration.
  const past = new Date(Date.now() - 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  await post
    .getByLabel("Publish at")
    .fill(
      `${past.getFullYear()}-${pad(past.getMonth() + 1)}-${pad(past.getDate())}T${pad(past.getHours())}:${pad(past.getMinutes())}`,
    );
  await post.getByRole("button", { name: "Queue it" }).click();
  await expect(page.getByRole("heading", { name: "Queued" })).toBeVisible();

  // No further interaction with the post: the server publishes it on its own.
  // The page polls every 30 seconds, so rather than sit through that, wait for
  // the server to have done it and then reload.
  const api = await request.newContext({ baseURL: "http://localhost:8788" });
  await expect
    .poll(
      async () => {
        const { posts } = (await (await api.get("/api/posts")).json()) as {
          posts: Array<{ status: string }>;
        };
        return posts[0]?.status;
      },
      { timeout: 20_000 },
    )
    .toBe("published");
  await api.dispose();

  await page.reload();
  await page.getByRole("button", { name: "Queue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Published" })).toBeVisible();
  await expect(page.getByText(/no numbers recorded yet/)).toBeVisible();
});

test("recorded numbers change what the next draft is written against", async ({ page }) => {
  // The one that matters. If this breaks, the app still generates and still
  // records, and the metrics quietly stop mattering.
  await expect(page.getByText(/Nothing measured yet/)).toBeVisible();

  const winners = "Why did it break?\n\nBecause nobody looked.\n\nWhat would you check?";
  const losers = "This is a long unbroken paragraph about process. ".repeat(30);

  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Compose", exact: true }).click();
    await stubDrafts(page, [winners]);
    await writeBrief(page);
    await page.getByRole("button", { name: "Save to queue" }).click();
    await publishWithMetrics(page, "Why did it break?", 240);

    await page.getByRole("button", { name: "Compose", exact: true }).click();
    await stubDrafts(page, [losers]);
    await writeBrief(page);
    await page.getByRole("button", { name: "Save to queue" }).click();
    await publishWithMetrics(page, "long unbroken paragraph", 8);
  }

  await expect(page.getByText("6 measured")).toBeVisible();

  // The playbook has drawn a conclusion...
  await page.getByRole("button", { name: "Playbook", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Learned from 6 posts" })).toBeVisible();
  await expect(page.getByText("opens with a question")).toBeVisible();
  await expect(page.getByText(/measured \+/).first()).toBeVisible();

  // ...and it is shrunk, not taken at face value.
  await expect(page.getByText(/believed \d+% of it/).first()).toBeVisible();

  // ...and the next draft is written against it.
  await page.getByRole("button", { name: "Compose", exact: true }).click();
  await expect(page.getByText(/Drafts will be written against 6 measured posts/)).toBeVisible();
});

test("keeps working when the API goes away", async ({ page }) => {
  await page.route("**/api/**", (route) => route.abort());
  await page.reload();
  await expect(page.getByText(/Can't reach the API/)).toBeVisible();
});

test("offers no way to publish an archived post", async ({ page }) => {
  // Archiving is deliberate. The button is gone from the row, and the server
  // refuses it too — belt and braces, because publishing an archived post
  // would pull it into the corpus that trains the playbook.
  await stubDrafts(page, ["Shelved on purpose."]);
  await writeBrief(page);
  await page.getByRole("button", { name: "Save to queue" }).click();
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  const post = page.locator("li.panel").first();
  await post.getByRole("button", { name: "Archive" }).click();
  await expect(page.getByRole("heading", { name: "Archived" })).toBeVisible();

  await expect(post.getByRole("button", { name: "Publish now" })).toBeHidden();
  await expect(post.getByRole("button", { name: "Schedule" })).toBeHidden();
  await expect(post.getByRole("button", { name: "Restore" })).toBeVisible();
});

test("a queued post can be taken back out of the queue", async ({ page }) => {
  // Without this the only way to stop the scheduler firing is to delete the
  // post outright.
  await stubDrafts(page, ["Queued, then reconsidered."]);
  await writeBrief(page);
  await page.getByRole("button", { name: "Save to queue" }).click();
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  const post = page.locator("li.panel").first();
  await post.getByRole("button", { name: "Schedule" }).click();
  await post.getByRole("button", { name: "Queue it" }).click();
  await expect(page.getByRole("heading", { name: "Queued" })).toBeVisible();
  await expect(page.getByText(/^slot /)).toBeVisible();

  await post.getByRole("button", { name: "Take out of queue" }).click();
  await expect(page.getByRole("heading", { name: "Drafts" })).toBeVisible();
  // The slot is released, not left behind describing a time that will never fire.
  await expect(page.getByText(/^slot /)).toBeHidden();
});

test("accepts impressions pasted with a thousands separator", async ({ page }) => {
  // LinkedIn's analytics render impressions as "4,200". A number input would
  // silently discard the whole value, record a zero, and drop the post out of
  // the corpus while the "no numbers recorded yet" warning disappeared.
  await stubDrafts(page, ["A post about to be measured."]);
  await writeBrief(page);
  await page.getByRole("button", { name: "Save to queue" }).click();
  await page.getByRole("button", { name: "Queue", exact: true }).click();

  const post = page.locator("li.panel").first();
  await post.getByRole("button", { name: "Publish now" }).click();
  await post.getByRole("button", { name: "Record numbers" }).click();

  // Save is refused until impressions is actually filled in.
  await expect(post.getByRole("button", { name: "Save numbers" })).toBeDisabled();
  await expect(post.getByText("Impressions is required")).toBeVisible();

  await post.getByLabel("Impressions").fill("4,200");
  await post.getByLabel("Reactions").fill("88");
  await post.getByRole("button", { name: "Save numbers" }).click();

  await expect(post.getByText(/4,200 impressions/)).toBeVisible();
  await expect(page.getByText("1 measured")).toBeVisible();
});
