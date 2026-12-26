export const THRESHOLDS = [1.5, 2, 5, 10];

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

export function percentile(sorted: number[], p: number) {
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  return sorted[lo] + (sorted[Math.ceil(pos)] - sorted[lo]) * (pos - lo);
}

/** 95% Wilson interval for a proportion. */
export function wilson(hits: number, n: number): [number, number] {
  if (n === 0) return [0, 1];
  const z = 1.96;
  const p = hits / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export function frequency(values: number[], test: (m: number) => boolean) {
  const hits = values.filter(test).length;
  return { hits, n: values.length, p: values.length ? hits / values.length : 0, ci: wilson(hits, values.length) };
}

export function summary(values: number[]) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const avg = mean(values);
  return {
    count: values.length,
    mean: avg,
    median: percentile(sorted, 0.5),
    stdDev: Math.sqrt(mean(values.map((v) => (v - avg) ** 2))),
    p25: percentile(sorted, 0.25),
    p75: percentile(sorted, 0.75),
    p90: percentile(sorted, 0.9),
    max: sorted[sorted.length - 1],
    below15: frequency(values, (m) => m < 1.5),
    atLeast: THRESHOLDS.map((t) => ({ threshold: t, ...frequency(values, (m) => m >= t) })),
  };
}

export function distribution(values: number[]) {
  const bins: [string, number, number][] = [
    ["<1.20", 1, 1.2], ["1.20–1.49", 1.2, 1.5], ["1.50–1.99", 1.5, 2],
    ["2.00–4.99", 2, 5], ["5.00–9.99", 5, 10], ["10+", 10, Infinity],
  ];
  return bins.map(([label, lo, hi]) => {
    const count = values.filter((v) => v >= lo && v < hi).length;
    return { label, count, share: values.length ? count / values.length : 0 };
  });
}

export function rolling(values: number[], window: number, last = 200) {
  const first = Math.max(0, values.length - last);
  const out: { round: number; multiplier: number; medianRolling: number | null }[] = [];
  values.slice(first).forEach((v, k) => {
    const i = first + k;
    let med: number | null = null;
    if (i >= window - 1) med = percentile(values.slice(i - window + 1, i + 1).sort((a, b) => a - b), 0.5);
    out.push({ round: i + 1, multiplier: v, medianRolling: med });
  });
  return out;
}

/** Does what just happened change how often the next round reaches 2x? */
export function patternCheck(values: number[]) {
  const after = (cond: (i: number) => boolean) => {
    const next: number[] = [];
    for (let i = 2; i < values.length - 1; i++) if (cond(i)) next.push(values[i + 1]);
    return frequency(next, (m) => m >= 2);
  };
  return [
    { label: "All rounds", ...frequency(values, (m) => m >= 2) },
    { label: "After a round of 2x or more", ...after((i) => values[i] >= 2) },
    { label: "After a round below 2x", ...after((i) => values[i] < 2) },
    { label: "After 3 rounds in a row below 2x", ...after((i) => [0, 1, 2].every((k) => values[i - k] < 2)) },
  ];
}
