// Mock minid: implements every method in methods.ts with fake but consistent state,
// on the real host socket and framing. Executes nothing on the host.
//   npm run mock            (MINI_SOCKET / MINI_HOME to override paths)

import net from "node:net";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { encodeFrame, FrameDecoder } from "../framing.ts";
import { METHODS, methodByName, type MethodDef } from "../methods.ts";
import { adminKeyPath, dataDir, socketPath, PROTOCOL_VERSION } from "../paths.ts";
import { ERR, type Container, type Step, type Snapshot, type Tab, type Preview, type NetEntry, type NetRule, type KeyInfo } from "../types.ts";

class RpcError extends Error {
  constructor(public code: number, msg: string, public data?: unknown) { super(msg); }
}

const now = () => new Date().toISOString();
const rid = (p: string) => `${p}_${crypto.randomBytes(3).toString("hex")}`;
const NAMES = ["swift-otter", "calm-heron", "brave-lynx", "quiet-fox", "bright-owl", "lucky-yak", "mellow-orca", "sunny-koala"];

// ── state ────────────────────────────────────────────────────────────────
interface Browser { tabs: Tab[]; history: Record<string, string[]>; signedIn: Set<string>; cursor?: { x: number; y: number }; typed: string }
interface Box {
  c: Container;
  files: Map<string, string>;
  browser: Browser;
  steps: Step[];
  snaps: Map<string, { meta: Snapshot; files: Map<string, string>; browser: Browser }>;
  rules: { default: "allow" | "block"; rules: NetRule[] };
  net: NetEntry[];
  procs: Map<number, { cmd: string; out: string; running: boolean }>;
  logs: string[];
  ram: number; cpu: number; rx: number; tx: number;
}
const boxes = new Map<string, Box>();
const previews = new Map<string, Preview>();
interface Key extends KeyInfo { hash: string }
const keys: Key[] = [];
const shells = new Map<string, { box: Box; conn: Conn; line: string; cwd: string }>();

const keysFile = () => path.join(dataDir(), "mock-keys.json");
const hash = (k: string) => crypto.createHash("sha256").update(k).digest("hex");

function loadKeys() {
  fs.mkdirSync(dataDir(), { recursive: true });
  let admin = "";
  try { admin = fs.readFileSync(adminKeyPath(), "utf8").trim(); } catch {}
  if (!admin) {
    admin = "mk_admin_" + crypto.randomBytes(24).toString("base64url");
    fs.writeFileSync(adminKeyPath(), admin + "\n", { mode: 0o600 });
  }
  keys.push({ id: "k_admin", name: "Mini app", scopes: ["admin"], containers: [], can_create: true, created_at: now(), hash: hash(admin) });
  try { for (const k of JSON.parse(fs.readFileSync(keysFile(), "utf8"))) keys.push(k); } catch {}
}
const saveKeys = () => fs.writeFileSync(keysFile(), JSON.stringify(keys.filter((k) => k.id !== "k_admin"), null, 2), { mode: 0o600 });

function cloneBrowser(b: Browser): Browser {
  return { tabs: b.tabs.map((t) => ({ ...t })), history: JSON.parse(JSON.stringify(b.history)), signedIn: new Set(b.signedIn), cursor: b.cursor && { ...b.cursor }, typed: b.typed };
}

function makeBox(name?: string, p: any = {}): Box {
  const id = rid("c");
  const tab: Tab = { id: rid("t"), url: "about:blank", title: "New Tab", active: true };
  const box: Box = {
    c: {
      id, name: name || NAMES[boxes.size % NAMES.length] + (boxes.size >= NAMES.length ? `-${boxes.size}` : ""),
      status: "running", image: p.image || "default", ram_gb: p.ram_gb || 3, cpus: p.cpus || 2, disk_gb: p.disk_gb || 10,
      created_at: now(), browser: { ready: p.browser !== false, tabs: 1, url: "about:blank" },
      screen: { width: 1280, height: 800, control: "none" }, steps: 0,
    },
    files: new Map([
      ["/home/agent/README.md", "# Mini\nThis is your isolated Linux computer.\n"],
      ["/home/agent/.bashrc", "export PS1='agent@mini:\\w$ '\n"],
      ["/etc/os-release", 'NAME="Alpine Linux"\nVERSION_ID=3.21\n'],
    ]),
    browser: { tabs: [tab], history: { [tab.id]: ["about:blank"] }, signedIn: new Set(), typed: "" },
    steps: [], snaps: new Map(), rules: { default: "allow", rules: [] }, net: [], procs: new Map(), logs: [`${now()} container created`],
    ram: 380, cpu: 3, rx: 0, tx: 0,
  };
  boxes.set(id, box);
  snap(box, "start", 0);
  return box;
}

function snap(box: Box, label?: string, step?: number): Snapshot {
  const meta: Snapshot = { id: rid("s"), container: box.c.id, label, at: now(), step, size_mb: Math.round(box.files.size * 0.02 + 4) };
  box.snaps.set(meta.id, { meta, files: new Map(box.files), browser: cloneBrowser(box.browser) });
  return meta;
}
function restore(box: Box, id: string) {
  const s = box.snaps.get(id);
  if (!s) throw new RpcError(ERR.SNAPSHOT_NOT_FOUND, `snapshot not found: ${id}`);
  box.files = new Map(s.files);
  box.browser = cloneBrowser(s.browser);
  syncBrowserMeta(box);
}

function find(ref: unknown): Box {
  const r = String(ref ?? process.env.MINI_CONTAINER ?? "");
  const b = boxes.get(r) || [...boxes.values()].find((x) => x.c.name === r);
  if (!b) throw new RpcError(ERR.CONTAINER_NOT_FOUND, `container not found: ${r || "(none)"}`);
  return b;
}
function running(ref: unknown): Box {
  const b = find(ref);
  if (b.c.status !== "running") throw new RpcError(ERR.CONTAINER_NOT_RUNNING, `container ${b.c.name} is ${b.c.status}`);
  return b;
}
const activeTab = (b: Box, id?: string) => {
  const t = id ? b.browser.tabs.find((x) => x.id === id) : b.browser.tabs.find((x) => x.active);
  if (!t) throw new RpcError(ERR.INVALID_PARAMS, `tab not found: ${id}`);
  return t;
};
function syncBrowserMeta(b: Box) {
  const t = b.browser.tabs.find((x) => x.active);
  b.c.browser = { ready: true, tabs: b.browser.tabs.length, url: t?.url };
}

