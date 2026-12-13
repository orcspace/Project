// mini — command line for Mini. Every protocol method is a command, generated from proto/methods.ts.
//   mini new research --ram_gb 5
//   mini run research "ls -la"
//   mini open research https://example.com
//   mini browser.read research
//   mini connect "Claude Code"
import fs from "node:fs";
import path from "node:path";
import { MiniClient, MiniError, METHODS, methodByName, agentPrompt, mcpConfig, claudeCodeCommand, type MethodDef, type JsonSchema } from "@mini/proto";

const argv = process.argv.slice(2);
const c = (n: number) => (s: string) => (process.stdout.isTTY ? `\x1b[${n}m${s}\x1b[0m` : s);
const dim = c(2), bold = c(1), green = c(32), red = c(31), cyan = c(36);

const byAlias = new Map(METHODS.filter((m) => m.alias).map((m) => [m.alias!, m]));

function resolve(args: string[]): { m?: MethodDef; rest: string[] } {
  const [a, b, ...more] = args;
  if (!a) return { rest: [] };
  if (methodByName.has(a)) return { m: methodByName.get(a), rest: [b, ...more].filter((x) => x !== undefined) };
  if (b && methodByName.has(`${a}.${b}`)) return { m: methodByName.get(`${a}.${b}`), rest: more };
  if (byAlias.has(a)) return { m: byAlias.get(a), rest: [b, ...more].filter((x) => x !== undefined) };
  return { rest: args };
}

function coerce(v: string, s?: JsonSchema): unknown {
  if (!s) return v;
  if (s.type === "integer" || s.type === "number") return Number(v);
  if (s.type === "boolean") return v !== "false" && v !== "0";
  if (s.type === "array") return v.startsWith("[") ? JSON.parse(v) : v.split(",");
  if (s.type === "object") return JSON.parse(v);
  return v;
}

function parse(m: MethodDef, rest: string[]) {
  const props = m.params.properties || {};
  const params: Record<string, unknown> = {};
  const pos: string[] = [];
  let json = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--json") { json = true; continue; }
    if (a.startsWith("--")) {
      const [k0, inline] = a.slice(2).split("=", 2);
      const k = k0.replace(/-/g, "_");
      const s = props[k];
      if (!s) throw new Error(`unknown option --${k0} for ${m.name}. Try: mini help ${m.name}`);
      const v = inline ?? (s.type === "boolean" && (rest[i + 1] === undefined || rest[i + 1].startsWith("--")) ? "true" : rest[++i]);
      params[k] = coerce(v, s);
    } else pos.push(a);
  }
  const names = m.cli || [];
  names.forEach((n, i) => {
    if (pos[i] === undefined) return;
    // last positional swallows the rest (commands, text)
    const v = i === names.length - 1 ? pos.slice(i).join(" ") : pos[i];
    params[n] = coerce(v, props[n]);
  });
  if (!params.container && props.container && process.env.MINI_CONTAINER) params.container = process.env.MINI_CONTAINER;
  return { params, json };
}

function usage(m: MethodDef) {
  const props = m.params.properties || {};
  const req = new Set(m.params.required || []);
  const pos = (m.cli || []).map((n) => (req.has(n) ? `<${n}>` : `[${n}]`)).join(" ");
  const opts = Object.entries(props).filter(([k]) => !(m.cli || []).includes(k)).map(([k, s]) => `  --${k.padEnd(14)} ${dim(s.description || "")}${s.default !== undefined ? dim(` (default ${JSON.stringify(s.default)})`) : ""}`);
  return `${bold(`mini ${m.alias || m.name} ${pos}`)}\n  ${m.summary}${m.alias ? dim(`\n  also: mini ${m.name}`) : ""}\n${opts.join("\n")}`;
}

function help(topic?: string) {
  if (topic) {
    const m = methodByName.get(topic) || byAlias.get(topic);
    if (m) return console.log(usage(m));
    const g = METHODS.filter((x) => x.group === topic);
    if (g.length) return console.log(g.map(usage).join("\n\n"));
  }
  console.log(`${bold("mini")} — isolated Linux computers for AI agents\n\n${bold("Usage")}  mini <command> [args] [--option value] [--json]\n`);
  const groups = [...new Set(METHODS.map((m) => m.group))];
  for (const g of groups) {
    console.log(cyan(g));
    for (const m of METHODS.filter((x) => x.group === g)) console.log(`  ${(m.alias || m.name).padEnd(24)} ${dim(m.summary)}`);
  }
  console.log(`${cyan("extra")}\n  ${"connect [name]".padEnd(24)} ${dim("Make an agent key and print MCP config + prompt")}\n  ${"shell <container>".padEnd(24)} ${dim("Interactive terminal in a container")}\n  ${"watch [container]".padEnd(24)} ${dim("Print live events")}\n  ${"mock".padEnd(24)} ${dim("Run the mock engine (dev)")}\n\nHelp for one command: mini help <command|group>`);
}

