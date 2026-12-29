import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../src/app.js";
import { parseCsv } from "../src/csv.js";
import { openDb } from "../src/db.js";
import { readFeed, startFeed } from "../src/feed.js";
import { evaluate } from "../src/model.js";
import { summary } from "../src/stats.js";

function random(seed: number) {
  return () => (seed = (seed * 48271) % 2147483647) / 2147483647;
}

test("CSV flags invalid, missing and duplicate rows", () => {
  const r = parseCsv("round_id,timestamp,multiplier\n1,,1.25x\n2,,abc\n3,,\n1,,2.00\n4,,0.5\n", new Set());
  assert.equal(r.rows.length, 1);
  assert.deepEqual(r.errors.map((e) => e.line), [3, 4, 5, 6]);
  assert.equal(parseCsv("1.5\n2.5\n", new Set()).rows.length, 2);
});

test("a file without a multiplier column is refused", () => {
  assert.throws(() => parseCsv("color,mean,target\n1,1.41,2.8\n", new Set()), /multiplier/);
});

test("summary statistics", () => {
  const s = summary([1, 2, 3, 10])!;
  assert.equal(s.mean, 4);
  assert.equal(s.median, 2.5);
  assert.equal(s.atLeast.find((a) => a.threshold === 2)!.p, 0.75);
});

test("independent rounds show no advantage", () => {
  const next = random(12345);
  const values = Array.from({ length: 1500 }, () => Math.max(1, 0.97 / (1 - next())));
  assert.equal(evaluate(values)!.filter((s) => s.advantage).length, 0);
});

test("a real dependence is detected", () => {
  const next = random(999);
  const values = [1.5];
  // Rounds alternate high/low 85% of the time.
  for (let i = 1; i < 1500; i++) {
    const high = values[i - 1] < 2 ? next() < 0.85 : next() < 0.15;
    values.push(high ? 3 : 1.5);
  }
  assert.equal(evaluate(values)![0].advantage, true);
});

test("API: add, import, analyse, export, undo", async (t) => {
  const server = createApp(openDb(":memory:")).listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${(server.address() as { port: number }).port}/api`;
  const post = (multipliers: unknown[]) =>
    fetch(`${base}/rounds`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ multipliers }) });

  assert.equal((await post(["1.45"])).status, 201);
  assert.equal((await post(["nope"])).status, 400);
  assert.equal((await post(["2.5", "1.1"])).status, 201);

  const upload = () => fetch(`${base}/data/upload`, { method: "POST", headers: { "content-type": "text/csv" }, body: "multiplier\n3.2\n1.02\n" });
  assert.equal((await (await upload()).json()).added, 2);
  assert.equal((await upload()).status, 409);

  await post(["4"]);
  assert.equal((await (await fetch(`${base}/models/track-record`)).json()).scored, 1);
  await post(["1.3"]);
  // Two forecasts were saved before these results: two steps of one, one step of the other.
  assert.equal((await (await fetch(`${base}/models/track-record`)).json()).scored, 3);

  const outlook = await (await fetch(`${base}/outlook`)).json();
  assert.equal(outlook.steps.length, 10);
  assert.equal(outlook.latest, 1.3);
  assert.equal((await (await fetch(`${base}/analysis`)).json()).summary.count, 7);
  assert.match(await (await fetch(`${base}/reports/export`)).text(), /multiplier/);

  await fetch(`${base}/rounds/last`, { method: "DELETE" });
  assert.equal((await (await fetch(`${base}/rounds`)).json()).total, 6);
});

test("feed adds only new rounds, oldest first", async (t) => {
  assert.throws(() => readFeed([{ multiplier: 2 }], false), /round_id/);
  const app = createApp(openDb(":memory:"));
  const reply = { data: [{ id: 2, multiplier: "3.10x" }, { id: 1, multiplier: 1.2 }] };
  assert.equal(app.locals.ingest(readFeed(reply, true)), 2);
  assert.equal(app.locals.ingest(readFeed(reply, true)), 0);

  const server = app.listen(0);
  t.after(() => server.close());
  const url = `http://localhost:${(server.address() as { port: number }).port}`;
  const rows = (await (await fetch(`${url}/api/rounds`)).json()).rows;
  assert.deepEqual(rows.map((r: { round_id: string }) => r.round_id), ["2", "1"]);

  // A failing feed is reported, not thrown.
  const status = { enabled: false, added: 0, lastCheck: null as string | null, error: null as string | null };
  const stop = startFeed({ url: `${url}/missing`, seconds: 60, newestFirst: false }, app.locals.ingest, status);
  t.after(stop);
  while (!status.lastCheck) await new Promise((r) => setTimeout(r, 20));
  assert.match(status.error!, /404/);
});