// ── connections and events ──────────────────────────────────────────────
interface Conn { sock: net.Socket; key?: Key; subs: Set<string>; subContainer?: string; screens: Map<string, NodeJS.Timeout> }
const conns = new Set<Conn>();

function emit(type: string, container: string | undefined, data: unknown) {
  for (const c of conns) {
    if (!c.key) continue;
    if (type === "screen.frame") continue; // frames go only to screen subscribers
    if (c.subs.size && !c.subs.has(type) && !c.subs.has("*")) continue;
    if (!c.subs.size) continue;
    if (c.subContainer && container && c.subContainer !== container) continue;
    if (!allowedContainer(c.key, container)) continue;
    send(c, { jsonrpc: "2.0", method: "event", params: { type, container, data, at: now() } });
  }
}
const send = (c: Conn, m: unknown) => { if (!c.sock.destroyed) c.sock.write(encodeFrame(m)); };
const allowedContainer = (k: Key, id?: string) => !id || !k.containers.length || k.scopes.includes("admin") || k.containers.includes(id);
function setStatus(b: Box, s: Container["status"]) { b.c.status = s; emit("container.status", b.c.id, { container: b.c.id, status: s }); }
function setControl(b: Box, control: Container["screen"]["control"], controller?: string, reason?: string) {
  b.c.screen = { ...b.c.screen, control, controller, reason };
  emit("screen.state", b.c.id, { container: b.c.id, state: control, controller, reason });
}

// ── fake screen (SVG) ───────────────────────────────────────────────────
const esc = (s: string) => s.replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch]!);
let seq = 0;
function frame(b: Box, maxWidth = 1280) {
  const t = b.browser.tabs.find((x) => x.active) || b.browser.tabs[0];
  const W = b.c.screen.width, H = b.c.screen.height;
  const url = t?.url || "about:blank";
  const host = (() => { try { return new URL(url).host; } catch { return ""; } })();
  const search = url.includes("/search?q=") ? decodeURIComponent(url.split("q=")[1]?.split("&")[0] || "").replace(/\+/g, " ") : "";
  const tabs = b.browser.tabs.map((x, i) => `<g transform="translate(${12 + i * 190},8)"><rect width="180" height="30" rx="8" fill="${x.active ? "#ffffff" : "#e4e6eb"}"/><text x="14" y="20" font-size="13" fill="#333">${esc((x.title || x.url).slice(0, 22))}</text></g>`).join("");
  let body = "";
  if (url === "about:blank") {
    body = `<text x="${W / 2}" y="${H / 2}" text-anchor="middle" font-size="28" fill="#9aa0a6">Mini · ${esc(b.c.name)}</text>`;
  } else if (search) {
    body = `<text x="60" y="150" font-size="22" fill="#202124">Results for “${esc(search)}”</text>` +
      fakeResults(search).map((r, i) => `<g transform="translate(60,${190 + i * 92})"><text font-size="13" fill="#5f6368">${esc(r.url)}</text><text y="24" font-size="20" fill="#1a0dab">${esc(r.title)}</text><text y="48" font-size="14" fill="#4d5156">${esc(r.snippet)}</text></g>`).join("");
  } else {
    const signin = /accounts\.google|login|signin/.test(url);
    body = signin
      ? `<rect x="${W / 2 - 220}" y="150" width="440" height="380" rx="16" fill="#fff" stroke="#dadce0"/><text x="${W / 2}" y="220" text-anchor="middle" font-size="26" fill="#202124">Sign in</text><text x="${W / 2}" y="252" text-anchor="middle" font-size="15" fill="#5f6368">to continue to ${esc(host)}</text><rect x="${W / 2 - 180}" y="290" width="360" height="52" rx="6" fill="none" stroke="#dadce0"/><text x="${W / 2 - 165}" y="322" font-size="15" fill="#5f6368">${esc(b.browser.typed || "Email or phone")}</text><rect x="${W / 2 + 70}" y="450" width="110" height="40" rx="20" fill="#1a73e8"/><text x="${W / 2 + 125}" y="476" text-anchor="middle" font-size="15" fill="#fff">Next</text>`
      : `<text x="60" y="150" font-size="34" fill="#202124">${esc(t.title)}</text>` +
        [0, 1, 2, 3, 4, 5, 6].map((i) => `<rect x="60" y="${190 + i * 34}" width="${900 - ((i * 137) % 400)}" height="14" rx="7" fill="#e8eaed"/>`).join("") +
        `<rect x="60" y="460" width="160" height="44" rx="10" fill="#1a73e8"/><text x="140" y="488" text-anchor="middle" font-size="15" fill="#fff">Continue</text>`;
  }
  const ctl = b.c.screen.control;
  const banner = ctl === "none" ? "" : `<rect x="0" y="${H - 44}" width="${W}" height="44" fill="${ctl === "user" ? "#f29900" : "#1a73e8"}"/><text x="20" y="${H - 16}" font-size="16" fill="#fff">${ctl === "user" ? "You are in control" : "Agent asks you to take control: " + esc(b.c.screen.reason || "")}</text>`;
  const cur = b.browser.cursor ? `<path transform="translate(${b.browser.cursor.x},${b.browser.cursor.y})" d="M0 0 L0 20 L5 15 L9 24 L12 23 L8 14 L15 14 Z" fill="#111" stroke="#fff" stroke-width="1.5"/>` : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="Inter,Segoe UI,Helvetica,Arial,sans-serif"><rect width="${W}" height="${H}" fill="#fff"/><rect width="${W}" height="88" fill="#eef0f3"/>${tabs}<rect x="12" y="46" width="${W - 24}" height="32" rx="16" fill="#fff"/><text x="32" y="67" font-size="14" fill="#3c4043">${esc(url)}</text>${body}${banner}${cur}</svg>`;
  const scale = Math.min(1, maxWidth / W);
  return { container: b.c.id, tab: t?.id, w: Math.round(W * scale), h: Math.round(H * scale), mime: "image/svg+xml", data_b64: Buffer.from(svg).toString("base64"), seq: ++seq, cursor: b.browser.cursor };
}

function fakeResults(q: string) {
  const slug = q.toLowerCase().replace(/[^a-z0-9а-я]+/gi, "-").replace(/^-|-$/g, "") || "query";
  return [
    { title: `${q} — Wikipedia`, url: `https://en.wikipedia.org/wiki/${slug}`, snippet: `Overview of ${q}: history, uses and related topics.` },
    { title: `${q}: a practical guide`, url: `https://example.com/guides/${slug}`, snippet: `Step-by-step guide to ${q} with examples.` },
    { title: `Latest news about ${q}`, url: `https://news.example.org/${slug}`, snippet: `Recent articles and updates on ${q}.` },
    { title: `${q} on GitHub`, url: `https://github.com/topics/${slug}`, snippet: `Open source projects related to ${q}.` },
  ];
}

