// Shapes of results and events. Field names are snake_case on the wire.

export type ContainerStatus = "creating" | "running" | "stopped" | "paused" | "error";
export type ScreenControl = "none" | "requested" | "user";

export interface Container {
  id: string;
  name: string;
  status: ContainerStatus;
  image: string;
  ram_gb: number;
  cpus: number;
  disk_gb: number;
  created_at: string; // ISO 8601
  browser: { ready: boolean; tabs: number; url?: string };
  screen: { width: number; height: number; control: ScreenControl; controller?: string; reason?: string };
  steps: number;
}

export interface Stats {
  container: string;
  ram_mb: number;
  ram_limit_mb: number;
  cpu_pct: number; // 0..100*cpus
  disk_mb: number;
  disk_limit_mb: number;
  net_rx: number; // bytes total
  net_tx: number;
}

export interface Step {
  container: string;
  n: number; // 1-based, per container
  method: string;
  summary: string; // human-readable, e.g. "open https://example.com"
  by: string; // key name
  at: string;
  ok: boolean;
  error?: string;
  snapshot: string; // snapshot taken right after the step
}

export interface Snapshot { id: string; container: string; label?: string; at: string; step?: number; size_mb: number }
export interface Tab { id: string; url: string; title: string; active: boolean }
export interface Preview { id: string; container: string; copy: string; reason: string; status: "pending" | "approved" | "rejected"; at: string }
export interface NetEntry { container: string; at: string; method: string; host: string; path: string; status: number; bytes: number; rule: "allow" | "block" | "ask"; matched?: string }
export interface NetRule { match: string; action: "allow" | "block" | "ask" }
export interface ExecResult { exit_code: number; stdout: string; stderr: string; duration_ms: number; truncated: boolean }
export interface KeyInfo { id: string; name: string; scopes: string[]; containers: string[]; can_create: boolean; created_at: string; last_used_at?: string }
export interface SearchResult { title: string; url: string; snippet: string }
/** mime is image/jpeg from minid. The mock engine sends image/svg+xml. Clients must honour mime. */
export interface Frame { container: string; tab?: string; w: number; h: number; mime: string; data_b64: string; seq: number; cursor?: { x: number; y: number } }

/** Event notification: {"jsonrpc":"2.0","method":"event","params":MiniEvent} */
export interface MiniEvent<T = unknown> { type: string; container?: string; data: T; at: string }

export const ERR = {
  PARSE: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL: -32603,
  UNAUTHENTICATED: -32001,
  FORBIDDEN: -32002,
  CONTAINER_NOT_FOUND: -32010,
  CONTAINER_NOT_RUNNING: -32011,
  LIMIT: -32012,
  BROWSER_NOT_READY: -32020,
  ELEMENT_NOT_FOUND: -32021,
  CONTROL_HELD: -32022, // someone else holds screen control
  SNAPSHOT_NOT_FOUND: -32030,
  TIMEOUT: -32040,
  BLOCKED_BY_RULE: -32050,
} as const;
