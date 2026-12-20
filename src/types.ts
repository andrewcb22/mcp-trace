export interface JsonRpcMessage {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export type TraceDirection = "client->server" | "server->client";

export interface TraceRecord {
  ts: string;
  direction: TraceDirection;
  kind: "request" | "response" | "notification" | "error";
  id?: string | number | null;
  method?: string;
  toolName?: string;
  durationMs?: number;
  errorCode?: number;
  errorMessage?: string;
  /** Set on records saved with --strip-payloads; such records cannot be replayed. */
  payloadStripped?: true;
  /** Trace file the record came from; set by `mcp-trace merge`. */
  source?: string;
  payload: JsonRpcMessage;
}

export interface ToolStats {
  name: string;
  calls: number;
  errors: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

export interface SlowCall {
  method?: string;
  toolName?: string;
  id?: string | number | null;
  durationMs: number;
}

export interface TraceSummary {
  totalRecords: number;
  requests: number;
  responses: number;
  notifications: number;
  errors: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  maxLatencyMs: number;
  tools: ToolStats[];
  /** Present only when inspect runs with --slow-ms. */
  slowMs?: number;
  slowCalls?: SlowCall[];
}
