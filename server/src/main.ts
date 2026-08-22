import { createApp } from "./app";
import { hasApiKey, loadConfig } from "./config";
import { openDatabase } from "./db";
import { ClaudeGenerator, UnconfiguredGenerator, type Generator } from "./generator";
import { PostRepository } from "./repository";
import { Scheduler } from "./scheduler";

const config = loadConfig();
const db = openDatabase(config.databasePath);
const repository = new PostRepository(db);

const generator: Generator = hasApiKey(config)
  ? new ClaudeGenerator({ apiKey: config.apiKey!, model: config.model })
  : new UnconfiguredGenerator();

const scheduler = new Scheduler({
  repository,
  intervalMs: config.schedulerIntervalMs,
  onPublish: (post) => console.log(`published ${post.id} on schedule`),
});
scheduler.start();

const server = createApp({
  repository,
  generator,
  corsOrigin: config.corsOrigin,
}).listen(config.port, () => {
  console.log(`autopilot api listening on http://localhost:${config.port}`);
  console.log(`database ${config.databasePath}`);
  if (hasApiKey(config)) {
    console.log(`model ${config.model}`);
  } else {
    console.warn(
      "no ANTHROPIC_API_KEY found — drafting and critique will return 503. " +
        "Copy .env.example to .env and add a key.",
    );
  }
});

function shutdown(signal: string): void {
  console.log(`\n${signal} received, shutting down`);
  scheduler.stop();
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
