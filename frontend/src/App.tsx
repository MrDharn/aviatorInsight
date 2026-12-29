import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, type Analysis, type Evaluation, type FeedStatus, type Outlook, type Rounds, type TrackRecord } from "./api";

const TABS = ["Dashboard", "Statistics", "Model check", "History", "Data"] as const;
type Tab = (typeof TABS)[number];

const pct = (p: number) => `${(p * 100).toFixed(1)}%`;
const x = (m: number) => `${m.toFixed(2)}x`;
const tooltipStyle = { background: "#171b26", border: "1px solid #2a3042", borderRadius: 8 };

export default function App() {
  const [tab, setTab] = useState<Tab>("Dashboard");
  const [version, setVersion] = useState(0);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [outlook, setOutlook] = useState<Outlook | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<Analysis>("/analysis"), api<Outlook | null>("/outlook")])
      .then(([a, o]) => { setAnalysis(a); setOutlook(o); })
      .catch((e: Error) => setError(e.message));
  }, [version]);

  // Ask the server every few seconds whether the feed brought in new rounds.
  const [feed, setFeed] = useState<FeedStatus | null>(null);
  useEffect(() => {
    const check = () => api<FeedStatus>("/feed").then(setFeed).catch(() => setFeed(null));
    void check();
    const timer = setInterval(check, 5000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (feed?.added) setVersion((v) => v + 1);
  }, [feed?.added]);

  const run = useCallback(async (action: () => Promise<string>) => {
    setBusy(true); setError(""); setNotice("");
    try {
      setNotice(await action());
      setVersion((v) => v + 1);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  const s = analysis?.summary;

  return (
    <div className="shell">
      <header>
        <h1>Aviator <span>Insight</span></h1>
        <nav>
          {TABS.map((t) => (
            <button key={t} className={t === tab ? "active" : ""} onClick={() => setTab(t)}>{t}</button>
          ))}
        </nav>
      </header>

      <p className="warning">
        This describes past rounds. It cannot tell you the next multiplier, and the game keeps an edge over
        players, so do not stake money on anything shown here.
      </p>
      {feed?.enabled && (
        <p className={feed.error ? "alert" : "notice"}>
          {feed.error ? `Auto update problem: ${feed.error}` : `Auto update on. ${feed.added} new rounds since the server started.`}
        </p>
      )}
      {error && <p className="alert" role="alert">{error}</p>}
      {notice && <p className="notice" role="status">{notice}</p>}

      {tab === "Dashboard" && (
        <>
          <Entry run={run} busy={busy} />
          {!s ? (
            <section><p className="muted">No rounds yet. Enter a result above or upload a CSV in the Data tab.</p></section>
          ) : (
            <>
              <div className="stats">
                <Stat label="Total rounds" value={s.count.toLocaleString()} />
                <Stat label="Latest" value={outlook ? x(outlook.latest) : "–"} />
                <Stat label="Median" value={x(s.median)} />
                <Stat label="Average" value={x(s.mean)} />
                <Stat label="Reached 2x" value={pct(s.atLeast.find((a) => a.threshold === 2)!.p)} />
              </div>
              {outlook && <NextTen outlook={outlook} />}
              <section>
                <h2>Recent rounds</h2>
                <p className="muted">Log scale. The second line is the median of the last 20 rounds.</p>
                <ResponsiveContainer width="100%" height={260}>
                  <LineChart data={analysis!.rolling}>
                    <CartesianGrid stroke="#232838" vertical={false} />
                    <XAxis dataKey="round" stroke="#8b93a7" />
                    <YAxis scale="log" domain={[1, "auto"]} allowDataOverflow stroke="#8b93a7" />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Line dataKey="multiplier" name="Multiplier" stroke="#ff4d67" dot={false} isAnimationActive={false} />
                    <Line dataKey="medianRolling" name="Median (20)" stroke="#5ad1c5" strokeWidth={2} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </section>
            </>
          )}
        </>
      )}
      {tab === "Statistics" && <Statistics analysis={analysis} />}
      {tab === "Model check" && <ModelCheck version={version} />}
      {tab === "History" && <History version={version} run={run} busy={busy} />}
      {tab === "Data" && <Data run={run} busy={busy} />}
    </div>
  );
}

type Run = (action: () => Promise<string>) => Promise<boolean>;

function Entry({ run, busy }: { run: Run; busy: boolean }) {
  const [text, setText] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const multipliers = text.split(/[\s,;]+/).filter(Boolean);
    if (!multipliers.length) return;
    const ok = await run(async () => {
      const r = await api<{ added: number }>("/rounds", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ multipliers }),
      });
      return `Added ${r.added} round${r.added === 1 ? "" : "s"}.`;
    });
    if (ok) setText("");
  }

  return (
    <section>
      <form onSubmit={submit} className="entry">
        <label htmlFor="entry">Latest result (or several, oldest first)</label>
        <div>
          <input id="entry" value={text} onChange={(e) => setText(e.target.value)} placeholder="1.45  or  1.45, 2.10, 7.80" autoComplete="off" />
          <button className="primary" disabled={busy}>{busy ? "Working…" : "Add"}</button>
        </div>
      </form>
    </section>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <div className="stat"><small>{label}</small><strong>{value}</strong></div>
);

