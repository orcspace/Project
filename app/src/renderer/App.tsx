import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { METHODS, type MethodDef } from "@mini/proto/src/methods.ts";
import { agentPrompt, mcpConfig, claudeCodeCommand } from "@mini/proto/src/prompt.ts";
import type { Container, Step, Stats, NetEntry, Preview } from "@mini/proto/src/types.ts";
import { defineMiniScreen, type MiniScreen, type MiniTransport } from "../sdk/mini-screen";
import { ACTIONS, DEFAULTS, PRESETS, applyTheme, comboFromEvent, merge, prettyCombo, resolvedMode, type ActionId, type Settings } from "./settings";

type McpLaunch = { command: string; args: string[]; env: Record<string, string> };
declare global {
  interface Window {
    miniHost: {
      call(method: string, params?: Record<string, unknown>): Promise<{ ok: boolean; result?: any; error?: { code: number; message: string } }>;
      info(): Promise<{ connected: boolean; mock: boolean; socket: string; platform: string; version: string; mcp: McpLaunch }>;
      onEvent(fn: (e: any) => void): () => void;
      settings: { get(): Promise<Partial<Settings>>; set(s: Settings): Promise<boolean> };
      copy(text: string): Promise<void>;
      platform: string;
    };
  }
  namespace JSX { interface IntrinsicElements { "mini-screen": any } }
}

defineMiniScreen();
const host = window.miniHost;
async function call<T = any>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = await host.call(method, params);
  if (!r.ok) throw new Error(r.error?.message || "error");
  return r.result;
}
const transport: MiniTransport = { call, onEvent: (fn) => host.onEvent(fn) };

