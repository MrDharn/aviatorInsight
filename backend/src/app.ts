import express, { type ErrorRequestHandler } from "express";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { allRounds, insertRounds, type NewRound } from "./db.js";
import { parseCsv, parseMultiplier } from "./csv.js";
import { distribution, patternCheck, rolling, summary } from "./stats.js";
import type { FeedStatus } from "./feed.js";
import { evaluate, HORIZON, MIN_ROUNDS, type StepResult } from "./model.js";

export function createApp(db: DatabaseSync) {
  const app = express();
  app.use(express.json({ limit: "1mb" }));

  // Reading and analysing a large history is slow, so reuse results until the data changes.
  let series: number[] | null = null;
  let analysis: object | null = null;
  const values = () =>
    (series ??= (db.prepare("SELECT multiplier FROM rounds ORDER BY id").all() as { multiplier: number }[])
      .map((r) => r.multiplier));
  const changed = () => {
    series = null;
    analysis = null;
    cache = null;
  };

  let cache: { result: StepResult[] | null } | null = null;
  const evaluation = () => (cache ??= { result: evaluate(values()) }).result;

  function outlook() {
    const v = values();
    if (v.length === 0) return null;
    const s = summary(v)!;
    const model = evaluation();
    const base = s.atLeast.find((a) => a.threshold === 2)!.p;
    return {
      latest: v[v.length - 1],
      rounds: v.length,
      modelReady: model !== null,
      minRounds: MIN_ROUNDS,
      steps: Array.from({ length: HORIZON }, (_, i) => {
        const m = model?.[i];
        return {
          step: i + 1,
          prob2x: m?.advantage ? m.nextProb : base,
          basis: m?.advantage ? "model" : "history",
        };
      }),
      atLeastOnce: s.atLeast.map((a) => ({
        threshold: a.threshold,
        perRound: a.p,
        inTen: 1 - (1 - a.p) ** HORIZON,
      })),
    };
  }

  /** Save what is being said now about the next 10 rounds. */
  function recordForecast() {
    const o = outlook();
    const last = db.prepare("SELECT MAX(id) AS id FROM rounds").get() as { id: number | null };
    if (!o || last.id === null) return;
    const stmt = db.prepare("INSERT OR REPLACE INTO forecasts (after_id, step, prob) VALUES (?, ?, ?)");
    for (const s of o.steps) stmt.run(last.id, s.step, s.prob2x);
  }

  const feed: FeedStatus = { enabled: false, added: 0, lastCheck: null, error: null };
  app.locals.feed = feed;

  /** Saves the rounds not seen before and returns how many there were. */
  app.locals.ingest = (rows: NewRound[]) => {
    const known = db.prepare("SELECT 1 FROM rounds WHERE round_id = ?");
    const fresh = [...new Map(rows.map((r) => [r.round_id!, r])).values()].filter((r) => !known.get(r.round_id));
    if (fresh.length) {
      insertRounds(db, fresh);
      changed();
      recordForecast();
    }
    return fresh.length;
  };

  app.get("/api/feed", (_req, res) => {
    res.json(feed);
  });

  app.get("/api/rounds", (req, res) => {
    const limit = Math.min(Number(req.query.limit) || 100, 1000);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const total = (db.prepare("SELECT COUNT(*) AS n FROM rounds").get() as { n: number }).n;
    const rows = db.prepare("SELECT * FROM rounds ORDER BY id DESC LIMIT ? OFFSET ?").all(limit, offset);
    res.json({ total, rows });
  });

  // One result or many, oldest first.
  app.post("/api/rounds", (req, res) => {
    const input: unknown[] = Array.isArray(req.body?.multipliers) ? req.body.multipliers : [];
    if (input.length === 0 || input.length > 5000) {
      res.status(400).json({ error: "Send between 1 and 5000 multipliers." });
      return;
    }
    const parsed = input.map(parseMultiplier);
    const bad = input.filter((_, i) => parsed[i] === null);
    if (bad.length) {
      res.status(400).json({ error: `Not valid multipliers (1.00 or higher): ${bad.slice(0, 5).join(", ")}` });
      return;
    }
    const now = new Date().toISOString();
    const source = input.length === 1 ? "manual" : "bulk";
    const rows: NewRound[] = (parsed as number[]).map((multiplier) => ({
      round_id: null, played_at: input.length === 1 ? now : null, multiplier, source,
    }));
    insertRounds(db, rows);
    changed();
    recordForecast();
    res.status(201).json({ added: rows.length });
  });

  app.delete("/api/rounds/last", (_req, res) => {
    db.exec("DELETE FROM forecasts WHERE after_id = (SELECT MAX(id) FROM rounds)");
    const { changes } = db.prepare("DELETE FROM rounds WHERE id = (SELECT MAX(id) FROM rounds)").run();
    changed();
    res.json({ removed: Number(changes) });
  });

  app.delete("/api/rounds", (_req, res) => {
    db.exec("DELETE FROM rounds; DELETE FROM imports; DELETE FROM forecasts;");
    changed();
    res.json({ ok: true });
  });

  app.post("/api/data/upload", express.text({ type: "text/csv", limit: "25mb" }), (req, res) => {
    if (typeof req.body !== "string" || !req.body.trim()) {
      res.status(400).json({ error: "Upload a non-empty CSV file." });
      return;
    }
    const hash = createHash("sha256").update(req.body).digest("hex");
    if (db.prepare("SELECT 1 FROM imports WHERE hash = ?").get(hash)) {
      res.status(409).json({ error: "This exact file has already been imported." });
      return;
    }
    const idRows = db.prepare("SELECT round_id FROM rounds WHERE round_id IS NOT NULL").all() as { round_id: string }[];
    const ids = new Set(idRows.map((r) => r.round_id));
    let parsed;
    try {
      parsed = parseCsv(req.body, ids);
    } catch (err) {
      res.status(400).json({ error: `Could not read the CSV: ${(err as Error).message}` });
      return;
    }
    if (parsed.rows.length) {
      // Imported history must not be scored as if it came after earlier forecasts.
      db.exec("DELETE FROM forecasts");
      insertRounds(db, parsed.rows);
      changed();
      db.prepare("INSERT INTO imports (hash) VALUES (?)").run(hash);
      recordForecast();
    }
    res.json({ added: parsed.rows.length, rejected: parsed.errors.length, errors: parsed.errors.slice(0, 50) });
  });

  app.get("/api/analysis", (_req, res) => {
    const v = values();
    analysis ??= {
      summary: summary(v),
      distribution: distribution(v),
      rolling: rolling(v, 20),
      patterns: patternCheck(v),
    };
    res.json(analysis);
  });

  app.get("/api/outlook", (_req, res) => {
    res.json(outlook());
  });

  app.get("/api/models/evaluation", (_req, res) => {
    res.json({ minRounds: MIN_ROUNDS, rounds: values().length, steps: evaluation() });
  });

  app.get("/api/models/track-record", (_req, res) => {
    const rows = db.prepare(`
      WITH ordered AS (SELECT id, multiplier, ROW_NUMBER() OVER (ORDER BY id) AS pos FROM rounds)
      SELECT f.step, f.prob, a.multiplier
      FROM forecasts f
      JOIN ordered o ON o.id = f.after_id
      JOIN ordered a ON a.pos = o.pos + f.step
    `).all() as { step: number; prob: number; multiplier: number }[];
    const n = rows.length;
    res.json({
      scored: n,
      averagePredicted: n ? rows.reduce((a, r) => a + r.prob, 0) / n : null,
      actualRate: n ? rows.filter((r) => r.multiplier >= 2).length / n : null,
      brier: n ? rows.reduce((a, r) => a + (r.prob - (r.multiplier >= 2 ? 1 : 0)) ** 2, 0) / n : null,
    });
  });

  app.get("/api/reports/export", (_req, res) => {
    const cell = (value: string | number | null) => {
      let s = String(value ?? "");
      if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const lines = allRounds(db).map((r) =>
      [r.round_id, r.played_at, r.multiplier, r.source].map(cell).join(","),
    );
    res.attachment("aviator_history.csv").type("text/csv")
      .send(["round_id,timestamp,multiplier,source", ...lines].join("\n"));
  });

  const web = fileURLToPath(new URL("../../frontend/dist", import.meta.url));
  if (existsSync(web)) app.use(express.static(web));

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    console.error(err);
    res.status(err.status ?? 500).json({ error: err.status ? err.message : "Something went wrong on the server." });
  };
  app.use(onError);
  return app;
}
