// Single source of truth for every Mini method.
// The engine (minid), the CLI, the MCP server and the app all follow this list.
// `npm run gen -w proto` writes it to proto/methods.json for non-TS readers (Rust).

/**
 * Key scopes. A key holds a list of them.
 *  admin          – everything (the Mini app itself)
 *  agent          – containers, exec, files, browser, steps, preview, net read
 *  screen.view    – watch the live screen (other apps, dashboards, web embeds)
 *  screen.control – send mouse/keyboard to the screen and take control
 */
export type Scope = "admin" | "agent" | "screen.view" | "screen.control";

export interface JsonSchema {
  type?: string;
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number)[];
  default?: unknown;
  minimum?: number;
  maximum?: number;
  additionalProperties?: boolean | JsonSchema;
}

export interface MethodDef {
  /** JSON-RPC method name, e.g. "container.new" */
  name: string;
  group: string;
  summary: string;
  params: JsonSchema;
  /** Scope a key needs. admin keys may call everything. */
  scope: Scope;
  /** Mutating calls are recorded as agent steps and snapshotted (rewind). */
  step: boolean;
  /** Positional CLI args, in order. */
  cli?: string[];
  /** Short CLI alias, e.g. "new" for container.new */
  alias?: string;
}

const s = (type: string, description: string, extra: Partial<JsonSchema> = {}): JsonSchema => ({ type, description, ...extra });
const obj = (properties: Record<string, JsonSchema>, required: string[] = []): JsonSchema => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const container = s("string", "Container id or name");
const tab = s("string", "Tab id. Default: active tab");
const selector = s("string", "CSS selector, or text:<visible text>, or ref:<id> from browser.read");

