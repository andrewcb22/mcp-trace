# mcp-trace

Zero-dependency CLI proxy, latency profiler, and JSON-RPC replay debugger for **MCP (Model Context Protocol)** stdio servers.

Drop `mcp-trace` in front of any MCP server command (Python, Node, Go, Rust) to inspect every JSON-RPC frame, measure per-tool latency, save `.jsonl` session traces, and replay recorded sessions for regression testing without touching `stdout`.

## Why?

Debugging MCP stdio servers is painful because `stdout` *is* the JSON-RPC transport. `mcp-trace` acts as a transparent byte-preserving proxy: it forwards `stdin`/`stdout` untouched, prints human-readable call traces to `stderr`, and records structured `.jsonl` logs you can inspect or replay in CI.

```mermaid
flowchart LR
  Host["MCP Host (Claude / Cursor / CLI)"] -- "stdin (JSON-RPC)" --> Proxy["mcp-trace proxy"]
  Proxy -- "stdin (untouched)" --> Server["Your MCP Server"]
  Server -- "stdout (untouched)" --> Proxy
  Proxy -- "stdout (JSON-RPC)" --> Host
  Proxy -. "stderr live logs + trace.jsonl" .-> Dev["Developer / CI Replay"]
```

## Quick Start

Install globally:

```bash
npm install -g @monchorox/mcp-trace
```

Or run it directly with `npx`:

```bash
npx @monchorox/mcp-trace --out session.jsonl -- python -m my_mcp_server
```

### 1. Trace any MCP stdio server live

```bash
mcp-trace --out session.jsonl -- python -m my_mcp_server
```

Add `--quiet` to suppress live `stderr` logs while still saving the trace file:

```bash
mcp-trace --out session.jsonl --quiet -- python -m my_mcp_server
```

To limit disk use on a long run, set a positive byte count with `--max-size`:

```bash
mcp-trace --out session.jsonl --max-size 10485760 -- python -m my_mcp_server
```

This example rolls over before the next complete UTF-8 line would exceed
10 MiB, counting any existing bytes. A single larger record stays intact in
its own file. Reserve `session.1.jsonl` and `session.2.jsonl` for the two
most recent backups. Rotation replaces the oldest backup. Read them in
order from `.2` to `.1` to the active `session.jsonl`. Without `--max-size`,
the proxy keeps appending as usual.

Add `--redact` to replace values for the exact, case-insensitive keys `api_key`,
`apikey`, `x-api-key`, `token`, `secret`, `password`, and `authorization` in
recorded JSON-RPC payloads:

```bash
mcp-trace --out session.jsonl --redact -- python -m my_mcp_server
# or extend redaction with custom sensitive keys (implies --redact):
mcp-trace --out session.jsonl --redact-keys x-tenant-secret,session_id -- python -m my_mcp_server
```

Redaction applies only to saved trace payloads; bytes forwarded between the host
and server remain unchanged. Other key names are not redacted.

Use `--strip-payloads` for metadata-only trace files. It keeps request IDs,
methods, tool names, latency and error codes, but drops arguments, results,
error detail, and other payload fields. It takes precedence over redaction and
does not change forwarded bytes or filter the server's own stderr. Metadata
values themselves are not scrubbed. Use these files for inspection, not replay,
which needs the original requests and responses. Each metadata-only record is
saved with `"payloadStripped": true`, and `replay` refuses a file that contains
any such record before it starts the server. `--out` appends to an existing
file, so point metadata-only capture at a new file to keep it free of earlier
full records.

```sh
mcp-trace --out session.jsonl --strip-payloads -- python -m my_mcp_server
```

Live `stderr` output:

```text
[mcp-trace] -> request #1 initialize
[mcp-trace] <- response #1 initialize (12.4ms)
[mcp-trace] -> request #2 tools/call(search_docs)
[mcp-trace] <- response #2 tools/call(search_docs) (84.7ms)
```

### 2. Inspect latency & error stats from a recorded trace