function navigate(b: Box, t: Tab, url: string, by: string) {
  const host = (() => { try { return new URL(url).host; } catch { return ""; } })();
  if (host) {
    const rule = b.rules.rules.find((r) => globMatch(r.match, host));
    const action = rule?.action ?? b.rules.default;
    const entry: NetEntry = { container: b.c.id, at: now(), method: "GET", host, path: (() => { try { return new URL(url).pathname; } catch { return "/"; } })(), status: action === "block" ? 403 : 200, bytes: action === "block" ? 0 : 20000 + Math.floor(Math.random() * 80000), rule: action as NetEntry["rule"], matched: rule?.match };
    b.net.push(entry);
    b.rx += entry.bytes; b.tx += 900;
    emit("net.request", b.c.id, entry);
    if (action === "block") throw new RpcError(ERR.BLOCKED_BY_RULE, `blocked by network rule: ${rule?.match ?? "default"}`);
  }
  t.url = url;
  t.title = url.includes("/search?q=") ? "Search" : host ? host.replace(/^www\./, "") : url;
  (b.browser.history[t.id] ||= []).push(url);
  b.browser.typed = "";
  syncBrowserMeta(b);
  emit("browser.tabs", b.c.id, b.browser.tabs);
  b.logs.push(`${now()} browser ${by}: ${url}`);
}
const globMatch = (g: string, h: string) => new RegExp("^" + g.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$", "i").test(h);

function guardControl(b: Box, k: Key) {
  if (b.c.screen.control === "user" && b.c.screen.controller !== k.id)
    throw new RpcError(ERR.CONTROL_HELD, "screen control held by the user; wait for release");
}

// ── fake shell ──────────────────────────────────────────────────────────
function fakeExec(b: Box, cmd: string, cwd = "/home/agent") {
  const out: string[] = [];
  let code = 0;
  for (const part of cmd.split(/&&|;/).map((x) => x.trim()).filter(Boolean)) {
    const [c, ...args] = part.split(/\s+/);
    const a = args.join(" ");
    switch (c) {
      case "echo": out.push(a.replace(/^["']|["']$/g, "")); break;
      case "pwd": out.push(cwd); break;
      case "whoami": out.push("agent"); break;
      case "uname": out.push(a.includes("-a") ? "Linux mini 6.6.0-mini #1 SMP aarch64 GNU/Linux" : "Linux"); break;
      case "date": out.push(new Date().toString()); break;
      case "ls": out.push([...b.files.keys()].filter((f) => f.startsWith((a || cwd).replace(/\/$/, "") + "/")).map((f) => f.slice((a || cwd).replace(/\/$/, "").length + 1).split("/")[0]).filter((v, i, arr) => arr.indexOf(v) === i).join("  ")); break;
      case "cat": { const f = b.files.get(a.startsWith("/") ? a : path.posix.join(cwd, a)); if (f === undefined) { out.push(`cat: ${a}: No such file or directory`); code = 1; } else out.push(f.replace(/\n$/, "")); break; }
      case "free": out.push(`               total        used        free\nMem:      ${b.c.ram_gb * 1024 * 1024}      ${b.ram * 1024}     ${(b.c.ram_gb * 1024 - b.ram) * 1024}`); break;
      case "python3": case "node": out.push(`(mock) ${c} ran: ${a}`); break;
      default: out.push(`(mock) ${part}`);
    }
  }
  b.cpu = Math.min(95, b.cpu + 20);
  return { exit_code: code, stdout: out.join("\n") + "\n", stderr: "", duration_ms: 20 + Math.floor(Math.random() * 300), truncated: false };
}

// ── handlers ────────────────────────────────────────────────────────────
type H = (p: any, k: Key, c: Conn) => any;
const pidSeq = { n: 100 };

const handlers: Record<string, H> = {
  "system.ping": () => ({ pong: true, at: now() }),
  "system.info": () => ({ engine: "minid-mock", version: "0.1.0", protocol: PROTOCOL_VERSION, vm: { state: "running", os: "Alpine 3.21", kernel: "6.6.0-mini", ram_mb: 210 }, host: { platform: process.platform, ram_gb: 16, cpus: 8 }, limits: { ram_gb: [3, 5], max_containers: 8 } }),
  "events.subscribe": (p, _k, c) => { (p.types?.length ? p.types : ["*"]).forEach((t: string) => c.subs.add(t)); c.subContainer = p.container ? find(p.container).c.id : undefined; return { types: [...c.subs] }; },
  "events.unsubscribe": (p, _k, c) => { if (p.types?.length) p.types.forEach((t: string) => c.subs.delete(t)); else c.subs.clear(); return { types: [...c.subs] }; },

  "container.new": (p, k) => {
    if (!k.can_create) throw new RpcError(ERR.FORBIDDEN, "this key may not create containers");
    if (boxes.size >= 8) throw new RpcError(ERR.LIMIT, "max 8 containers");
    if (p.ram_gb && ![3, 5].includes(p.ram_gb)) throw new RpcError(ERR.INVALID_PARAMS, "ram_gb must be 3 or 5");
    const b = makeBox(p.name, p);
    if (k.containers.length) k.containers.push(b.c.id);
    emit("container.status", b.c.id, { container: b.c.id, status: "running" });
    return b.c;
  },
  "container.ls": (_p, k) => [...boxes.values()].filter((b) => allowedContainer(k, b.c.id)).map((b) => b.c),
  "container.info": (p) => find(p.container).c,
  "container.start": (p) => { const b = find(p.container); setStatus(b, "running"); b.logs.push(`${now()} started`); return b.c; },
  "container.stop": (p) => { const b = find(p.container); setStatus(b, "stopped"); b.ram = 0; b.cpu = 0; b.logs.push(`${now()} stopped`); return b.c; },
  "container.restart": (p) => { const b = find(p.container); setStatus(b, "running"); b.logs.push(`${now()} restarted`); return b.c; },
  "container.rm": (p) => { const b = find(p.container); if (b.c.status === "running" && !p.force) throw new RpcError(ERR.INVALID_PARAMS, "container is running; stop it or pass force"); boxes.delete(b.c.id); emit("container.removed", b.c.id, { container: b.c.id }); return { removed: b.c.id }; },
  "container.rename": (p) => { const b = find(p.container); b.c.name = p.name; emit("container.status", b.c.id, { container: b.c.id, status: b.c.status }); return b.c; },
  "container.set_limits": (p) => { const b = find(p.container); if (p.ram_gb) b.c.ram_gb = p.ram_gb; if (p.cpus) b.c.cpus = p.cpus; if (p.disk_gb) b.c.disk_gb = p.disk_gb; return b.c; },
  "container.reset": (p) => {
    const b = find(p.container);
    const first = [...b.snaps.values()][0];
    const signed = new Set(b.browser.signedIn);
    restore(b, first.meta.id);
    if (!p.wipe_profile) b.browser.signedIn = signed;
    b.steps = []; b.c.steps = 0;
    emit("steps.rewound", b.c.id, { container: b.c.id, step: 0 });
    return b.c;
  },
  "container.clone": (p) => {
    const src = find(p.container);
    const b = makeBox(p.name || `${src.c.name}-copy`, { ram_gb: src.c.ram_gb, cpus: src.c.cpus, disk_gb: src.c.disk_gb, image: src.c.image });
    b.files = new Map(src.files); b.browser = cloneBrowser(src.browser); syncBrowserMeta(b);
    return b.c;
  },
  "container.stats": (p) => stats(find(p.container)),
  "container.logs": (p) => find(p.container).logs.slice(-(p.tail || 200)),

  "snapshot.create": (p) => snap(find(p.container), p.label),
  "snapshot.ls": (p) => [...find(p.container).snaps.values()].map((s) => s.meta),
  "snapshot.restore": (p) => { const b = find(p.container); restore(b, p.snapshot); return b.c; },
  "snapshot.rm": (p) => { const b = find(p.container); if (!b.snaps.delete(p.snapshot)) throw new RpcError(ERR.SNAPSHOT_NOT_FOUND, "snapshot not found"); return { removed: p.snapshot }; },
  "steps.ls": (p) => find(p.container).steps.slice(-(p.limit || 100)),
  "steps.rewind": (p) => {
    const b = find(p.container);
    const n = p.step ?? Math.max(0, b.steps.length - 1);
    if (n < 0 || n > b.steps.length) throw new RpcError(ERR.INVALID_PARAMS, `step must be 0..${b.steps.length}`);
    const target = n === 0 ? [...b.snaps.values()].find((s) => s.meta.step === 0)! : b.snaps.get(b.steps[n - 1].snapshot)!;
    restore(b, target.meta.id);
    b.steps = b.steps.slice(0, n); b.c.steps = n;
    emit("steps.rewound", b.c.id, { container: b.c.id, step: n });
    return { container: b.c.id, step: n };
  },
  "steps.note": (p) => ({ ok: true, text: p.text }),

  "preview.start": (p) => {
    const src = find(p.container);
    const copy = handlers["container.clone"]({ container: src.c.id, name: `${src.c.name}-preview` }, keys[0], undefined as any) as Container;
    const pv: Preview = { id: rid("p"), container: src.c.id, copy: copy.id, reason: p.reason, status: "pending", at: now() };
    previews.set(pv.id, pv);
    emit("preview.created", src.c.id, pv);
    return pv;
  },
  "preview.status": (p) => { const pv = previews.get(p.preview); if (!pv) throw new RpcError(ERR.INVALID_PARAMS, "preview not found"); return pv; },
  "preview.decide": (p) => {
    const pv = previews.get(p.preview);
    if (!pv) throw new RpcError(ERR.INVALID_PARAMS, "preview not found");
    const src = find(pv.container), copy = boxes.get(pv.copy);
    if (p.decision === "approve" && copy) { src.files = new Map(copy.files); src.browser = cloneBrowser(copy.browser); syncBrowserMeta(src); }
    if (copy) { boxes.delete(copy.c.id); emit("container.removed", copy.c.id, { container: copy.c.id }); }
    pv.status = p.decision === "approve" ? "approved" : "rejected";
    emit("preview.decided", src.c.id, pv);
    return pv;
  },

  "exec.run": (p) => fakeExec(running(p.container), p.cmd, p.cwd),
  "exec.spawn": (p) => { const b = running(p.container); const pid = ++pidSeq.n; const r = fakeExec(b, p.cmd, p.cwd); b.procs.set(pid, { cmd: p.cmd, out: r.stdout, running: true }); setTimeout(() => { const pr = b.procs.get(pid); if (pr) { pr.running = false; emit("proc.output", b.c.id, { container: b.c.id, pid, stream: "stdout", data: pr.out }); emit("proc.exit", b.c.id, { container: b.c.id, pid, code: 0 }); } }, 1500); return { pid }; },
  "exec.output": (p) => { const pr = find(p.container).procs.get(p.pid); if (!pr) throw new RpcError(ERR.INVALID_PARAMS, "no such pid"); return { pid: p.pid, running: pr.running, stdout: pr.running ? "" : pr.out, stderr: "" }; },
  "exec.kill": (p) => { const b = find(p.container); const pr = b.procs.get(p.pid); if (pr) pr.running = false; return { killed: p.pid }; },
  "exec.ps": (p) => [{ pid: 1, cmd: "/sbin/mini-init", running: true }, { pid: 40, cmd: "chromium --user-data-dir=/home/agent/.mini/browser-profile", running: true }, ...[...find(p.container).procs.entries()].map(([pid, x]) => ({ pid, cmd: x.cmd, running: x.running }))],
  "shell.open": (p, _k, c) => {
    const b = running(p.container);
    const id = rid("sh");
    shells.set(id, { box: b, conn: c, line: "", cwd: "/home/agent" });
    setTimeout(() => send(c, { jsonrpc: "2.0", method: "event", params: { type: "shell.data", container: b.c.id, data: { shell: id, data: `Welcome to Mini (${b.c.name}). Alpine Linux, mock shell.\r\nagent@mini:~$ ` }, at: now() } }), 50);
    return { shell: id };
  },
  "shell.write": (p) => {
    const sh = shells.get(p.shell);
    if (!sh) throw new RpcError(ERR.INVALID_PARAMS, "no such shell");
    let echo = "";
    for (const ch of String(p.data)) {
      if (ch === "\r" || ch === "\n") {
        const cmd = sh.line.trim(); sh.line = "";
        const out = cmd ? fakeExec(sh.box, cmd, sh.cwd).stdout.replace(/\n/g, "\r\n") : "";
        echo += "\r\n" + out + "agent@mini:~$ ";
      } else if (ch === "\x7f") { if (sh.line) { sh.line = sh.line.slice(0, -1); echo += "\b \b"; } }
      else if (ch >= " ") { sh.line += ch; echo += ch; }
    }
    send(sh.conn, { jsonrpc: "2.0", method: "event", params: { type: "shell.data", container: sh.box.c.id, data: { shell: p.shell, data: echo }, at: now() } });
    return { ok: true };
  },
  "shell.resize": () => ({ ok: true }),
  "shell.close": (p) => { shells.delete(p.shell); return { ok: true }; },

  "fs.ls": (p) => { const b = find(p.container); const root = (p.path || "/home/agent").replace(/\/$/, ""); const seen = new Map<string, any>(); for (const [f, v] of b.files) { if (!f.startsWith(root + "/")) continue; const rest = f.slice(root.length + 1); const name = p.recursive ? rest : rest.split("/")[0]; const dir = !p.recursive && rest.includes("/"); seen.set(name, { name, type: dir ? "dir" : "file", size: dir ? 0 : Buffer.byteLength(v) }); } return [...seen.values()]; },
  "fs.read": (p) => { const v = find(p.container).files.get(p.path); if (v === undefined) throw new RpcError(ERR.INVALID_PARAMS, `no such file: ${p.path}`); if (p.from_line || p.to_line) return { content: v.split("\n").slice((p.from_line || 1) - 1, p.to_line).join("\n") }; return { content: v }; },
  "fs.write": (p) => { const b = find(p.container); b.files.set(p.path, (p.append ? b.files.get(p.path) || "" : "") + p.content); return { path: p.path, bytes: Buffer.byteLength(p.content) }; },
  "fs.edit": (p) => { const b = find(p.container); const v = b.files.get(p.path); if (v === undefined) throw new RpcError(ERR.INVALID_PARAMS, `no such file: ${p.path}`); const i = v.indexOf(p.old); if (i < 0) throw new RpcError(ERR.INVALID_PARAMS, "old text not found"); if (v.indexOf(p.old, i + 1) >= 0) throw new RpcError(ERR.INVALID_PARAMS, "old text found more than once"); b.files.set(p.path, v.slice(0, i) + p.new + v.slice(i + p.old.length)); return { path: p.path, replaced: 1 }; },
  "fs.stat": (p) => { const b = find(p.container); const v = b.files.get(p.path); if (v !== undefined) return { path: p.path, type: "file", size: Buffer.byteLength(v), mtime: now() }; if ([...b.files.keys()].some((f) => f.startsWith(p.path.replace(/\/$/, "") + "/"))) return { path: p.path, type: "dir", size: 0, mtime: now() }; throw new RpcError(ERR.INVALID_PARAMS, `no such path: ${p.path}`); },
  "fs.mkdir": (p) => { find(p.container).files.set(p.path.replace(/\/$/, "") + "/.keep", ""); return { path: p.path }; },
  "fs.rm": (p) => { const b = find(p.container); let n = 0; for (const f of [...b.files.keys()]) if (f === p.path || (p.recursive && f.startsWith(p.path.replace(/\/$/, "") + "/"))) { b.files.delete(f); n++; } return { removed: n }; },
  "fs.move": (p) => { const b = find(p.container); const v = b.files.get(p.from); if (v === undefined) throw new RpcError(ERR.INVALID_PARAMS, `no such file: ${p.from}`); b.files.delete(p.from); b.files.set(p.to, v); return { from: p.from, to: p.to }; },
  "fs.find": (p) => { const b = find(p.container); const re = new RegExp("^" + p.pattern.split("**/").join("(.*/)?").split("*").join("[^/]*").replace(/\?/g, ".") + "$"); return [...b.files.entries()].filter(([f, v]) => (re.test(path.posix.basename(f)) || re.test(f)) && (!p.text || v.includes(p.text))).map(([f]) => f); },
  "fs.upload": (p) => { const b = find(p.container); const data = Buffer.from(p.data_b64, "base64").toString("latin1"); const prev = p.offset ? b.files.get(p.path) || "" : ""; b.files.set(p.path, prev + data); return { path: p.path, bytes: data.length, done: p.done !== false }; },
  "fs.download": (p) => { const v = find(p.container).files.get(p.path); if (v === undefined) throw new RpcError(ERR.INVALID_PARAMS, `no such file: ${p.path}`); const buf = Buffer.from(v, "latin1"); const off = p.offset || 0, len = p.length || 8388608; return { data_b64: buf.subarray(off, off + len).toString("base64"), size: buf.length, eof: off + len >= buf.length }; },

  "browser.open": (p, k) => { const b = running(p.container); guardControl(b, k); let t = activeTab(b); if (p.new_tab) { b.browser.tabs.forEach((x) => (x.active = false)); t = { id: rid("t"), url: "about:blank", title: "New Tab", active: true }; b.browser.tabs.push(t); } navigate(b, t, /^[a-z]+:/i.test(p.url) ? p.url : `https://${p.url}`, k.name); return { tab: t.id, url: t.url, title: t.title, status: 200 }; },
  "browser.search": (p, k) => { const b = running(p.container); guardControl(b, k); const t = activeTab(b); const base = { google: "https://www.google.com/search?q=", bing: "https://www.bing.com/search?q=", duckduckgo: "https://duckduckgo.com/search?q=" }[p.engine as string] || "https://www.google.com/search?q="; navigate(b, t, base + encodeURIComponent(p.query), k.name); return { query: p.query, results: fakeResults(p.query).slice(0, p.limit || 10) }; },
  "browser.read": (p) => { const b = running(p.container); const t = activeTab(b, p.tab); const q = t.url.includes("q=") ? decodeURIComponent(t.url.split("q=")[1]).replace(/\+/g, " ") : ""; const md = q ? `# Search: ${q}\n\n` + fakeResults(q).map((r, i) => `[${i + 1}] link "${r.title}" → ${r.url}\n${r.snippet}`).join("\n\n") : `# ${t.title}\nURL: ${t.url}\n\nThis is mock page content.\n\n[1] link "Home"\n[2] button "Continue"\n[3] textbox "Search"\n[4] link "Sign in"`; return { url: t.url, title: t.title, content: md.slice(0, p.max_chars || 40000) }; },
  "browser.dom": (p) => { const t = activeTab(running(p.container), p.tab); return { html: `<html><head><title>${esc(t.title)}</title></head><body><h1>${esc(t.title)}</h1><button>Continue</button></body></html>` }; },
  "browser.find": (p) => ({ matches: [{ ref: "ref:2", role: p.role || "button", text: p.text || "Continue", x: 140, y: 482 }] }),
  "browser.click": (p, k) => { const b = running(p.container); guardControl(b, k); b.browser.cursor = { x: p.x ?? 140, y: p.y ?? 482 }; const t = activeTab(b, p.tab); const m = /^ref:(\d+)$/.exec(p.selector || ""); if (m && t.url.includes("q=")) { const r = fakeResults(decodeURIComponent(t.url.split("q=")[1]))[Number(m[1]) - 1]; if (r) navigate(b, t, r.url, k.name); } return { clicked: p.selector ?? `${p.x},${p.y}`, url: t.url }; },
  "browser.hover": (p) => { const b = running(p.container); b.browser.cursor = { x: 300, y: 300 }; return { ok: true }; },
  "browser.type": (p, k) => { const b = running(p.container); guardControl(b, k); b.browser.typed = (p.append ? b.browser.typed : "") + p.text; return { typed: p.text.length, submitted: !!p.submit }; },
  "browser.press": (p, k) => { guardControl(running(p.container), k); return { pressed: p.key }; },
  "browser.select": (p, k) => { guardControl(running(p.container), k); return { selected: p.value }; },
  "browser.scroll": (p) => { running(p.container); return { direction: p.direction || "down", amount: p.amount || 800 }; },
  "browser.wait": (p) => { running(p.container); return { ok: true, waited_ms: 120 }; },
  "browser.screenshot": (p) => { const f = frame(running(p.container)); return { mime: f.mime, data_b64: f.data_b64, w: f.w, h: f.h }; },
  "browser.eval": (p, k) => { guardControl(running(p.container), k); return { result: p.js.includes("document.title") ? activeTab(find(p.container)).title : null }; },
  "browser.back": (p, k) => { const b = running(p.container); guardControl(b, k); const t = activeTab(b, p.tab); const h = b.browser.history[t.id]; if (h && h.length > 1) { h.pop(); t.url = h[h.length - 1]; t.title = t.url; syncBrowserMeta(b); } return { url: t.url }; },
  "browser.forward": (p) => ({ url: activeTab(running(p.container), p.tab).url }),
  "browser.reload": (p) => ({ url: activeTab(running(p.container), p.tab).url }),
  "browser.tabs": (p) => running(p.container).browser.tabs,
  "browser.tab_new": (p, k) => { const b = running(p.container); b.browser.tabs.forEach((x) => (x.active = false)); const t: Tab = { id: rid("t"), url: "about:blank", title: "New Tab", active: true }; b.browser.tabs.push(t); b.browser.history[t.id] = ["about:blank"]; if (p.url && p.url !== "about:blank") navigate(b, t, p.url, k.name); syncBrowserMeta(b); emit("browser.tabs", b.c.id, b.browser.tabs); return t; },
  "browser.tab_switch": (p) => { const b = running(p.container); const t = activeTab(b, p.tab); b.browser.tabs.forEach((x) => (x.active = x.id === t.id)); syncBrowserMeta(b); emit("browser.tabs", b.c.id, b.browser.tabs); return t; },
  "browser.tab_close": (p) => { const b = running(p.container); b.browser.tabs = b.browser.tabs.filter((x) => x.id !== p.tab); if (!b.browser.tabs.length) b.browser.tabs.push({ id: rid("t"), url: "about:blank", title: "New Tab", active: true }); if (!b.browser.tabs.some((x) => x.active)) b.browser.tabs[0].active = true; syncBrowserMeta(b); emit("browser.tabs", b.c.id, b.browser.tabs); return { closed: p.tab }; },
  "browser.download": (p) => { const b = running(p.container); const dest = p.path || `/home/agent/Downloads/${path.posix.basename(new URL(p.url).pathname) || "file"}`; b.files.set(dest, `(mock download of ${p.url})`); return { path: dest, bytes: 1024 }; },
  "browser.cookies": (p) => ({ signed_in: [...running(p.container).browser.signedIn] }),
  "browser.signin": (p, k) => {
    const b = running(p.container);
    const urls: Record<string, string> = { google: "https://accounts.google.com/signin", github: "https://github.com/login", microsoft: "https://login.microsoftonline.com/" };
    const url = urls[p.site] || p.site;
    navigate(b, activeTab(b), url, k.name);
    setControl(b, "requested", undefined, `Sign in to ${p.site}${p.reason ? ` (${p.reason})` : ""}`);
    return { url, screen: "requested", note: "The user signs in through the Mini screen. Poll screen.state until it is 'none', then check browser.cookies." };
  },

  "screen.frame": (p) => frame(running(p.container), p.max_width),
  "screen.size": (p) => { const b = find(p.container); if (p.width && p.height) b.c.screen = { ...b.c.screen, width: p.width, height: p.height }; return { width: b.c.screen.width, height: b.c.screen.height }; },
  "screen.subscribe": (p, _k, c) => {
    const b = running(p.container);
    clearInterval(c.screens.get(b.c.id));
    const fps = Math.max(1, Math.min(30, p.fps || 10));
    let last = "";
    const tick = () => { if (!boxes.has(b.c.id)) return; const f = frame(b, p.max_width); if (f.data_b64 === last) return; last = f.data_b64; send(c, { jsonrpc: "2.0", method: "event", params: { type: "screen.frame", container: b.c.id, data: f, at: now() } }); };
    c.screens.set(b.c.id, setInterval(tick, 1000 / fps));
    tick();
    return { container: b.c.id, fps };
  },
  "screen.unsubscribe": (p, _k, c) => { const id = find(p.container).c.id; clearInterval(c.screens.get(id)); c.screens.delete(id); return { ok: true }; },
  "screen.state": (p) => { const b = find(p.container); return { state: b.c.screen.control, controller: b.c.screen.controller, reason: b.c.screen.reason }; },
  "screen.request_takeover": (p) => { const b = find(p.container); setControl(b, "requested", undefined, p.reason); return { state: "requested" }; },
  "screen.takeover": (p, k) => { const b = find(p.container); if (b.c.screen.control === "user" && b.c.screen.controller !== k.id) throw new RpcError(ERR.CONTROL_HELD, "control held by another client"); setControl(b, "user", k.id); return { state: "user" }; },
  "screen.release": (p) => { const b = find(p.container); if (/accounts\.google/.test(activeTab(b).url)) b.browser.signedIn.add("google.com"); setControl(b, "none"); b.logs.push(`${now()} control released${p.note ? `: ${p.note}` : ""}`); return { state: "none" }; },
  "screen.input": (p, k) => {
    const b = running(p.container);
    if (b.c.screen.control === "user" && b.c.screen.controller !== k.id) throw new RpcError(ERR.CONTROL_HELD, "control held by another client");
    if (b.c.screen.control !== "user" && !k.scopes.includes("agent") && !k.scopes.includes("admin")) throw new RpcError(ERR.FORBIDDEN, "take control first (screen.takeover)");
    if (p.x !== undefined && p.y !== undefined) b.browser.cursor = { x: p.x, y: p.y };
    if (p.kind === "text") b.browser.typed += p.text || "";
    if (p.kind === "key" && p.key === "Backspace") b.browser.typed = b.browser.typed.slice(0, -1);
    return { ok: true };
  },

  "net.rules": (p) => find(p.container).rules,
  "net.set_rules": (p) => { const b = find(p.container); b.rules = { default: p.default || "allow", rules: p.rules }; return b.rules; },
  "net.log": (p) => find(p.container).net.filter((e) => !p.host || e.host.includes(p.host)).slice(-(p.limit || 200)),

  "keys.create": (p) => {
    const secret = "mk_" + crypto.randomBytes(32).toString("base64url");
    const k: Key = { id: rid("k"), name: p.name, scopes: p.scopes?.length ? p.scopes : ["agent", "screen.view", "screen.control"], containers: (p.containers || []).map((x: string) => find(x).c.id), can_create: p.can_create !== false, created_at: now(), hash: hash(secret) };
    keys.push(k); saveKeys();
    const { hash: _h, ...info } = k;
    return { ...info, key: secret };
  },
  "keys.ls": () => keys.map(({ hash: _h, ...k }) => k),
  "keys.revoke": (p) => { const i = keys.findIndex((k) => k.id === p.key && k.id !== "k_admin"); if (i < 0) throw new RpcError(ERR.INVALID_PARAMS, "key not found"); keys.splice(i, 1); saveKeys(); return { revoked: p.key }; },
};

function stats(b: Box) {
  return { container: b.c.id, ram_mb: Math.round(b.ram), ram_limit_mb: b.c.ram_gb * 1024, cpu_pct: Math.round(b.cpu), disk_mb: 600 + b.files.size * 3, disk_limit_mb: b.c.disk_gb * 1024, net_rx: b.rx, net_tx: b.tx };
}

function summarize(m: MethodDef, p: any): string {
  const short = m.name.split(".")[1];
  const arg = p.url ?? p.query ?? p.cmd ?? p.path ?? p.selector ?? p.text ?? p.key ?? p.js ?? p.from ?? "";
  return `${m.group === "browser" ? short : m.name.replace(".", " ")}${arg ? " " + String(arg).slice(0, 80) : ""}`;
}

function checkParams(m: MethodDef, p: any) {
  for (const r of m.params.required || []) if (p[r] === undefined || p[r] === null || p[r] === "") throw new RpcError(ERR.INVALID_PARAMS, `missing param: ${r}`);
  const props = m.params.properties || {};
  for (const k of Object.keys(p)) if (!props[k]) throw new RpcError(ERR.INVALID_PARAMS, `unknown param: ${k}`);
}

function hasScope(k: Key, s: string) { return k.scopes.includes("admin") || k.scopes.includes(s); }

async function dispatch(c: Conn, msg: any) {
  const reply = (r: any) => msg.id !== undefined && send(c, { jsonrpc: "2.0", id: msg.id, ...r });
  try {
    if (msg.jsonrpc !== "2.0" || typeof msg.method !== "string") throw new RpcError(ERR.INVALID_REQUEST, "invalid request");
    const m = methodByName.get(msg.method);
    if (!m) throw new RpcError(ERR.METHOD_NOT_FOUND, `method not found: ${msg.method}`);
    const p = msg.params || {};
    if (m.name === "system.hello") {
      if (p.protocol !== PROTOCOL_VERSION) throw new RpcError(ERR.INVALID_REQUEST, "unsupported protocol", { supported: [PROTOCOL_VERSION] });
      const k = keys.find((x) => x.hash === hash(String(p.key || "")));
      if (!k) throw new RpcError(ERR.UNAUTHENTICATED, "invalid key");
      c.key = k; k.last_used_at = now();
      return reply({ result: { engine: "minid-mock", version: "0.1.0", protocol: PROTOCOL_VERSION, key: { id: k.id, name: k.name, scopes: k.scopes } } });
    }
    if (!c.key) throw new RpcError(ERR.UNAUTHENTICATED, "call system.hello first");
    if (!hasScope(c.key, m.scope)) throw new RpcError(ERR.FORBIDDEN, `needs scope ${m.scope}`);
    if (p.container === undefined && process.env.MINI_CONTAINER && m.params.properties?.container) p.container = process.env.MINI_CONTAINER;
    checkParams(m, p);
    if (p.container !== undefined && !allowedContainer(c.key, find(p.container).c.id)) throw new RpcError(ERR.FORBIDDEN, "key not allowed for this container");
    const h = handlers[m.name];
    if (!h) throw new RpcError(ERR.INTERNAL, `not implemented in mock: ${m.name}`);
    let result: any, err: RpcError | undefined;
    try { result = await h(p, c.key, c); } catch (e) { err = e as RpcError; }
    if (m.step && p.container !== undefined && boxes.has(find(p.container).c.id)) {
      const b = find(p.container);
      const st: Step = { container: b.c.id, n: b.steps.length + 1, method: m.name, summary: summarize(m, p), by: c.key.name, at: now(), ok: !err, error: err?.message, snapshot: "" };
      st.snapshot = snap(b, undefined, st.n).id;
      b.steps.push(st); b.c.steps = b.steps.length;
      emit("step.added", b.c.id, st);
    }
    if (err) throw err;
    reply({ result });
  } catch (e) {
    const er = e instanceof RpcError ? e : new RpcError(ERR.INTERNAL, (e as Error).message);
    reply({ error: { code: er.code, message: er.message, ...(er.data ? { data: er.data } : {}) } });
  }
}

// ── server ──────────────────────────────────────────────────────────────
export function startMock(sockPath = socketPath()) {
  loadKeys();
  if (process.platform !== "win32") {
    fs.mkdirSync(path.dirname(sockPath), { recursive: true });
    try { fs.unlinkSync(sockPath); } catch {}
  }
  const server = net.createServer((sock) => {
    const c: Conn = { sock, subs: new Set(), screens: new Map() };
    conns.add(c);
    const dec = new FrameDecoder((m) => dispatch(c, m), () => sock.destroy());
    sock.on("data", (d) => dec.push(d));
    sock.on("close", () => { conns.delete(c); c.screens.forEach((t) => clearInterval(t)); for (const [id, sh] of shells) if (sh.conn === c) shells.delete(id); });
    sock.on("error", () => {});
  });
  server.listen(sockPath, () => {
    if (process.platform !== "win32") fs.chmodSync(sockPath, 0o600);
    console.log(`mini mock engine on ${sockPath}\nadmin key: ${adminKeyPath()}\n${METHODS.length} methods`);
  });
  // stats ticker
  setInterval(() => {
    for (const b of boxes.values()) {
      if (b.c.status !== "running") continue;
      b.cpu = Math.max(1, b.cpu * 0.7 + Math.random() * 4);
      b.ram = Math.min(b.c.ram_gb * 1024 - 50, Math.max(300, b.ram + (Math.random() - 0.45) * 40));
      emit("container.stats", b.c.id, stats(b));
    }
  }, 2000);
  if (process.env.MINI_MOCK_SEED !== "0") seed();
  return server;
}

function seed() {
  const a = makeBox("research", { ram_gb: 5 });
  const t = a.browser.tabs[0];
  navigate(a, t, "https://www.google.com/search?q=best+rust+async+runtime", "Claude Code");
  for (const [method, summary] of [["browser.search", "search best rust async runtime"], ["browser.click", "click ref:1"], ["exec.run", "run cargo new demo"], ["fs.write", "write /home/agent/demo/src/main.rs"]] as const) {
    a.steps.push({ container: a.c.id, n: a.steps.length + 1, method, summary, by: "Claude Code", at: now(), ok: true, snapshot: snap(a, undefined, a.steps.length + 1).id });
  }
  a.c.steps = a.steps.length; a.ram = 1240; a.cpu = 12;
  const b = makeBox("shopping", { ram_gb: 3 });
  navigate(b, b.browser.tabs[0], "https://accounts.google.com/signin", "Codex");
  setControl(b, "requested", undefined, "Sign in to Google");
  b.ram = 610;
}

const isMain = (() => { try { return import.meta.url === new URL(process.argv[1], "file://").href || process.argv[1]?.endsWith("engine.ts") || process.argv[1]?.endsWith("mock-engine.mjs"); } catch { return false; } })();
if (isMain) startMock();
