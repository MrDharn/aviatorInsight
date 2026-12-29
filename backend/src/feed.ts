import { parseMultiplier } from "./csv.js";
import type { NewRound } from "./db.js";

export interface FeedStatus {
  enabled: boolean;
  added: number;
  lastCheck: string | null;
  error: string | null;
}

/**
 * Reads a JSON reply: an array, or an object holding one in "rounds" or "data".
 * Each item needs round_id (or id) and multiplier; timestamp is optional.
 */
export function readFeed(body: unknown, newestFirst: boolean): NewRound[] {
  const box = body as { rounds?: unknown; data?: unknown } | null;
  const items = Array.isArray(body) ? body : (box?.rounds ?? box?.data);
  if (!Array.isArray(items)) throw new Error("The feed did not return a list of rounds.");
  const rows = items.map((item): NewRound => {
    const id = item?.round_id ?? item?.id;
    const multiplier = parseMultiplier(item?.multiplier);
    // Without an id the same round would be saved again on every check.
    if (id === undefined || id === null || id === "" || multiplier === null) {
      throw new Error("Every feed item needs a round_id (or id) and a valid multiplier.");
    }
    return { round_id: String(id), multiplier, played_at: item.timestamp ? String(item.timestamp) : null, source: "feed" };
  });
  return newestFirst ? rows.reverse() : rows;
}

export function startFeed(
  options: { url: string; key?: string; seconds: number; newestFirst: boolean },
  ingest: (rows: NewRound[]) => number,
  status: FeedStatus,
) {
  let stopped = false;
  let timer: NodeJS.Timeout;
  status.enabled = true;

  async function check() {
    try {
      const res = await fetch(options.url, {
        headers: options.key ? { authorization: `Bearer ${options.key}` } : {},
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`The feed answered with status ${res.status}.`);
      status.added += ingest(readFeed(await res.json(), options.newestFirst));
      status.error = null;
    } catch (err) {
      status.error = (err as Error).message;
    }
    status.lastCheck = new Date().toISOString();
    // Schedule after finishing, so slow checks never overlap.
    if (!stopped) timer = setTimeout(check, options.seconds * 1000);
  }

  void check();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