```bash
mcp-trace inspect session.jsonl
# or machine-readable JSON:
mcp-trace inspect session.jsonl --json
# filter by JSON-RPC method or tool name:
mcp-trace inspect session.jsonl --filter search_docs
# isolate only error responses and their matching requests:
mcp-trace inspect session.jsonl --errors-only
# list calls slower than 200ms (method, tool, request id, duration):
mcp-trace inspect session.jsonl --slow-ms 200
# only look at records inside a time window (ISO-8601, inclusive; no offset means UTC):
mcp-trace inspect session.jsonl --since 2026-01-31T14:00:00Z --until 2026-01-31T14:15:00Z
# CI gates: fail on any JSON-RPC error or p95 latency regression:
mcp-trace inspect session.jsonl --fail-on-error --max-p95 250
```

```text
MCP Trace Summary
  Records:       4 (2 req, 2 res, 0 notif, 0 err)
  Latency:       avg 48.5ms | p95 84.7ms | max 84.7ms

  Tools:
- search_docs: 1 calls, 0 errors, avg 84.7ms, p95 84.7ms, max 84.7ms
```

### 3. Replay a recorded session against a server (regression test)

```bash
mcp-trace replay session.jsonl -- python -m my_mcp_server
# wait longer than the default 5000 ms for the server to answer:
mcp-trace replay session.jsonl --timeout 10000 -- python -m my_mcp_server
# strict mode: fail with exit code 1 if live responses drift from recorded responses:
mcp-trace replay session.jsonl --strict -- python -m my_mcp_server
```

Exits with status `0` if all replayed calls succeed, or `1` if any JSON-RPC error is returned.
`--timeout <ms>` sets how long replay waits for the server before collecting the
responses it has; it must be a positive integer.

### 4. Diff two traces for latency and error regressions

```bash
mcp-trace diff base.jsonl head.jsonl
# or machine-readable JSON:
mcp-trace diff base.jsonl head.jsonl --json
```

Compares per-method and per-tool call counts, error counts, average latency, and
p95 latency between `base.jsonl` and `head.jsonl`, and highlights newly added or
removed tools.

### 5. Export shareable reports or Chrome Trace timelines

```bash
mcp-trace export session.jsonl --format markdown
mcp-trace export session.jsonl --format html --out report.html
mcp-trace export session.jsonl --format chrome-trace --out trace.json
```

Renders summary metrics, per-tool latency/error tables, and a JSON-RPC call
timeline. The Chrome Trace format emits measured response/error durations, in
microseconds, as complete events for Chrome tracing or Perfetto. It estimates
start times from recorded completion timestamps and durations; merged trace
sources and overlapping calls use separate virtual tracks. Unmeasured records
are omitted. Raw payloads and error messages are not exported, but method and
tool names, request IDs, and source filenames may still contain private metadata.
Writes to `stdout` when `--out` is omitted.

### 6. Live-follow a trace file in real time

```bash
mcp-trace tail session.jsonl
# filter live output by method or tool name:
mcp-trace tail session.jsonl --filter tools/call
```

Streams newly appended JSON-RPC records as single-line summaries until stopped
with `Ctrl+C` (`SIGINT` / `SIGTERM`).

### 7. Merge traces from several servers

```bash
mcp-trace merge github.jsonl postgres.jsonl --out merged.jsonl
```

Combines two or more traces into one, ordered by timestamp, and adds a `source`
field with the filename to each record that does not have one. Writes to `stdout`
when `--out` is omitted. Request ids are left as recorded, so two servers may
reuse the same id in the merged trace.

### 8. Validate a recorded trace

```bash
mcp-trace validate session.jsonl
# machine-readable report, e.g. in CI:
mcp-trace validate session.jsonl --json
```

Checks every line without running a server and exits `1` if it finds a
violation, `0` otherwise. It reports lines that are not JSON or not trace
records, payloads whose `jsonrpc` is not `"2.0"`, malformed ids, methods,
results and errors, request ids reused in the same direction, and responses
with no earlier request. Requests still waiting for a response are not
reported, since a trace may end mid-session. Merged traces are checked per
`source`, and responses saved with `--strip-payloads` need no `result`.

## Development

```bash
git clone [https://github.com/monchorox/mcp-trace.git](https://github.com/monchorox/mcp-trace.git)
cd mcp-trace
npm install
npm run typecheck
npm test
```

## Contributing

See [CONTRIBUTING.md](https://github.com/monchorox/mcp-trace/blob/main/CONTRIBUTING.md). Comment `/assign` on any open `good first issue` to get auto-assigned.

## License

MIT