// ── small UI bits ───────────────────────────────────────────────────────
const Icon = ({ d, size = 16 }: { d: string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const I = {
  plus: "M12 5v14M5 12h14", search: "M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM21 21l-4.3-4.3", gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  plug: "M9 2v6M15 2v6M6 8h12v4a6 6 0 0 1-12 0zM12 18v4", hand: "M18 11V6a2 2 0 0 0-4 0v5M14 10V4a2 2 0 0 0-4 0v6M10 10.5V6a2 2 0 0 0-4 0v8a8 8 0 0 0 16 0v-3a2 2 0 0 0-4 0",
  back: "M15 18l-6-6 6-6", fwd: "M9 18l6-6-6-6", reload: "M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5", undo: "M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8", sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z", camera: "M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", x: "M18 6L6 18M6 6l12 12", copy: "M20 9h-9a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2v-9a2 2 0 0 0-2-2zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1",
  dots: "M12 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM19 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2zM5 13a1 1 0 1 0 0-2 1 1 0 0 0 0 2z", layout: "M3 3h18v18H3zM9 3v18M3 15h6",
};

const Bar = ({ value, max, tone }: { value: number; max: number; tone?: string }) => (
  <div className="bar"><div style={{ width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%`, background: tone }} /></div>
);

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => { const h = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", h); return () => window.removeEventListener("keydown", h); }, [onClose]);
  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className={`modal ${wide ? "wide" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head"><span>{title}</span><button className="icon" onClick={onClose}><Icon d={I.x} /></button></div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

function CopyBlock({ label, text, mono = true }: { label: string; text: string; mono?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="copyblock">
      <div className="copyhead"><span>{label}</span><button className="ghost sm" onClick={() => { host.copy(text); setDone(true); setTimeout(() => setDone(false), 1200); }}><Icon d={I.copy} size={13} /> {done ? "Скопировано" : "Копировать"}</button></div>
      <pre className={mono ? "mono" : ""}>{text}</pre>
    </div>
  );
}

// ── App ─────────────────────────────────────────────────────────────────
export function App() {
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [info, setInfo] = useState<{ mock: boolean; connected: boolean; mcp: McpLaunch; socket: string } | null>(null);
  const [containers, setContainers] = useState<Container[]>([]);
  const [stats, setStats] = useState<Record<string, Stats>>({});
  const [sel, setSel] = useState<string | null>(null);
  const [steps, setSteps] = useState<Step[]>([]);
  const [net, setNet] = useState<NetEntry[]>([]);
  const [previews, setPreviews] = useState<Preview[]>([]);
  const [modal, setModal] = useState<null | "palette" | "settings" | "connect" | "new">(null);
  const [toast, setToast] = useState<string | null>(null);
  const [controlling, setControlling] = useState(false);

  const current = containers.find((c) => c.id === sel) || null;
  const say = useCallback((t: string) => { setToast(t); setTimeout(() => setToast(null), 2600); }, []);
  const safe = useCallback(async (fn: () => Promise<unknown>, okText?: string) => { try { await fn(); if (okText) say(okText); } catch (e) { say((e as Error).message); } }, [say]);

  const save = useCallback((s: Settings) => { setSettings(s); applyTheme(s); host.settings.set(s); }, []);
  const patch = useCallback((p: Partial<Settings>) => save(merge({ ...settings, ...p })), [settings, save]);
  const patchLayout = useCallback((p: Partial<Settings["layout"]>) => patch({ layout: { ...settings.layout, ...p } }), [settings, patch]);

  const refresh = useCallback(async () => {
    const list = await call<Container[]>("container.ls");
    setContainers(list);
    setSel((s) => (s && list.some((c) => c.id === s) ? s : list[0]?.id ?? null));
  }, []);

  useEffect(() => {
    host.settings.get().then((s) => { const m = merge(s); setSettings(m); applyTheme(m); });
    host.info().then(setInfo);
    refresh();
    return host.onEvent((e) => {
      if (e.type === "container.stats") setStats((s) => ({ ...s, [e.data.container]: e.data }));
      if (["container.status", "container.removed", "screen.state", "browser.tabs", "steps.rewound", "step.added", "preview.decided"].includes(e.type)) refresh();
      if (e.type === "preview.created") setPreviews((p) => [...p, e.data]);
      if (e.type === "preview.decided") setPreviews((p) => p.filter((x) => x.id !== e.data.id));
    });
  }, [refresh]);

  useEffect(() => {
    if (!sel) return;
    const load = () => { call<Step[]>("steps.ls", { container: sel }).then(setSteps).catch(() => {}); call<NetEntry[]>("net.log", { container: sel, limit: 100 }).then(setNet).catch(() => {}); };
    load();
    const off = host.onEvent((e) => {
      if (e.container !== sel) return;
      if (e.type === "step.added") setSteps((s) => [...s, e.data]);
      if (e.type === "steps.rewound") load();
      if (e.type === "net.request") setNet((n) => [...n.slice(-99), e.data]);
    });
    return off;
  }, [sel]);

  // ── actions ─────────────────────────────────────────────────────────
  const screenRef = useRef<MiniScreen | null>(null);
  const urlRef = useRef<HTMLInputElement | null>(null);
  const run: Record<ActionId, () => void> = {
    palette: () => setModal("palette"),
    newContainer: () => setModal("new"),
    connectAgent: () => setModal("connect"),
    settings: () => setModal("settings"),
    toggleTheme: () => patch({ theme: resolvedMode(settings) === "dark" ? "light" : "dark" }),
    toggleSidebar: () => patchLayout({ sidebar: !settings.layout.sidebar }),
    toggleSteps: () => patchLayout({ steps: !settings.layout.steps }),
    toggleTerminal: () => patchLayout({ terminal: !settings.layout.terminal }),
    takeControl: () => current && safe(() => screenRef.current!.setControl(!controlling)),
    rewindLast: () => current && safe(() => call("steps.rewind", { container: current.id }), "Последний шаг откачен"),
    snapshot: () => current && safe(() => call("snapshot.create", { container: current.id, label: "вручную" }), "Снимок сохранён"),
    reset: () => current && confirm(`Сбросить «${current.name}» к чистой системе? Вход в аккаунты в браузере останется.`) && safe(() => call("container.reset", { container: current.id }), "Контейнер сброшен"),
    focusUrl: () => urlRef.current?.focus(),
    nextContainer: () => { const i = containers.findIndex((c) => c.id === sel); if (containers.length) setSel(containers[(i + 1) % containers.length].id); },
    prevContainer: () => { const i = containers.findIndex((c) => c.id === sel); if (containers.length) setSel(containers[(i - 1 + containers.length) % containers.length].id); },
    zoomIn: () => patch({ fontSize: Math.min(20, settings.fontSize + 1) }),
    zoomOut: () => patch({ fontSize: Math.max(10, settings.fontSize - 1) }),
  };
  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "MINI-SCREEN" && screenRef.current?.controlling) return;
      const combo = comboFromEvent(e);
      const hit = (Object.entries(settings.hotkeys) as [ActionId, string][]).find(([, c]) => c === combo);
      if (hit) { e.preventDefault(); runRef.current[hit[0]](); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [settings.hotkeys]);

  const L = settings.layout;
  const cols = [L.sidebar ? `${L.sidebarWidth}px` : "", L.steps && L.stepsSide === "left" ? `${L.stepsWidth}px` : "", "1fr", L.steps && L.stepsSide === "right" ? `${L.stepsWidth}px` : ""].filter(Boolean).join(" ");

  return (
    <div className={`app ${host.platform}`}>
      <header className="titlebar">
        <div className="brand"><span className="logo" />Mini{info?.mock && <span className="pill">мок-движок</span>}</div>
        <button className="search" onClick={run.palette}><Icon d={I.search} size={14} /> Команды, контейнеры, инструменты <kbd>{prettyCombo(settings.hotkeys.palette)}</kbd></button>
        <div className="actions">
          <button className="ghost" onClick={run.connectAgent}><Icon d={I.plug} size={15} /> Подключить агента</button>
          <button className="icon" title={ACTIONS.toggleTheme} onClick={run.toggleTheme}><Icon d={resolvedMode(settings) === "dark" ? I.sun : I.moon} /></button>
          <button className="icon" title={ACTIONS.settings} onClick={run.settings}><Icon d={I.gear} /></button>
        </div>
      </header>

      <main className="grid" style={{ gridTemplateColumns: cols }}>
        {L.sidebar && <Sidebar containers={containers} stats={stats} sel={sel} onSel={setSel} onNew={run.newContainer} />}
        {L.steps && L.stepsSide === "left" && <StepsPanel steps={steps} net={net} previews={previews} current={current} safe={safe} />}
        <section className="center">
          {current ? (
            <>
              <BrowserBar c={current} urlRef={urlRef} safe={safe} controlling={controlling} onControl={run.takeControl} onShot={run.snapshot} onRewind={run.rewindLast} />
              {current.screen.control === "requested" && !controlling && (
                <div className="ask"><Icon d={I.hand} /> <span>{current.screen.reason || "Агент просит взять управление"}</span><button className="primary sm" onClick={run.takeControl}>Взять управление</button></div>
              )}
              <ScreenView key={current.id} c={current} settings={settings} screenRef={screenRef} onControl={setControlling} />
              {L.terminal && <TerminalPanel key={`t-${current.id}`} c={current} height={L.terminalHeight} settings={settings} />}
            </>
          ) : (
            <div className="empty"><div className="logo big" /><h2>Нет контейнеров</h2><p>Создайте изолированный компьютер для агента.</p><button className="primary" onClick={run.newContainer}><Icon d={I.plus} /> Новый контейнер</button></div>
          )}
        </section>
        {L.steps && L.stepsSide === "right" && <StepsPanel steps={steps} net={net} previews={previews} current={current} safe={safe} />}
      </main>

      <footer className="status">
        <span className={`dot ${info?.connected !== false ? "ok" : "bad"}`} />{info?.mock ? "Мок-движок" : "Движок minid"} · {containers.length} контейнеров
        {current && stats[current.id] && <span className="mono"> · {current.name}: {stats[current.id].ram_mb} / {stats[current.id].ram_limit_mb} МБ · CPU {stats[current.id].cpu_pct}%</span>}
        <span className="grow" />
        <button className="ghost xs" onClick={run.toggleSidebar}>Контейнеры</button>
        <button className="ghost xs" onClick={run.toggleSteps}>Шаги</button>
        <button className="ghost xs" onClick={run.toggleTerminal}>Терминал</button>
      </footer>

      {modal === "palette" && <Palette onClose={() => setModal(null)} run={run} settings={settings} containers={containers} onSel={setSel} current={current} say={say} />}
      {modal === "settings" && <SettingsModal settings={settings} save={save} onClose={() => setModal(null)} />}
      {modal === "connect" && <ConnectModal onClose={() => setModal(null)} mcp={info?.mcp || { command: "mini-mcp", args: [], env: {} }} current={current} />}
      {modal === "new" && <NewModal onClose={() => setModal(null)} onCreated={(c) => { refresh().then(() => setSel(c.id)); say(`Контейнер «${c.name}» создан`); }} />}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

// ── sidebar ─────────────────────────────────────────────────────────────
function Sidebar({ containers, stats, sel, onSel, onNew }: { containers: Container[]; stats: Record<string, Stats>; sel: string | null; onSel: (id: string) => void; onNew: () => void }) {
  return (
    <aside className="panel sidebar">
      <div className="panel-head"><span>Контейнеры</span><button className="icon sm" title="Новый" onClick={onNew}><Icon d={I.plus} size={15} /></button></div>
      <div className="list">
        {containers.map((c) => {
          const st = stats[c.id];
          return (
            <button key={c.id} className={`item ${c.id === sel ? "active" : ""}`} onClick={() => onSel(c.id)}>
              <div className="row"><span className={`dot ${c.status === "running" ? "ok" : "off"}`} /><span className="name">{c.name}</span>{c.screen.control !== "none" && <span className={`tag ${c.screen.control}`}>{c.screen.control === "user" ? "вы" : "ждёт вас"}</span>}</div>
              <div className="url">{c.browser.url && c.browser.url !== "about:blank" ? c.browser.url.replace(/^https?:\/\//, "") : "пустая вкладка"}</div>
              <div className="meters">
                <div><span>RAM</span><Bar value={st?.ram_mb ?? 0} max={c.ram_gb * 1024} /><span className="mono">{st ? (st.ram_mb / 1024).toFixed(1) : "–"}/{c.ram_gb} ГБ</span></div>
                <div><span>CPU</span><Bar value={st?.cpu_pct ?? 0} max={100 * c.cpus} /><span className="mono">{st?.cpu_pct ?? "–"}%</span></div>
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}

// ── browser bar + screen ────────────────────────────────────────────────
function BrowserBar({ c, urlRef, safe, controlling, onControl, onShot, onRewind }: { c: Container; urlRef: React.MutableRefObject<HTMLInputElement | null>; safe: (fn: () => Promise<unknown>, ok?: string) => void; controlling: boolean; onControl: () => void; onShot: () => void; onRewind: () => void }) {
  const [url, setUrl] = useState(c.browser.url || "");
  useEffect(() => setUrl(c.browser.url === "about:blank" ? "" : c.browser.url || ""), [c.browser.url]);
  const go = () => {
    const v = url.trim();
    if (!v) return;
    const isUrl = /^[a-z]+:\/\//i.test(v) || /^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(v);
    safe(() => call(isUrl ? "browser.open" : "browser.search", isUrl ? { container: c.id, url: v } : { container: c.id, query: v }));
  };
  return (
    <div className="browserbar">
      <button className="icon" onClick={() => safe(() => call("browser.back", { container: c.id }))}><Icon d={I.back} /></button>
      <button className="icon" onClick={() => safe(() => call("browser.forward", { container: c.id }))}><Icon d={I.fwd} /></button>
      <button className="icon" onClick={() => safe(() => call("browser.reload", { container: c.id }))}><Icon d={I.reload} /></button>
      <input ref={urlRef} className="url-input" value={url} placeholder="Адрес или поиск" onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
      <button className="icon" title="Откатить последний шаг" onClick={onRewind}><Icon d={I.undo} /></button>
      <button className="icon" title="Снимок" onClick={onShot}><Icon d={I.camera} /></button>
      <button className={controlling ? "warn" : "ghost"} onClick={onControl}><Icon d={I.hand} size={15} /> {controlling ? "Отдать управление" : "Взять управление"}</button>
    </div>
  );
}

function ScreenView({ c, settings, screenRef, onControl }: { c: Container; settings: Settings; screenRef: React.MutableRefObject<MiniScreen | null>; onControl: (on: boolean) => void }) {
  const ref = useRef<MiniScreen | null>(null);
  useEffect(() => {
    const el = ref.current!;
    screenRef.current = el;
    el.attach(transport, c.id, { fps: settings.screen.fps, quality: settings.screen.quality });
    const h = (e: Event) => onControl((e as CustomEvent).detail);
    el.addEventListener("control", h);
    return () => { el.removeEventListener("control", h); el.detach(); onControl(false); };
  }, [c.id]);
  return <div className="screen-wrap"><mini-screen ref={ref} class="screen" /></div>;
}

// ── terminal ────────────────────────────────────────────────────────────
function TerminalPanel({ c, height, settings }: { c: Container; height: number; settings: Settings }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const term = new Terminal({ fontFamily: settings.monoFont, fontSize: settings.fontSize, cursorBlink: true, theme: { background: css.getPropertyValue("--panel").trim(), foreground: css.getPropertyValue("--text").trim(), cursor: css.getPropertyValue("--accent").trim(), selectionBackground: css.getPropertyValue("--border").trim() } });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(box.current!);
    fit.fit();
    let shell = "";
    const off = host.onEvent((e) => { if (e.type === "shell.data" && e.data.shell === shell) term.write(e.data.data); });
    call("shell.open", { container: c.id, cols: term.cols, rows: term.rows }).then((r) => (shell = r.shell)).catch((e) => term.write(`\r\n${e.message}\r\n`));
    term.onData((d) => shell && call("shell.write", { shell, data: d }));
    const ro = new ResizeObserver(() => { try { fit.fit(); if (shell) call("shell.resize", { shell, cols: term.cols, rows: term.rows }); } catch {} });
    ro.observe(box.current!);
    return () => { ro.disconnect(); off(); if (shell) call("shell.close", { shell }).catch(() => {}); term.dispose(); };
  }, [c.id, settings.theme, settings.darkPreset, settings.lightPreset, settings.fontSize]);
  return <div className="terminal" style={{ height }}><div className="panel-head"><span>Терминал</span><span className="muted mono">agent@{c.name}</span></div><div ref={box} className="xterm-box" /></div>;
}

// ── steps / network ─────────────────────────────────────────────────────
function StepsPanel({ steps, net, previews, current, safe }: { steps: Step[]; net: NetEntry[]; previews: Preview[]; current: Container | null; safe: (fn: () => Promise<unknown>, ok?: string) => void }) {
  const [tab, setTab] = useState<"steps" | "net">("steps");
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: "end" }), [steps.length, tab]);
  const mine = previews.filter((p) => p.container === current?.id);
  return (
    <aside className="panel steps">
      <div className="tabs"><button className={tab === "steps" ? "on" : ""} onClick={() => setTab("steps")}>Шаги агента <span className="count">{steps.length}</span></button><button className={tab === "net" ? "on" : ""} onClick={() => setTab("net")}>Сеть <span className="count">{net.length}</span></button></div>
      {mine.map((p) => (
        <div key={p.id} className="preview">
          <div className="muted xs">Сначала покажи</div>
          <div>{p.reason}</div>
          <div className="row gap"><button className="primary sm" onClick={() => safe(() => call("preview.decide", { preview: p.id, decision: "approve" }), "Применено")}>Применить</button><button className="ghost sm" onClick={() => safe(() => call("preview.decide", { preview: p.id, decision: "reject" }), "Отменено")}>Отменить</button></div>
        </div>
      ))}
      <div className="list">
        {tab === "steps" && current && (
          <>
            <div className="step start"><span className="n">0</span><div className="body"><div>Начало</div></div><button className="ghost xs" onClick={() => safe(() => call("steps.rewind", { container: current.id, step: 0 }), "Откачено к началу")}>Откатить сюда</button></div>
            {steps.map((s) => (
              <div key={s.n} className={`step ${s.ok ? "" : "err"}`}>
                <span className="n">{s.n}</span>
                <div className="body"><div className="sum">{s.summary}</div><div className="muted xs">{s.by} · {new Date(s.at).toLocaleTimeString()}{s.error ? ` · ${s.error}` : ""}</div></div>
                <button className="ghost xs" onClick={() => safe(() => call("steps.rewind", { container: current.id, step: s.n }), `Откачено к шагу ${s.n}`)}>Откатить сюда</button>
              </div>
            ))}
            {!steps.length && <div className="muted pad">Здесь появятся действия агента. Каждое можно откатить.</div>}
          </>
        )}
        {tab === "net" && net.map((n, i) => (
          <div key={i} className="netrow mono"><span className={n.rule === "block" ? "bad" : "okc"}>{n.status}</span><span className="host">{n.host}</span><span className="muted">{(n.bytes / 1024).toFixed(0)} КБ</span></div>
        ))}
        <div ref={end} />
      </div>
    </aside>
  );
}

// ── command palette: app actions, containers and every protocol method ─
type PItem = { id: string; label: string; hint?: string; group: string; run: () => void };
function Palette({ onClose, run, settings, containers, onSel, current, say }: { onClose: () => void; run: Record<ActionId, () => void>; settings: Settings; containers: Container[]; onSel: (id: string) => void; current: Container | null; say: (t: string) => void }) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const [method, setMethod] = useState<MethodDef | null>(null);
  const items: PItem[] = useMemo(() => [
    ...(Object.keys(ACTIONS) as ActionId[]).filter((a) => a !== "palette").map((a) => ({ id: a, label: ACTIONS[a], hint: prettyCombo(settings.hotkeys[a]), group: "Действия", run: () => { onClose(); run[a](); } })),
    ...containers.map((c) => ({ id: `c:${c.id}`, label: `Открыть ${c.name}`, hint: c.status, group: "Контейнеры", run: () => { onSel(c.id); onClose(); } })),
    ...METHODS.filter((m) => !["system.hello", "events.subscribe", "events.unsubscribe", "shell.write", "shell.resize", "screen.input"].includes(m.name)).map((m) => ({ id: m.name, label: m.name, hint: m.summary, group: "Инструменты", run: () => setMethod(m) })),
  ], [containers, settings.hotkeys]);
  const shown = items.filter((x) => (x.label + " " + (x.hint || "") + " " + x.id).toLowerCase().includes(q.toLowerCase())).slice(0, 60);
  useEffect(() => setI(0), [q]);
  if (method) return <MethodRunner m={method} current={current} onClose={onClose} say={say} />;
  return (
    <div className="overlay top" onMouseDown={onClose}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input autoFocus value={q} placeholder="Что сделать?" onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(shown.length - 1, x + 1)); }
          if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
          if (e.key === "Enter") shown[i]?.run();
          if (e.key === "Escape") onClose();
        }} />
        <div className="plist">
          {shown.map((x, k) => (
            <React.Fragment key={x.id}>
              {(k === 0 || shown[k - 1].group !== x.group) && <div className="pgroup">{x.group}</div>}
              <button className={`pitem ${k === i ? "on" : ""}`} onMouseEnter={() => setI(k)} onClick={x.run}><span>{x.label}</span><span className="muted">{x.hint}</span></button>
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>
  );
}

function MethodRunner({ m, current, onClose, say }: { m: MethodDef; current: Container | null; onClose: () => void; say: (t: string) => void }) {
  const props = m.params.properties || {};
  const [vals, setVals] = useState<Record<string, string>>(() => (props.container && current ? { container: current.name } : ({} as Record<string, string>)));
  const [out, setOut] = useState<string>("");
  const exec = async () => {
    const params: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(vals)) {
      if (v === "") continue;
      const t = props[k]?.type;
      params[k] = t === "integer" || t === "number" ? Number(v) : t === "boolean" ? v === "true" : t === "array" || t === "object" ? JSON.parse(v) : v;
    }
    try { const r = await call(m.name, params); setOut(JSON.stringify(r, (k, v) => (k === "data_b64" ? `(${String(v).length} байт)` : v), 2)); } catch (e) { setOut((e as Error).message); say((e as Error).message); }
  };
  return (
    <Modal title={m.name} onClose={onClose} wide>
      <p className="muted">{m.summary}</p>
      <div className="form">
        {Object.entries(props).map(([k, s]) => (
          <label key={k}><span>{k}{m.params.required?.includes(k) ? " *" : ""}</span>
            {s.enum ? <select value={vals[k] ?? ""} onChange={(e) => setVals({ ...vals, [k]: e.target.value })}><option value="">—</option>{s.enum.map((o) => <option key={String(o)}>{String(o)}</option>)}</select>
              : s.type === "boolean" ? <select value={vals[k] ?? ""} onChange={(e) => setVals({ ...vals, [k]: e.target.value })}><option value="">—</option><option>true</option><option>false</option></select>
              : <input value={vals[k] ?? ""} placeholder={s.description + (s.default !== undefined ? ` (${JSON.stringify(s.default)})` : "")} onChange={(e) => setVals({ ...vals, [k]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && exec()} />}
          </label>
        ))}
      </div>
      <div className="row gap"><button className="primary" onClick={exec}>Выполнить</button><span className="muted xs">CLI: mini {m.alias || m.name}</span></div>
      {out && <pre className="mono out">{out}</pre>}
    </Modal>
  );
}

// ── new container ───────────────────────────────────────────────────────
function NewModal({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Container) => void }) {
  const [name, setName] = useState("");
  const [ram, setRam] = useState(3);
  const [cpus, setCpus] = useState(2);
  const [err, setErr] = useState("");
  const create = async () => { try { onCreated(await call<Container>("container.new", { ...(name ? { name } : {}), ram_gb: ram, cpus })); onClose(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Modal title="Новый контейнер" onClose={onClose}>
      <div className="form">
        <label><span>Название</span><input autoFocus value={name} placeholder="например, research" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} /></label>
        <label><span>Память</span><div className="seg">{[3, 5].map((r) => <button key={r} className={ram === r ? "on" : ""} onClick={() => setRam(r)}>{r} ГБ</button>)}</div></label>
        <label><span>Процессоры</span><div className="seg">{[1, 2, 4].map((n) => <button key={n} className={cpus === n ? "on" : ""} onClick={() => setCpus(n)}>{n}</button>)}</div></label>
      </div>
      {err && <p className="bad">{err}</p>}
      <div className="row gap end"><button className="ghost" onClick={onClose}>Отмена</button><button className="primary" onClick={create}>Создать</button></div>
    </Modal>
  );
}

// ── connect agent ───────────────────────────────────────────────────────
function ConnectModal({ onClose, mcp, current }: { onClose: () => void; mcp: McpLaunch; current: Container | null }) {
  const [name, setName] = useState("Claude Code");
  const [only, setOnly] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const create = async () => {
    try { const k = await call("keys.create", { name, ...(only && current ? { containers: [current.id], can_create: false } : {}) }); setKey(k.key); } catch (e) { setErr((e as Error).message); }
  };
  const bundle = key ? { key, keyName: name, mcpCommand: mcp.command, mcpArgs: mcp.args, mcpEnv: mcp.env, container: only ? current?.name : undefined } : null;
  return (
    <Modal title="Подключить агента" onClose={onClose} wide>
      {!key ? (
        <>
          <p className="muted">Агент получит свой ключ и инструменты Mini через MCP: контейнеры, терминал, файлы, браузер, экран и откат.</p>
          <div className="form">
            <label><span>Агент</span><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude Code, Codex, Cursor…" /></label>
            {current && <label className="check"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> Только контейнер «{current.name}»</label>}
          </div>
          {err && <p className="bad">{err}</p>}
          <div className="row gap end"><button className="primary" onClick={create}>Создать ключ</button></div>
        </>
      ) : (
        <>
          <CopyBlock label="Ключ (показывается один раз)" text={key} />
          <CopyBlock label="Конфиг MCP (Claude Desktop, Cursor, любой MCP-клиент)" text={JSON.stringify(mcpConfig(bundle!), null, 2)} />
          <CopyBlock label="Claude Code" text={claudeCodeCommand(bundle!)} />
          <CopyBlock label="Промпт для агента" text={agentPrompt({ container: bundle!.container })} mono={false} />
        </>
      )}
    </Modal>
  );
}

// ── settings ────────────────────────────────────────────────────────────
function SettingsModal({ settings, save, onClose }: { settings: Settings; save: (s: Settings) => void; onClose: () => void }) {
  const [tab, setTab] = useState<"look" | "layout" | "keys" | "screen" | "css">("look");
  const [rec, setRec] = useState<ActionId | null>(null);
  const set = (p: Partial<Settings>) => save(merge({ ...settings, ...p }));
  const lay = (p: Partial<Settings["layout"]>) => set({ layout: { ...settings.layout, ...p } });
  useEffect(() => {
    if (!rec) return;
    const h = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); if (e.key === "Escape") return setRec(null); if (["Meta", "Control", "Alt", "Shift"].includes(e.key)) return; set({ hotkeys: { ...settings.hotkeys, [rec]: comboFromEvent(e) } }); setRec(null); };
    window.addEventListener("keydown", h, true);
    return () => window.removeEventListener("keydown", h, true);
  }, [rec, settings]);
  const accents = ["#7c8cff", "#38bdf8", "#22c55e", "#f59e0b", "#ef4444", "#ec4899", "#a855f7", "#14b8a6"];
  return (
    <Modal title="Настройки" onClose={onClose} wide>
      <div className="settings">
        <nav>{([["look", "Внешний вид"], ["layout", "Раскладка"], ["keys", "Горячие клавиши"], ["screen", "Экран"], ["css", "Свой CSS"]] as const).map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</nav>
        <div className="form">
          {tab === "look" && (<>
            <label><span>Тема</span><div className="seg">{([["dark", "Тёмная"], ["light", "Светлая"], ["system", "Как в системе"]] as const).map(([v, l]) => <button key={v} className={settings.theme === v ? "on" : ""} onClick={() => set({ theme: v })}>{l}</button>)}</div></label>
            <label><span>Тёмная палитра</span><div className="seg">{Object.keys(PRESETS).filter((p) => PRESETS[p].mode === "dark").map((p) => <button key={p} className={settings.darkPreset === p ? "on" : ""} onClick={() => set({ darkPreset: p })}>{p}</button>)}</div></label>
            <label><span>Светлая палитра</span><div className="seg">{Object.keys(PRESETS).filter((p) => PRESETS[p].mode === "light").map((p) => <button key={p} className={settings.lightPreset === p ? "on" : ""} onClick={() => set({ lightPreset: p })}>{p}</button>)}</div></label>
            <label><span>Акцент</span><div className="swatches">{accents.map((a) => <button key={a} className={settings.accent === a ? "on" : ""} style={{ background: a }} onClick={() => set({ accent: a })} />)}<input type="color" value={settings.accent || "#7c8cff"} onChange={(e) => set({ accent: e.target.value })} /><button className="ghost xs" onClick={() => set({ accent: undefined })}>Как в палитре</button></div></label>
            <label><span>Размер текста</span><input type="range" min={11} max={18} value={settings.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) })} /><span className="mono">{settings.fontSize}px</span></label>
            <label><span>Скругление</span><input type="range" min={0} max={18} value={settings.radius} onChange={(e) => set({ radius: Number(e.target.value) })} /><span className="mono">{settings.radius}px</span></label>
            <label><span>Плотность</span><div className="seg">{([["cozy", "Просторно"], ["compact", "Плотно"]] as const).map(([v, l]) => <button key={v} className={settings.density === v ? "on" : ""} onClick={() => set({ density: v })}>{l}</button>)}</div></label>
            <label><span>Шрифт</span><input value={settings.font} onChange={(e) => set({ font: e.target.value })} /></label>
            <label><span>Моноширинный</span><input value={settings.monoFont} onChange={(e) => set({ monoFont: e.target.value })} /></label>
          </>)}
          {tab === "layout" && (<>
            <label className="check"><input type="checkbox" checked={settings.layout.sidebar} onChange={(e) => lay({ sidebar: e.target.checked })} /> Список контейнеров</label>
            <label className="check"><input type="checkbox" checked={settings.layout.steps} onChange={(e) => lay({ steps: e.target.checked })} /> Шаги агента и сеть</label>
            <label className="check"><input type="checkbox" checked={settings.layout.terminal} onChange={(e) => lay({ terminal: e.target.checked })} /> Терминал</label>
            <label><span>Шаги</span><div className="seg">{([["left", "Слева"], ["right", "Справа"]] as const).map(([v, l]) => <button key={v} className={settings.layout.stepsSide === v ? "on" : ""} onClick={() => lay({ stepsSide: v })}>{l}</button>)}</div></label>
            <label><span>Ширина списка</span><input type="range" min={200} max={360} value={settings.layout.sidebarWidth} onChange={(e) => lay({ sidebarWidth: Number(e.target.value) })} /></label>
            <label><span>Ширина шагов</span><input type="range" min={240} max={440} value={settings.layout.stepsWidth} onChange={(e) => lay({ stepsWidth: Number(e.target.value) })} /></label>
            <label><span>Высота терминала</span><input type="range" min={120} max={420} value={settings.layout.terminalHeight} onChange={(e) => lay({ terminalHeight: Number(e.target.value) })} /></label>
          </>)}
          {tab === "keys" && (Object.keys(ACTIONS) as ActionId[]).map((a) => (
            <label key={a}><span>{ACTIONS[a]}</span><button className={`ghost kbd ${rec === a ? "rec" : ""}`} onClick={() => setRec(a)}>{rec === a ? "Нажмите клавиши…" : prettyCombo(settings.hotkeys[a])}</button></label>
          ))}
          {tab === "screen" && (<>
            <label><span>Кадров в секунду</span><input type="range" min={2} max={30} value={settings.screen.fps} onChange={(e) => set({ screen: { ...settings.screen, fps: Number(e.target.value) } })} /><span className="mono">{settings.screen.fps}</span></label>
            <label><span>Качество</span><input type="range" min={30} max={95} value={settings.screen.quality} onChange={(e) => set({ screen: { ...settings.screen, quality: Number(e.target.value) } })} /><span className="mono">{settings.screen.quality}</span></label>
          </>)}
          {tab === "css" && (<>
            <p className="muted">Любые стили поверх темы. Переменные: --bg, --panel, --raised, --border, --text, --muted, --accent, --radius, --font.</p>
            <textarea className="mono" rows={12} value={settings.customCss} placeholder={".sidebar { background: #000 }"} onChange={(e) => set({ customCss: e.target.value })} />
          </>)}
          <div className="row end"><button className="ghost xs" onClick={() => save(DEFAULTS)}>Сбросить все настройки</button></div>
        </div>
      </div>
    </Modal>
  );
}
