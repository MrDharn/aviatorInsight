import { parse } from "csv-parse/sync";
import type { NewRound } from "./db.js";

/** Accepts "1.45", "1.45x" or "1.45X". Returns null for anything else or below 1.00. */
export function parseMultiplier(value: unknown): number | null {
  const text = String(value ?? "").trim().replace(/x$/i, "");
  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= 1_000_000 ? n : null;
}

export interface CsvResult {
  rows: NewRound[];
  errors: { line: number; reason: string }[];
}

export function parseCsv(text: string, existingIds: Set<string>): CsvResult {
  const records: string[][] = parse(text, {
    bom: true,
    trim: true,
    skip_empty_lines: true,
    relax_column_count: true,
  });
  const result: CsvResult = { rows: [], errors: [] };
  if (records.length === 0) return result;

  // A header is optional: without one, the last column is the multiplier.
  const first = records[0].map((c) => c.toLowerCase());
  const hasHeader = first.includes("multiplier");
  const col = (name: string) => (hasHeader ? first.indexOf(name) : -1);
  // A header we do not recognise means we would be guessing which column holds the results.
  if (!hasHeader && records[0].every((c) => parseMultiplier(c) === null) && records[0].some((c) => /[a-z_]{3,}/i.test(c))) {
    throw new Error('no "multiplier" column found. Rename the column that holds the results to "multiplier".');
  }
  const multiplierCol = col("multiplier");
  const idCol = col("round_id");
  const timeCol = col("timestamp");
  const seen = new Set(existingIds);

  records.slice(hasHeader ? 1 : 0).forEach((record, i) => {
    const line = i + (hasHeader ? 2 : 1);
    const raw = record[hasHeader ? multiplierCol : record.length - 1];
    const multiplier = parseMultiplier(raw);
    if (multiplier === null) {
      result.errors.push({ line, reason: raw ? `Invalid multiplier "${raw}"` : "Missing multiplier" });
      return;
    }
    const roundId = idCol >= 0 ? record[idCol] || null : null;
    if (roundId !== null) {
      if (seen.has(roundId)) {
        result.errors.push({ line, reason: `Duplicate round_id "${roundId}"` });
        return;
      }
      seen.add(roundId);
    }
    result.rows.push({
      round_id: roundId,
      played_at: timeCol >= 0 ? record[timeCol] || null : null,
      multiplier,
      source: "csv",
    });
  });
  return result;
}