function print(m: MethodDef, r: any, json: boolean) {
  if (json || !process.stdout.isTTY) return console.log(JSON.stringify(r, null, 2));
  if (m.name === "container.ls") {
    if (!r.length) return console.log(dim("no containers — mini new"));
    for (const x of r) console.log(`${x.status === "running" ? green("●") : dim("○")} ${bold(x.name.padEnd(16))} ${dim(x.id)}  ${x.ram_gb} GB  ${x.cpus} CPU  ${x.steps} steps  ${dim(x.browser?.url || "")}${x.screen?.control !== "none" ? "  " + red(x.screen.control) : ""}`);
    return;
  }
  if (m.name === "exec.run") { process.stdout.write(r.stdout); if (r.stderr) process.stderr.write(r.stderr); process.exitCode = r.exit_code; return; }
  if (m.name === "fs.read") return console.log(r.content);
  if (m.name === "browser.read") return console.log(r.content);
  if (m.name === "browser.search") return r.results.forEach((x: any, i: number) => console.log(`${bold(`${i + 1}. ${x.title}`)}\n   ${cyan(x.url)}\n   ${dim(x.snippet)}`));
  if (m.name === "steps.ls") return r.forEach((s: any) => console.log(`${String(s.n).padStart(3)} ${s.ok ? green("✓") : red("✗")} ${s.summary} ${dim(`· ${s.by} · ${s.at.slice(11, 19)}`)}`));
  if ((m.name === "screen.frame" || m.name === "browser.screenshot") && r.data_b64) {
    const ext = r.mime === "image/svg+xml" ? "svg" : r.mime === "image/jpeg" ? "jpg" : "png";
    const file = path.resolve(`mini-screen-${Date.now()}.${ext}`);
    fs.writeFileSync(file, Buffer.from(r.data_b64, "base64"));
    return console.log(`saved ${file} (${r.w}×${r.h})`);
  }
  console.log(JSON.stringify(r, null, 2));
}

async function connectCmd(name = "Agent") {
  const mini = await MiniClient.connect({ client: { name: "mini-cli" } });
  const k = await mini.call("keys.create", { name });
  mini.close();
  const mcpBin = process.env.MINI_MCP_BIN || "mini-mcp";
  const b = { key: k.key, keyName: name, mcpCommand: mcpBin };
  console.log(`${bold("Key")} (shown once)\n${k.key}\n\n${bold("MCP config")}\n${JSON.stringify(mcpConfig(b), null, 2)}\n\n${bold("Claude Code")}\n${claudeCodeCommand(b)}\n\n${bold("Prompt for the agent")}\n${agentPrompt({})}`);
}

async function shellCmd(container: string) {
  const mini = await MiniClient.connect({ client: { name: "mini-cli" } });
  const { shell } = await mini.call("shell.open", { container, cols: process.stdout.columns || 120, rows: process.stdout.rows || 32 });
  mini.on("shell.data", (e: any) => e.data.shell === shell && process.stdout.write(e.data.data));
  mini.on("shell.exit", () => process.exit(0));
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  process.stdin.on("data", (d) => {
    if (d[0] === 4) { mini.call("shell.close", { shell }).finally(() => process.exit(0)); return; } // Ctrl-D
    mini.call("shell.write", { shell, data: d.toString("utf8") });
  });
}

async function watchCmd(container?: string) {
  const mini = await MiniClient.connect({ client: { name: "mini-cli" } });
  await mini.call("events.subscribe", container ? { container } : {});
  mini.on("event", (e: any) => e.type !== "container.stats" && console.log(`${dim(e.at.slice(11, 19))} ${cyan(e.type)} ${JSON.stringify(e.data).slice(0, 160)}`));
}

async function main() {
  const [first, ...more] = argv;
  if (!first || first === "help" || first === "--help" || first === "-h") return help(more[0]);
  if (first === "--version") return console.log("mini 0.1.0");
  if (first === "connect") return connectCmd(more.join(" ") || undefined);
  if (first === "shell") return shellCmd(more[0]);
  if (first === "watch") return watchCmd(more[0]);
  if (first === "mock") { const { startMock } = await import("../../proto/src/mock/engine.ts"); startMock(); return; }
  const { m, rest } = resolve(argv);
  if (!m) { console.error(red(`unknown command: ${first}`) + "\nmini help"); process.exitCode = 2; return; }
  if (rest[0] === "--help" || rest[0] === "-h") return console.log(usage(m));
  const { params, json } = parse(m, rest);
  const mini = await MiniClient.connect({ client: { name: "mini-cli", version: "0.1.0" } });
  try {
    print(m, await mini.call(m.name, params), json);
  } finally {
    mini.close();
  }
}

main().catch((e) => {
  console.error(red(e instanceof MiniError ? `error ${e.code}: ${e.message}` : String(e?.message || e)));
  process.exitCode = 1;
});