function NextTen({ outlook }: { outlook: Outlook }) {
  const validated = outlook.steps.filter((s) => s.basis === "model").length;
  return (
    <section>
      <h2>10 predictions</h2>
      <p className="muted">
        Each card is the more likely side and how often that call should be right.{" "}
        {!outlook.modelReady
          ? `The model needs ${outlook.minRounds} rounds (you have ${outlook.rounds}), so these are your historical rate.`
          : validated === 0
            ? "The model did not beat your historical rate on unseen rounds, so every round shows that rate."
            : `${validated} of 10 use the model, which beat the historical rate on unseen rounds.`}
      </p>
      <ol className="ten">
        {outlook.steps.map((s) => (
          <li key={s.step} className={s.basis}>
            <small>Round +{s.step}</small>
            <strong>{s.prob2x >= 0.5 ? "2x or more" : "Below 2x"}</strong>
            <small>{pct(Math.max(s.prob2x, 1 - s.prob2x))} · {s.basis}</small>
          </li>
        ))}
      </ol>
      <table>
        <thead><tr><th>Target</th><th>Each round</th><th>At least once in 10*</th></tr></thead>
        <tbody>
          {outlook.atLeastOnce.map((a) => (
            <tr key={a.threshold}><td>{a.threshold}x or more</td><td>{pct(a.perRound)}</td><td>{a.inTen > 0.999 && a.inTen < 1 ? ">99.9%" : pct(a.inTen)}</td></tr>
          ))}
        </tbody>
      </table>
      <p className="muted">*From your historical rate, treating rounds as independent.</p>
    </section>
  );
}

