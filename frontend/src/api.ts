export interface Freq { p: number; hits: number; n: number; ci: [number, number] }
export interface Analysis {
  summary: null | {
    count: number; mean: number; median: number; stdDev: number;
    p25: number; p75: number; p90: number; max: number;
    below15: Freq; atLeast: (Freq & { threshold: number })[];
  };
  distribution: { label: string; count: number; share: number }[];
  rolling: { round: number; multiplier: number; medianRolling: number | null }[];
  patterns: (Freq & { label: string })[];
}
export interface Outlook {
  latest: number; rounds: number; modelReady: boolean; minRounds: number;
  steps: { step: number; prob2x: number; basis: "model" | "history" }[];
  atLeastOnce: { threshold: number; perRound: number; inTen: number }[];
}
export interface Evaluation {
  minRounds: number; rounds: number;
  steps: null | {
    step: number; testSize: number; modelLogLoss: number; baselineLogLoss: number;
    modelBrier: number; baselineBrier: number; advantage: boolean;
  }[];
}
export interface TrackRecord {
  scored: number; averagePredicted: number | null; actualRate: number | null; brier: number | null;
}
export interface FeedStatus { enabled: boolean; added: number; lastCheck: string | null; error: string | null }
export interface Rounds {
  total: number;
  rows: { id: number; round_id: string | null; played_at: string | null; multiplier: number; source: string }[];
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, init).catch(() => {
    throw new Error("Cannot reach the server. Is the backend running?");
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body as T;
}