export const METHODS: MethodDef[] = [
  // ── system ────────────────────────────────────────────────────────────
  { name: "system.hello", group: "system", scope: "agent", step: false,
    summary: "First message on every connection. Authenticates the key.",
    params: obj({ key: s("string", "Access key"), client: obj({ name: s("string", "Client name"), version: s("string", "Client version") }), protocol: s("integer", "Protocol version, 1") }, ["key", "protocol"]) },
  { name: "system.ping", group: "system", scope: "agent", step: false, summary: "Health check.", params: obj({}) },
  { name: "system.info", group: "system", scope: "agent", step: false,
    summary: "Engine version, host RAM/CPU, VM state and limits.", params: obj({}) },
  { name: "events.subscribe", group: "system", scope: "agent", step: false,
    summary: "Receive event notifications. Without types: all types.",
    params: obj({ types: { type: "array", items: s("string", "Event type"), description: "Event types, e.g. container.status, screen.frame" }, container }) },
  { name: "events.unsubscribe", group: "system", scope: "agent", step: false, summary: "Stop events.", params: obj({ types: { type: "array", items: s("string", "Event type") }, container }) },

  // ── containers ────────────────────────────────────────────────────────
  { name: "container.new", group: "container", scope: "agent", step: false, alias: "new", cli: ["name"],
    summary: "Create and start a container: own files, terminal and browser.",
    params: obj({
      name: s("string", "Name. Default: generated"),
      ram_gb: s("integer", "RAM limit in GB", { enum: [3, 5], default: 3 }),
      cpus: s("number", "CPU limit", { default: 2 }),
      disk_gb: s("integer", "Disk limit in GB", { default: 10 }),
      image: s("string", "Image from sbx.toml / mini.toml", { default: "default" }),
      browser: s("boolean", "Start Chromium", { default: true }),
    }) },
  { name: "container.ls", group: "container", scope: "agent", step: false, alias: "ls", summary: "List containers with status and usage.", params: obj({}) },
  { name: "container.info", group: "container", scope: "agent", step: false, alias: "info", cli: ["container"], summary: "One container's details.", params: obj({ container }, ["container"]) },
  { name: "container.start", group: "container", scope: "agent", step: false, alias: "start", cli: ["container"], summary: "Start a stopped container.", params: obj({ container }, ["container"]) },
  { name: "container.stop", group: "container", scope: "agent", step: false, alias: "stop", cli: ["container"], summary: "Stop a container, keeping its files.", params: obj({ container, force: s("boolean", "Kill instead of graceful stop") }, ["container"]) },
  { name: "container.restart", group: "container", scope: "agent", step: false, alias: "restart", cli: ["container"], summary: "Restart a container.", params: obj({ container }, ["container"]) },
  { name: "container.rm", group: "container", scope: "admin", step: false, alias: "rm", cli: ["container"], summary: "Delete a container and its files.", params: obj({ container, force: s("boolean", "Delete even if running") }, ["container"]) },
  { name: "container.rename", group: "container", scope: "agent", step: false, cli: ["container", "name"], summary: "Rename.", params: obj({ container, name: s("string", "New name") }, ["container", "name"]) },
  { name: "container.set_limits", group: "container", scope: "admin", step: false, alias: "limits", cli: ["container"], summary: "Change RAM/CPU/disk limits live.",
    params: obj({ container, ram_gb: s("integer", "RAM limit in GB", { enum: [3, 5] }), cpus: s("number", "CPU limit"), disk_gb: s("integer", "Disk GB") }, ["container"]) },
  { name: "container.reset", group: "container", scope: "agent", step: false, alias: "reset", cli: ["container"], summary: "Back to a clean image. Browser profile is kept unless wipe_profile.",
    params: obj({ container, wipe_profile: s("boolean", "Also wipe the browser profile (sign-ins)") }, ["container"]) },
  { name: "container.clone", group: "container", scope: "agent", step: false, alias: "clone", cli: ["container", "name"], summary: "Copy a container (copy-on-write).", params: obj({ container, name: s("string", "Name of the copy") }, ["container"]) },
  { name: "container.stats", group: "container", scope: "agent", step: false, alias: "stats", cli: ["container"], summary: "RAM, CPU, disk, network usage now.", params: obj({ container }, ["container"]) },
  { name: "container.logs", group: "container", scope: "agent", step: false, alias: "logs", cli: ["container"], summary: "Container system log lines.", params: obj({ container, tail: s("integer", "Last N lines", { default: 200 }) }, ["container"]) },

  // ── snapshots and steps (rewind) ──────────────────────────────────────
  { name: "snapshot.create", group: "snapshot", scope: "agent", step: false, alias: "snap", cli: ["container", "label"], summary: "Save a named snapshot.", params: obj({ container, label: s("string", "Label") }, ["container"]) },
  { name: "snapshot.ls", group: "snapshot", scope: "agent", step: false, cli: ["container"], summary: "List snapshots.", params: obj({ container }, ["container"]) },
  { name: "snapshot.restore", group: "snapshot", scope: "agent", step: false, cli: ["container", "snapshot"], summary: "Restore a snapshot.", params: obj({ container, snapshot: s("string", "Snapshot id") }, ["container", "snapshot"]) },
  { name: "snapshot.rm", group: "snapshot", scope: "agent", step: false, cli: ["container", "snapshot"], summary: "Delete a snapshot.", params: obj({ container, snapshot: s("string", "Snapshot id") }, ["container", "snapshot"]) },
  { name: "steps.ls", group: "steps", scope: "agent", step: false, alias: "steps", cli: ["container"], summary: "Agent step history with snapshot per step.", params: obj({ container, limit: s("integer", "Last N", { default: 100 }) }, ["container"]) },
  { name: "steps.rewind", group: "steps", scope: "agent", step: false, alias: "rewind", cli: ["container", "step"], summary: "Roll back to the state right after step N (0 = before the first step). Default: undo the last step.",
    params: obj({ container, step: s("integer", "Step number") }, ["container"]) },
  { name: "steps.note", group: "steps", scope: "agent", step: true, alias: "note", cli: ["container", "text"], summary: "Agent writes a human-readable note into its step panel.", params: obj({ container, text: s("string", "Note") }, ["container", "text"]) },

  // ── preview ("Сначала покажи") ────────────────────────────────────────
  { name: "preview.start", group: "preview", scope: "agent", step: false, alias: "preview", cli: ["container", "reason"], summary: "Fork a copy to try a risky action. The user sees it and approves.",
    params: obj({ container, reason: s("string", "What you are about to do and why") }, ["container", "reason"]) },
  { name: "preview.status", group: "preview", scope: "agent", step: false, cli: ["preview"], summary: "pending | approved | rejected.", params: obj({ preview: s("string", "Preview id") }, ["preview"]) },
  { name: "preview.decide", group: "preview", scope: "admin", step: false, cli: ["preview", "decision"], summary: "User approves (apply copy to the original) or rejects (drop copy).",
    params: obj({ preview: s("string", "Preview id"), decision: s("string", "approve | reject", { enum: ["approve", "reject"] }) }, ["preview", "decision"]) },

  // ── exec and terminal ─────────────────────────────────────────────────
  { name: "exec.run", group: "exec", scope: "agent", step: true, alias: "run", cli: ["container", "cmd"], summary: "Run a shell command, wait, return stdout/stderr/exit code.",
    params: obj({ container, cmd: s("string", "Shell command (bash -lc)"), cwd: s("string", "Working dir", { default: "/home/agent" }), env: { type: "object", additionalProperties: s("string", "value"), description: "Extra env" }, timeout_s: s("integer", "Timeout seconds", { default: 120 }), stdin: s("string", "Input") }, ["container", "cmd"]) },
  { name: "exec.spawn", group: "exec", scope: "agent", step: true, cli: ["container", "cmd"], summary: "Start a background process. Output via proc.output events or exec.output.",
    params: obj({ container, cmd: s("string", "Shell command"), cwd: s("string", "Working dir") }, ["container", "cmd"]) },
  { name: "exec.output", group: "exec", scope: "agent", step: false, cli: ["container", "pid"], summary: "Read buffered output of a background process.", params: obj({ container, pid: s("integer", "Process id") }, ["container", "pid"]) },
  { name: "exec.kill", group: "exec", scope: "agent", step: true, cli: ["container", "pid"], summary: "Kill a process.", params: obj({ container, pid: s("integer", "Process id"), signal: s("string", "Signal", { default: "TERM" }) }, ["container", "pid"]) },
  { name: "exec.ps", group: "exec", scope: "agent", step: false, alias: "ps", cli: ["container"], summary: "List processes.", params: obj({ container }, ["container"]) },
  { name: "shell.open", group: "shell", scope: "agent", step: false, cli: ["container"], summary: "Open an interactive PTY. Data via shell.data events.",
    params: obj({ container, cols: s("integer", "Columns", { default: 120 }), rows: s("integer", "Rows", { default: 32 }) }, ["container"]) },
  { name: "shell.write", group: "shell", scope: "agent", step: false, summary: "Send keystrokes to a PTY.", params: obj({ shell: s("string", "Shell id"), data: s("string", "UTF-8 input") }, ["shell", "data"]) },
  { name: "shell.resize", group: "shell", scope: "agent", step: false, summary: "Resize a PTY.", params: obj({ shell: s("string", "Shell id"), cols: s("integer", "Columns"), rows: s("integer", "Rows") }, ["shell", "cols", "rows"]) },
  { name: "shell.close", group: "shell", scope: "agent", step: false, summary: "Close a PTY.", params: obj({ shell: s("string", "Shell id") }, ["shell"]) },

  // ── files ─────────────────────────────────────────────────────────────
  { name: "fs.ls", group: "fs", scope: "agent", step: false, cli: ["container", "path"], summary: "List a directory.", params: obj({ container, path: s("string", "Path", { default: "/home/agent" }), recursive: s("boolean", "Recurse") }, ["container"]) },
  { name: "fs.read", group: "fs", scope: "agent", step: false, alias: "cat", cli: ["container", "path"], summary: "Read a text file (or a line range).",
    params: obj({ container, path: s("string", "Path"), from_line: s("integer", "First line, 1-based"), to_line: s("integer", "Last line") }, ["container", "path"]) },
  { name: "fs.write", group: "fs", scope: "agent", step: true, cli: ["container", "path", "content"], summary: "Write a text file (creates dirs).",
    params: obj({ container, path: s("string", "Path"), content: s("string", "Text"), append: s("boolean", "Append") }, ["container", "path", "content"]) },
  { name: "fs.edit", group: "fs", scope: "agent", step: true, cli: ["container", "path", "old", "new"], summary: "Replace exact text once in a file.",
    params: obj({ container, path: s("string", "Path"), old: s("string", "Exact text to replace"), new: s("string", "Replacement") }, ["container", "path", "old", "new"]) },
  { name: "fs.stat", group: "fs", scope: "agent", step: false, cli: ["container", "path"], summary: "Size, type, mtime.", params: obj({ container, path: s("string", "Path") }, ["container", "path"]) },
  { name: "fs.mkdir", group: "fs", scope: "agent", step: true, cli: ["container", "path"], summary: "Make a directory (-p).", params: obj({ container, path: s("string", "Path") }, ["container", "path"]) },
  { name: "fs.rm", group: "fs", scope: "agent", step: true, cli: ["container", "path"], summary: "Delete a file or directory.", params: obj({ container, path: s("string", "Path"), recursive: s("boolean", "Recurse") }, ["container", "path"]) },
  { name: "fs.move", group: "fs", scope: "agent", step: true, cli: ["container", "from", "to"], summary: "Move or rename.", params: obj({ container, from: s("string", "From"), to: s("string", "To") }, ["container", "from", "to"]) },
  { name: "fs.find", group: "fs", scope: "agent", step: false, cli: ["container", "pattern"], summary: "Find files by glob or grep text.",
    params: obj({ container, pattern: s("string", "Glob, e.g. **/*.py"), text: s("string", "Only files containing this text"), path: s("string", "Root") }, ["container", "pattern"]) },
  { name: "fs.upload", group: "fs", scope: "agent", step: true, cli: ["container", "path"], summary: "Write binary data (base64). Chunked: send offset; last chunk sets done.",
    params: obj({ container, path: s("string", "Destination"), data_b64: s("string", "Base64 chunk, at most 8 MiB"), offset: s("integer", "Byte offset", { default: 0 }), done: s("boolean", "Last chunk", { default: true }) }, ["container", "path", "data_b64"]) },
  { name: "fs.download", group: "fs", scope: "agent", step: false, cli: ["container", "path"], summary: "Read binary data (base64), chunked by offset/length.",
    params: obj({ container, path: s("string", "Path"), offset: s("integer", "Byte offset", { default: 0 }), length: s("integer", "Max bytes", { default: 8388608 }) }, ["container", "path"]) },

  // ── browser (Chromium in the container, own persistent profile) ──────
  { name: "browser.open", group: "browser", scope: "agent", step: true, alias: "open", cli: ["container", "url"], summary: "Open a URL in the active tab (or a new tab).",
    params: obj({ container, url: s("string", "URL"), new_tab: s("boolean", "Open in a new tab"), wait: s("string", "load | domcontentloaded | networkidle", { default: "load" }) }, ["container", "url"]) },
  { name: "browser.search", group: "browser", scope: "agent", step: true, alias: "search", cli: ["container", "query"], summary: "Web search in the browser; returns result titles, links and snippets.",
    params: obj({ container, query: s("string", "Query"), engine: s("string", "google | bing | duckduckgo", { default: "google" }), limit: s("integer", "Max results", { default: 10 }) }, ["container", "query"]) },
  { name: "browser.read", group: "browser", scope: "agent", step: false, alias: "read", cli: ["container"], summary: "Page as clean text/markdown with numbered refs for links, buttons and fields.",
    params: obj({ container, tab, format: s("string", "markdown | text | a11y", { default: "markdown" }), max_chars: s("integer", "Max characters", { default: 40000 }) }, ["container"]) },
  { name: "browser.dom", group: "browser", scope: "agent", step: false, cli: ["container"], summary: "Raw HTML of the page or one element.", params: obj({ container, tab, selector }, ["container"]) },
  { name: "browser.find", group: "browser", scope: "agent", step: false, cli: ["container", "text"], summary: "Find elements by visible text or role; returns refs.", params: obj({ container, tab, text: s("string", "Text"), role: s("string", "Role, e.g. button") }, ["container"]) },
  { name: "browser.click", group: "browser", scope: "agent", step: true, alias: "click", cli: ["container", "selector"], summary: "Click an element (or x,y).",
    params: obj({ container, tab, selector, x: s("number", "X in page px"), y: s("number", "Y"), button: s("string", "left | right | middle", { default: "left" }), double: s("boolean", "Double click") }, ["container"]) },
  { name: "browser.hover", group: "browser", scope: "agent", step: false, cli: ["container", "selector"], summary: "Hover an element.", params: obj({ container, tab, selector }, ["container", "selector"]) },
  { name: "browser.type", group: "browser", scope: "agent", step: true, alias: "type", cli: ["container", "selector", "text"], summary: "Type text into a field (clears it first unless append).",
    params: obj({ container, tab, selector, text: s("string", "Text"), append: s("boolean", "Keep existing text"), submit: s("boolean", "Press Enter after") }, ["container", "text"]) },
  { name: "browser.press", group: "browser", scope: "agent", step: true, cli: ["container", "key"], summary: "Press a key or chord, e.g. Enter, Control+L.", params: obj({ container, tab, key: s("string", "Key") }, ["container", "key"]) },
  { name: "browser.select", group: "browser", scope: "agent", step: true, cli: ["container", "selector", "value"], summary: "Choose a dropdown option.", params: obj({ container, tab, selector, value: s("string", "Option value or text") }, ["container", "selector", "value"]) },
  { name: "browser.scroll", group: "browser", scope: "agent", step: false, alias: "scroll", cli: ["container", "direction"], summary: "Scroll the page or an element.",
    params: obj({ container, tab, direction: s("string", "up | down | left | right | top | bottom", { default: "down" }), amount: s("integer", "Pixels", { default: 800 }), selector }, ["container"]) },
  { name: "browser.wait", group: "browser", scope: "agent", step: false, cli: ["container"], summary: "Wait for a selector, text, URL or idle.",
    params: obj({ container, tab, selector, text: s("string", "Text to appear"), url: s("string", "URL substring"), timeout_s: s("integer", "Timeout", { default: 30 }) }, ["container"]) },
  { name: "browser.screenshot", group: "browser", scope: "agent", step: false, alias: "shot", cli: ["container"], summary: "PNG/JPEG of the page (base64).",
    params: obj({ container, tab, full_page: s("boolean", "Whole page"), selector, format: s("string", "png | jpeg", { default: "png" }) }, ["container"]) },
  { name: "browser.eval", group: "browser", scope: "agent", step: true, cli: ["container", "js"], summary: "Run JavaScript in the page and return the JSON result.", params: obj({ container, tab, js: s("string", "Expression or function body") }, ["container", "js"]) },
  { name: "browser.back", group: "browser", scope: "agent", step: true, alias: "back", cli: ["container"], summary: "History back.", params: obj({ container, tab }, ["container"]) },
  { name: "browser.forward", group: "browser", scope: "agent", step: true, cli: ["container"], summary: "History forward.", params: obj({ container, tab }, ["container"]) },
  { name: "browser.reload", group: "browser", scope: "agent", step: true, cli: ["container"], summary: "Reload.", params: obj({ container, tab }, ["container"]) },
  { name: "browser.tabs", group: "browser", scope: "agent", step: false, alias: "tabs", cli: ["container"], summary: "List tabs.", params: obj({ container }, ["container"]) },
  { name: "browser.tab_new", group: "browser", scope: "agent", step: true, cli: ["container", "url"], summary: "Open a new tab.", params: obj({ container, url: s("string", "URL", { default: "about:blank" }) }, ["container"]) },
  { name: "browser.tab_switch", group: "browser", scope: "agent", step: false, cli: ["container", "tab"], summary: "Make a tab active.", params: obj({ container, tab: s("string", "Tab id") }, ["container", "tab"]) },
  { name: "browser.tab_close", group: "browser", scope: "agent", step: true, cli: ["container", "tab"], summary: "Close a tab.", params: obj({ container, tab: s("string", "Tab id") }, ["container", "tab"]) },
  { name: "browser.download", group: "browser", scope: "agent", step: true, cli: ["container", "url"], summary: "Download a URL into the container's ~/Downloads.", params: obj({ container, url: s("string", "URL"), path: s("string", "Destination path") }, ["container", "url"]) },
  { name: "browser.cookies", group: "browser", scope: "agent", step: false, cli: ["container"], summary: "Which sites the profile is signed in to (domains only, never cookie values).", params: obj({ container }, ["container"]) },
  { name: "browser.signin", group: "browser", scope: "agent", step: false, alias: "signin", cli: ["container", "site"], summary: "Ask the user to sign in (e.g. Google). Opens the sign-in page and requests takeover; the user types the password on the screen, the agent never sees it. The session stays in the container's profile.",
    params: obj({ container, site: s("string", "google | github | microsoft | <url>"), reason: s("string", "Why the agent needs this account") }, ["container", "site"]) },

  // ── screen and takeover ───────────────────────────────────────────────
  { name: "screen.frame", group: "screen", scope: "screen.view", step: false, alias: "screen", cli: ["container"], summary: "One current frame of the screen (image base64 with mime) and its size.",
    params: obj({ container, quality: s("integer", "JPEG quality", { default: 80 }), max_width: s("integer", "Scale down to width", { default: 1280 }) }, ["container"]) },
  { name: "screen.subscribe", group: "screen", scope: "screen.view", step: false, cli: ["container"], summary: "Live frames as screen.frame events (image base64 with mime).",
    params: obj({ container, fps: s("integer", "Max fps", { default: 10 }), quality: s("integer", "JPEG quality", { default: 70 }), max_width: s("integer", "Scale down to width", { default: 1280 }) }, ["container"]) },
  { name: "screen.unsubscribe", group: "screen", scope: "screen.view", step: false, cli: ["container"], summary: "Stop frames.", params: obj({ container }, ["container"]) },
  { name: "screen.request_takeover", group: "screen", scope: "agent", step: false, alias: "ask", cli: ["container", "reason"], summary: "Agent asks the user to take control (captcha, sign-in, payment).",
    params: obj({ container, reason: s("string", "What the user should do") }, ["container", "reason"]) },
  { name: "screen.takeover", group: "screen", scope: "screen.control", step: false, cli: ["container"], summary: "Take control (the app or another app). Agent browser input is blocked until release.", params: obj({ container }, ["container"]) },
  { name: "screen.release", group: "screen", scope: "screen.control", step: false, cli: ["container"], summary: "Hand control back to the agent.", params: obj({ container, note: s("string", "Message to the agent") }, ["container"]) },
  { name: "screen.input", group: "screen", scope: "screen.control", step: false, alias: "input", cli: ["container", "kind"], summary: "Mouse/keyboard input in frame pixels. Needs control (screen.takeover) unless no one holds it and the caller is an agent key.",
    params: obj({ container, kind: s("string", "mouse | wheel | key | text", { enum: ["mouse", "wheel", "key", "text"] }), action: s("string", "down | up | move | press"), x: s("number", "X in frame px"), y: s("number", "Y"), button: s("string", "left | right"), dx: s("number", "Wheel dx"), dy: s("number", "Wheel dy"), key: s("string", "Key"), text: s("string", "Text"), modifiers: { type: "array", items: s("string", "Alt|Control|Meta|Shift") } }, ["container", "kind"]) },
  { name: "screen.size", group: "screen", scope: "screen.view", step: false, cli: ["container", "width", "height"], summary: "Get or set the virtual screen size.",
    params: obj({ container, width: s("integer", "Width px"), height: s("integer", "Height px") }, ["container"]) },
  { name: "screen.state", group: "screen", scope: "screen.view", step: false, cli: ["container"], summary: "none | requested | user — who controls the screen.", params: obj({ container }, ["container"]) },

  // ── network ───────────────────────────────────────────────────────────
  { name: "net.rules", group: "net", scope: "agent", step: false, alias: "rules", cli: ["container"], summary: "Current site rules.", params: obj({ container }, ["container"]) },
  { name: "net.set_rules", group: "net", scope: "admin", step: false, cli: ["container"], summary: "Replace site rules. First match wins; default action at the end.",
    params: obj({ container, default: s("string", "allow | block", { default: "allow" }), rules: { type: "array", description: "Rules", items: obj({ match: s("string", "Domain glob, e.g. *.bank.com"), action: s("string", "allow | block | ask") }, ["match", "action"]) } }, ["container", "rules"]) },
  { name: "net.log", group: "net", scope: "agent", step: false, alias: "netlog", cli: ["container"], summary: "Recent requests: time, method, host, status, bytes, rule.",
    params: obj({ container, limit: s("integer", "Last N", { default: 200 }), host: s("string", "Filter by host substring") }, ["container"]) },

  // ── keys (admin) ──────────────────────────────────────────────────────
  { name: "keys.create", group: "keys", scope: "admin", step: false, cli: ["name"], summary: "New agent key. Shown once.",
    params: obj({ name: s("string", "Label, e.g. Claude Code"), scopes: { type: "array", items: s("string", "agent | screen.view | screen.control"), description: "Default: agent, screen.view, screen.control" }, containers: { type: "array", items: s("string", "Container id"), description: "Limit to these containers. Empty: all" }, can_create: s("boolean", "May create containers", { default: true }) }, ["name"]) },
  { name: "keys.ls", group: "keys", scope: "admin", step: false, summary: "List keys (no secrets).", params: obj({}) },
  { name: "keys.revoke", group: "keys", scope: "admin", step: false, cli: ["key"], summary: "Revoke a key.", params: obj({ key: s("string", "Key id") }, ["key"]) },
];

export const EVENT_TYPES = [
  "container.status",   // {container, status}
  "container.stats",    // {container, ram_mb, ram_limit_mb, cpu_pct, disk_mb, net_rx, net_tx} every 2 s
  "container.removed",  // {container}
  "step.added",         // Step
  "steps.rewound",      // {container, step}
  "preview.created",    // Preview
  "preview.decided",    // Preview
  "screen.frame",       // Frame {container, tab, w, h, mime, data_b64, seq}
  "screen.state",       // {container, state: none|requested|user, reason?}
  "browser.tabs",       // {container, tabs}
  "shell.data",         // {shell, data}
  "shell.exit",         // {shell, code}
  "proc.output",        // {container, pid, stream, data}
  "proc.exit",          // {container, pid, code}
  "net.request",        // NetEntry
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export const methodByName = new Map(METHODS.map((m) => [m.name, m]));
