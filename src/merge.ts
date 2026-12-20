import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { parseTraceLines } from "./inspect.js";
import type { TraceRecord } from "./types.js";

export interface TraceSource {
  name: string;
  records: TraceRecord[];
}

/**
 * Labels for the merged files: the bare filename, or the path as given when two inputs share a
 * filename (`a/session.jsonl` and `b/session.jsonl`), so every record stays attributable.
 */
export function sourceNames(filePaths: string[]): string[] {
  const names = filePaths.map((path) => basename(path));
  return filePaths.map((path, i) =>
    names.some((name, j) => j !== i && name === names[i]) ? path : names[i]!,
  );
}

/**
 * Combines traces into one list ordered by `ts`. Records with equal timestamps keep their input
 * order (first by file, then by line). A record without a parseable `ts` stays right after the
 * record that precedes it in its own file. An existing `source` is kept, so merges can be chained.
 */
export function mergeTraces(sources: TraceSource[]): TraceRecord[] {
  const entries: { at: number; record: TraceRecord }[] = [];
  for (const { name, records } of sources) {
    let previousAt = Number.NEGATIVE_INFINITY;
    for (const record of records) {
      const parsed = typeof record.ts === "string" ? Date.parse(record.ts) : Number.NaN;
      const at = Number.isFinite(parsed) ? parsed : previousAt;
      previousAt = at;
      entries.push({ at, record: { ...record, source: record.source ?? name } });
    }
  }
  // Compared rather than subtracted: -Infinity - -Infinity is NaN.
  entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  return entries.map((entry) => entry.record);
}

export async function mergeTraceFiles(filePaths: string[], outFile?: string): Promise<string> {
  const names = sourceNames(filePaths);
  const contents = await Promise.all(filePaths.map((path) => readFile(path, "utf8")));
  const merged = mergeTraces(
    contents.map((content, i) => ({ name: names[i]!, records: parseTraceLines(content) })),
  );
  const output = merged.map((record) => `${JSON.stringify(record)}\n`).join("");
  if (outFile) {
    await writeFile(outFile, output, "utf8");
  }
  return output;
}
