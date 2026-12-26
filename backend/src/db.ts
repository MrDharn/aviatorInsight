import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export interface Round {
  id: number;
  round_id: string | null;
  played_at: string | null;
  multiplier: number;
  source: string;
}

export type NewRound = Omit<Round, "id">;

export function openDb(path: string) {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    CREATE TABLE IF NOT EXISTS rounds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      round_id TEXT UNIQUE,
      played_at TEXT,
      multiplier REAL NOT NULL CHECK (multiplier >= 1),
      source TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS imports (hash TEXT PRIMARY KEY);
    -- What the app said before each result was known, so it can be scored later.
    CREATE TABLE IF NOT EXISTS forecasts (
      after_id INTEGER NOT NULL,
      step INTEGER NOT NULL,
      prob REAL NOT NULL,
      PRIMARY KEY (after_id, step)
    );
  `);
  return db;
}

export function allRounds(db: DatabaseSync): Round[] {
  return db.prepare("SELECT * FROM rounds ORDER BY id").all() as unknown as Round[];
}

export function insertRounds(db: DatabaseSync, rows: NewRound[]) {
  const stmt = db.prepare(
    "INSERT INTO rounds (round_id, played_at, multiplier, source) VALUES (?, ?, ?, ?)",
  );
  db.exec("BEGIN");
  try {
    for (const r of rows) stmt.run(r.round_id, r.played_at, r.multiplier, r.source);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
