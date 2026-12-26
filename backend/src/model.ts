/** Logistic regression that asks: does recent history help predict whether round t+h reaches 2x? */

export const HORIZON = 10;
export const MIN_ROUNDS = 200;
const WARMUP = 20;
// Training uses only the newest rounds so the app stays responsive on very large histories.
export const MAX_TRAIN = 20_000;
// Stricter than the usual 1.96 because ten horizons are tested at once.
const Z_REQUIRED = 2.8;

export function features(values: number[], t: number): number[] {
  const share = (w: number) => values.slice(t - w + 1, t + 1).filter((m) => m >= 2).length / w;
  const meanLog = values.slice(t - 9, t + 1).reduce((a, m) => a + Math.log(m), 0) / 10;
  let streak = 0;
  while (streak < WARMUP && values[t - streak] < 2) streak++;
  return [Math.log(values[t]), share(5), share(10), share(20), meanLog, streak];
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

function train(X: number[][], y: number[]) {
  const d = X[0].length;
  const mu = Array.from({ length: d }, (_, j) => X.reduce((a, r) => a + r[j], 0) / X.length);
  const sd = mu.map((m, j) => Math.sqrt(X.reduce((a, r) => a + (r[j] - m) ** 2, 0) / X.length) || 1);
  const scale = (row: number[]) => [1, ...row.map((v, j) => (v - mu[j]) / sd[j])];
  const Z = X.map(scale);
  const w: number[] = new Array(d + 1).fill(0);
  for (let epoch = 0; epoch < 300; epoch++) {
    const grad: number[] = new Array(d + 1).fill(0);
    for (let i = 0; i < Z.length; i++) {
      const err = sigmoid(Z[i].reduce((a, v, j) => a + v * w[j], 0)) - y[i];
      for (let j = 0; j <= d; j++) grad[j] += err * Z[i][j];
    }
    for (let j = 0; j <= d; j++) w[j] -= 0.3 * (grad[j] / Z.length + (j ? 0.01 * w[j] : 0));
  }
  return (row: number[]) => sigmoid(scale(row).reduce((a, v, j) => a + v * w[j], 0));
}

const clip = (p: number) => Math.min(1 - 1e-6, Math.max(1e-6, p));
const logLoss = (p: number, y: number) => -(y * Math.log(clip(p)) + (1 - y) * Math.log(1 - clip(p)));

export interface StepResult {
  step: number;
  testSize: number;
  modelLogLoss: number;
  baselineLogLoss: number;
  modelBrier: number;
  baselineBrier: number;
  z: number;
  advantage: boolean;
  nextProb: number;
}

export function evaluate(all: number[]): StepResult[] | null {
  if (all.length < MIN_ROUNDS) return null;
  const values = all.slice(-MAX_TRAIN);
  return Array.from({ length: HORIZON }, (_, k) => {
    const step = k + 1;
    const X: number[][] = [];
    const y: number[] = [];
    for (let t = WARMUP - 1; t + step < values.length; t++) {
      X.push(features(values, t));
      y.push(values[t + step] >= 2 ? 1 : 0);
    }
    // Oldest 70% trains, newest 30% tests. The gap stops training labels leaking into the test set.
    const split = Math.floor(X.length * 0.7);
    const trainEnd = split - step;
    const model = train(X.slice(0, trainEnd), y.slice(0, trainEnd));
    const base = y.slice(0, trainEnd).reduce((a, b) => a + b, 0) / trainEnd;

    const diffs: number[] = [];
    let mll = 0, bll = 0, mb = 0, bb = 0;
    for (let i = split; i < X.length; i++) {
      const p = model(X[i]);
      const lm = logLoss(p, y[i]);
      const lb = logLoss(base, y[i]);
      mll += lm; bll += lb;
      mb += (p - y[i]) ** 2; bb += (base - y[i]) ** 2;
      diffs.push(lb - lm);
    }
    const n = diffs.length;
    const avg = diffs.reduce((a, b) => a + b, 0) / n;
    const se = Math.sqrt(diffs.reduce((a, d) => a + (d - avg) ** 2, 0) / (n - 1) / n);
    const z = se > 0 ? avg / se : 0;
    return {
      step, testSize: n,
      modelLogLoss: mll / n, baselineLogLoss: bll / n,
      modelBrier: mb / n, baselineBrier: bb / n,
      z,
      advantage: z > Z_REQUIRED,
      nextProb: model(features(values, values.length - 1)),
    };
  });
}
