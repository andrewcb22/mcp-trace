import { readFile } from "node:fs/promises";
import type { TraceDirection } from "./types.js";

export type ViolationRule =
  | "invalid-json"
  | "not-a-record"
  | "jsonrpc-version"
  | "invalid-id"
  | "invalid-method"
  | "invalid-shape"
  | "invalid-error"
  | "duplicate-request-id"
  | "orphan-response";

export interface Violation {
  /** 1-based line number in the trace file. */
  line: number;
  rule: ViolationRule;
  message: string;
}

export interface ValidationReport {
  /** Non-empty lines read from the file. */
  records: number;
  valid: boolean;
  violations: Violation[];
}

const DIRECTIONS: readonly TraceDirection[] = ["client->server", "server->client"];

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidId(value: unknown): value is string | number | null {
  return value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value));
}

function describeId(id: string | number | null): string {
  return typeof id === "string" ? JSON.stringify(id) : String(id);
}

/**
 * Checks a recorded trace against the JSON-RPC 2.0 rules for each payload, and pairs requests
 * with responses. A response pairs with an earlier request sent in the opposite direction with
 * the same id; `1` and `"1"` are different ids. Records from `mcp-trace merge` are paired only
 * within their own `source`, since two servers may use the same ids. Records saved with
 * `--strip-payloads` have no `result`, so a response is not required to carry one there.
 * Requests still waiting for a response are not reported: a trace can end mid-session.
 */
export function validateTrace(content: string): ValidationReport {
  const violations: Violation[] = [];
  const add = (line: number, rule: ViolationRule, message: string): void => {
    violations.push({ line, rule, message });
  };
  // Request ids already used, per source and sending direction.
  const used = new Map<string, Set<string>>();
  const usedIds = (source: string, direction: TraceDirection): Set<string> => {
    const key = `${source}\u0000${direction}`;
    let ids = used.get(key);
    if (!ids) {
      ids = new Set();
      used.set(key, ids);
    }
    return ids;
  };

  let records = 0;
  const lines = content.split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!.trim();
    if (!text) continue;
    records++;
    const line = index + 1;

    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      add(line, "invalid-json", "line is not valid JSON");
      continue;
    }
    if (
      !isObject(parsed)
      || !DIRECTIONS.includes(parsed.direction as TraceDirection)
      || !isObject(parsed.payload)
    ) {
      add(line, "not-a-record", "expected a trace record with a direction and a payload object");
      continue;
    }

    const direction = parsed.direction as TraceDirection;
    const source = typeof parsed.source === "string" ? parsed.source : "";
    const stripped = parsed.payloadStripped === true;
    const payload = parsed.payload;

    if (payload.jsonrpc !== "2.0") {
      add(line, "jsonrpc-version", `"jsonrpc" must be "2.0"`);
    }

    const hasId = "id" in payload && payload.id !== undefined;
    if (hasId && !isValidId(payload.id)) {
      add(line, "invalid-id", "id must be a string, a number or null");
      continue;
    }
    const id = hasId ? (payload.id as string | number | null) : undefined;
    const hasMethod = "method" in payload && payload.method !== undefined;
    const hasResult = "result" in payload && payload.result !== undefined;
    const hasError = "error" in payload && payload.error !== undefined;

    if (hasMethod) {
      if (typeof payload.method !== "string" || payload.method.length === 0) {
        add(line, "invalid-method", "method must be a non-empty string");
      }
      if (hasResult || hasError) {
        add(line, "invalid-shape", "a request or notification cannot carry result or error");
      }
      if (id === null) {
        add(line, "invalid-id", "a request id must not be null");
      } else if (id !== undefined) {
        const key = `${typeof id}:${id}`;
        const ids = usedIds(source, direction);
        if (ids.has(key)) {
          add(line, "duplicate-request-id", `request id ${describeId(id)} was already used in this direction`);
        }
        ids.add(key);
      }
      continue;
    }

    // Without a method, the payload is a response.
    if (hasResult && hasError) {
      add(line, "invalid-shape", "a response must not carry both result and error");
    } else if (!hasResult && !hasError && !stripped) {
      add(line, "invalid-shape", "a response must carry result or error");
    }
    if (hasError) {
      const error = payload.error;
      if (!isObject(error) || !Number.isInteger(error.code) || typeof error.message !== "string") {
        add(line, "invalid-error", "error must be an object with an integer code and a string message");
      }
    }
    if (id === undefined) {
      add(line, "invalid-shape", "a response must have an id");
      continue;
    }
    // A null id is only allowed on an error the server could not tie to a request.
    if (id === null) {
      if (!hasError) add(line, "invalid-id", "only an error response may have a null id");
      continue;
    }
    const requester: TraceDirection = direction === "server->client" ? "client->server" : "server->client";
    if (!usedIds(source, requester).has(`${typeof id}:${id}`)) {
      add(line, "orphan-response", `response id ${describeId(id)} has no earlier request`);
    }
  }

  return { records, valid: violations.length === 0, violations };
}

export function formatValidation(file: string, report: ValidationReport): string {
  const count = `${report.records} record${report.records === 1 ? "" : "s"}`;
  if (report.valid) {
    return `${file}: ${count}, no violations\n`;
  }
  const lines = report.violations.map(
    (violation) => `  line ${violation.line}: ${violation.rule}: ${violation.message}`,
  );
  const total = report.violations.length;
  return `${file}: ${count}, ${total} violation${total === 1 ? "" : "s"}\n${lines.join("\n")}\n`;
}

export async function validateTraceFile(path: string): Promise<ValidationReport> {
  return validateTrace(await readFile(path, "utf8"));
}
