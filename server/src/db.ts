import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

export type Db = Database.Database;

/**
 * Schema migrations, applied in order. `user_version` records how many have
 * run, so adding a migration means appending to this array and nothing else.
 * Never edit an entry that has shipped — it has already run on real data.
 */
const MIGRATIONS: readonly string[] = [
  `
  CREATE TABLE posts (
    id            TEXT PRIMARY KEY,
    body          TEXT NOT NULL,
    topic         TEXT NOT NULL DEFAULT '',
    audience      TEXT NOT NULL DEFAULT '',
    angle         TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL CHECK (status IN ('draft','scheduled','published','archived')),
    scheduled_for TEXT,
    published_at  TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL,
    impressions   INTEGER,
    reactions     INTEGER,
    comments      INTEGER,
    reshares      INTEGER,
    clicks        INTEGER
  );

  CREATE INDEX idx_posts_status ON posts (status);
  CREATE INDEX idx_posts_scheduled_for ON posts (scheduled_for);
  `,
];

/**
 * Opens the database and brings it up to the current schema.
 *
 * `better-sqlite3` will not create a missing parent directory — it fails with
 * SQLITE_CANTOPEN — so the directory is created first.
 */
export function openDatabase(path: string): Db {
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }

  const db = new Database(path);
  // WAL survives a crash mid-write and lets the scheduler read while a request
  // is writing. Not meaningful for :memory:, which ignores it.
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");

  migrate(db);
  return db;
}

export function migrate(db: Db): void {
  const current = db.pragma("user_version", { simple: true }) as number;

  for (let version = current; version < MIGRATIONS.length; version++) {
    const sql = MIGRATIONS[version];
    if (sql === undefined) continue;

    // DDL and the version bump go together: a half-applied migration would
    // leave the schema and the recorded version disagreeing forever.
    //
    // `db.transaction` rather than a hand-written BEGIN/COMMIT, because a
    // hand-written one has no ROLLBACK on the failure path -- a throwing
    // migration would propagate out with the transaction still open, and
    // every later write on that handle would fail with "cannot start a
    // transaction within a transaction".
    db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${version + 1}`);
    })();
  }
}