function Statistics({ analysis }: { analysis: Analysis | null }) {
  const s = analysis?.summary;
  if (!s) return <section><p className="muted">Add some rounds first.</p></section>;
  return (
    <>
      <div className="stats">
        <Stat label="25th percentile" value={x(s.p25)} />
        <Stat label="75th percentile" value={x(s.p75)} />
        <Stat label="90th percentile" value={x(s.p90)} />
        <Stat label="Highest" value={x(s.max)} />
        <Stat label="Below 1.50x" value={pct(s.below15.p)} />
        <Stat label="Std deviation" value={s.stdDev.toFixed(2)} />
      </div>
      <section>
        <h2>Distribution</h2>
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={analysis.distribution}>
            <CartesianGrid stroke="#232838" vertical={false} />
            <XAxis dataKey="label" stroke="#8b93a7" />
            <YAxis allowDecimals={false} stroke="#8b93a7" />
            <Tooltip contentStyle={tooltipStyle} cursor={{ fill: "#ffffff0d" }} />
            <Bar dataKey="count" name="Rounds" fill="#ff4d67" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </section>
      <section>
        <h2>Does the last result matter?</h2>
        <p className="muted">How often the next round reached 2x. Overlapping ranges mean no clear difference.</p>
        <table>
          <thead><tr><th>Situation</th><th>Cases</th><th>Reached 2x</th><th>95% range</th></tr></thead>
          <tbody>
            {analysis.patterns.map((p) => (
              <tr key={p.label}>
                <td>{p.label}</td><td>{p.n}</td><td>{p.n ? pct(p.p) : "–"}</td>
                <td>{p.n ? `${pct(p.ci[0])} – ${pct(p.ci[1])}` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function ModelCheck({ version }: { version: number }) {
  const [data, setData] = useState<{ e: Evaluation; t: TrackRecord } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    Promise.all([api<Evaluation>("/models/evaluation"), api<TrackRecord>("/models/track-record")])
      .then(([e, t]) => setData({ e, t }))
      .catch((err: Error) => setError(err.message));
  }, [version]);

  if (error) return <p className="alert">{error}</p>;
  if (!data) return <section><p className="muted">Testing the model…</p></section>;
  const { e, t } = data;
  return (
    <>
      <section>
        <h2>Model against historical rate</h2>
        {!e.steps ? (
          <p className="muted">Needs at least {e.minRounds} rounds. You have {e.rounds}.</p>
        ) : (
          <>
            <p className="muted">
              Logistic regression trained on the oldest 70% and tested on the newest 30% (of your latest 20,000 rounds at most). Lower scores are better.
              "Yes" needs a margin too large to be likely by luck.
            </p>
            <table>
              <thead><tr><th>Round</th><th>Model log loss</th><th>History log loss</th><th>Model Brier</th><th>History Brier</th><th>Advantage?</th></tr></thead>
              <tbody>
                {e.steps.map((s) => (
                  <tr key={s.step}>
                    <td>+{s.step}</td>
                    <td>{s.modelLogLoss.toFixed(4)}</td><td>{s.baselineLogLoss.toFixed(4)}</td>
                    <td>{s.modelBrier.toFixed(4)}</td><td>{s.baselineBrier.toFixed(4)}</td>
                    <td>{s.advantage ? "Yes" : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>
      <section>
        <h2>Track record</h2>
        {t.scored === 0 ? (
          <p className="muted">Add results one at a time and the app will score what it said beforehand.</p>
        ) : (
          <div className="stats">
            <Stat label="Estimates scored" value={t.scored.toLocaleString()} />
            <Stat label="Average estimate" value={pct(t.averagePredicted!)} />
            <Stat label="Actually reached 2x" value={pct(t.actualRate!)} />
            <Stat label="Brier score" value={t.brier!.toFixed(4)} />
          </div>
        )}
      </section>
    </>
  );
}

function History({ version, run, busy }: { version: number; run: Run; busy: boolean }) {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<Rounds | null>(null);
  useEffect(() => {
    api<Rounds>(`/rounds?limit=50&offset=${page * 50}`).then(setData).catch(() => setData(null));
  }, [page, version]);
  if (!data) return <section><p className="muted">Loading…</p></section>;
  return (
    <section>
      <div className="row">
        <h2>{data.total.toLocaleString()} rounds, newest first</h2>
        <button disabled={busy || !data.total} onClick={() => run(async () => {
          await api("/rounds/last", { method: "DELETE" });
          return "Removed the latest round.";
        })}>Undo latest</button>
      </div>
      <table>
        <thead><tr><th>Multiplier</th><th>Round ID</th><th>Time</th><th>Source</th></tr></thead>
        <tbody>
          {data.rows.map((r) => (
            <tr key={r.id}>
              <td>{x(r.multiplier)}</td><td>{r.round_id ?? "–"}</td>
              <td>{r.played_at ? new Date(r.played_at).toLocaleString() : "–"}</td><td>{r.source}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="row">
        <button disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button>
        <button disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Older</button>
      </div>
    </section>
  );
}

function Data({ run, busy }: { run: Run; busy: boolean }) {
  const [errors, setErrors] = useState<{ line: number; reason: string }[]>([]);

  async function upload(file: File) {
    await run(async () => {
      const r = await api<{ added: number; rejected: number; errors: { line: number; reason: string }[] }>(
        "/data/upload",
        { method: "POST", headers: { "content-type": "text/csv" }, body: await file.text() },
      );
      setErrors(r.errors);
      return `Imported ${r.added} rounds, rejected ${r.rejected}.`;
    });
  }

  return (
    <>
      <section>
        <h2>Upload CSV</h2>
        <p className="muted">A <code>multiplier</code> column, with optional <code>round_id</code> and <code>timestamp</code>. Oldest first.</p>
        <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void upload(file);
          e.target.value = "";
        }} />
        {errors.length > 0 && (
          <table>
            <thead><tr><th>Line</th><th>Problem</th></tr></thead>
            <tbody>{errors.map((e) => <tr key={e.line}><td>{e.line}</td><td>{e.reason}</td></tr>)}</tbody>
          </table>
        )}
      </section>
      <section>
        <h2>Export or reset</h2>
        <div className="row start">
          <a className="button" href="/api/reports/export">Download history (CSV)</a>
          <button disabled={busy} onClick={() => {
            if (window.confirm("Delete every saved round? This cannot be undone.")) {
              void run(async () => { await api("/rounds", { method: "DELETE" }); return "All rounds deleted."; });
            }
          }}>Delete all rounds</button>
        </div>
      </section>
    </>
  );
}
