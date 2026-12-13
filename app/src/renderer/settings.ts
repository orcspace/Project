// Everything the user can customise. Stored in userData/settings.json.

export type ThemeMode = "dark" | "light" | "system";

export interface Palette { bg: string; panel: string; raised: string; border: string; text: string; muted: string; accent: string; danger: string; ok: string; warn: string }

export const PRESETS: Record<string, { mode: "dark" | "light"; palette: Palette }> = {
  Graphite: { mode: "dark", palette: { bg: "#0f1012", panel: "#16171a", raised: "#1d1f23", border: "#2a2c31", text: "#e8e9eb", muted: "#8b8f97", accent: "#7c8cff", danger: "#ff6b6b", ok: "#4ade80", warn: "#f5a524" } },
  Midnight: { mode: "dark", palette: { bg: "#0a0d14", panel: "#0f1420", raised: "#151b2b", border: "#222a3d", text: "#e6ebf5", muted: "#7f8aa3", accent: "#38bdf8", danger: "#f87171", ok: "#34d399", warn: "#fbbf24" } },
  Paper: { mode: "light", palette: { bg: "#f7f7f8", panel: "#ffffff", raised: "#f0f0f2", border: "#e3e3e7", text: "#16171a", muted: "#6b6f78", accent: "#4f5bd5", danger: "#dc2626", ok: "#16a34a", warn: "#d97706" } },
  Sand: { mode: "light", palette: { bg: "#f6f3ee", panel: "#fffdf9", raised: "#efe9df", border: "#e2d9cb", text: "#2b2620", muted: "#857a6b", accent: "#c2410c", danger: "#b91c1c", ok: "#15803d", warn: "#b45309" } },
};

export const ACTIONS = {
  palette: "Палитра команд",
  newContainer: "Новый контейнер",
  connectAgent: "Подключить агента",
  settings: "Настройки",
  toggleTheme: "Тёмная / светлая тема",
  toggleSidebar: "Показать / скрыть контейнеры",
  toggleSteps: "Показать / скрыть шаги",
  toggleTerminal: "Показать / скрыть терминал",
  takeControl: "Взять / отдать управление",
  rewindLast: "Откатить последний шаг",
  snapshot: "Сделать снимок",
  reset: "Сбросить контейнер",
  focusUrl: "Перейти к адресной строке",
  nextContainer: "Следующий контейнер",
  prevContainer: "Предыдущий контейнер",
  zoomIn: "Крупнее",
  zoomOut: "Мельче",
} as const;
export type ActionId = keyof typeof ACTIONS;

export interface Settings {
  theme: ThemeMode;
  darkPreset: string;
  lightPreset: string;
  accent?: string; // overrides the preset accent
  fontSize: number;
  font: string;
  monoFont: string;
  radius: number;
  density: "compact" | "cozy";
  layout: { sidebar: boolean; steps: boolean; terminal: boolean; stepsSide: "left" | "right"; sidebarWidth: number; stepsWidth: number; terminalHeight: number };
  screen: { fps: number; quality: number };
  hotkeys: Record<ActionId, string>;
  customCss: string;
  language: "ru" | "en";
}

export const DEFAULTS: Settings = {
  theme: "dark",
  darkPreset: "Graphite",
  lightPreset: "Paper",
  fontSize: 13,
  font: "Inter, -apple-system, 'Segoe UI', system-ui, sans-serif",
  monoFont: "'JetBrains Mono', 'SF Mono', Consolas, monospace",
  radius: 10,
  density: "cozy",
  layout: { sidebar: true, steps: true, terminal: true, stepsSide: "right", sidebarWidth: 248, stepsWidth: 300, terminalHeight: 220 },
  screen: { fps: 12, quality: 70 },
  hotkeys: {
    palette: "Mod+K", newContainer: "Mod+N", connectAgent: "Mod+Shift+C", settings: "Mod+,", toggleTheme: "Mod+Shift+L",
    toggleSidebar: "Mod+B", toggleSteps: "Mod+J", toggleTerminal: "Mod+`", takeControl: "Mod+Shift+T", rewindLast: "Mod+Z",
    snapshot: "Mod+S", reset: "Mod+Shift+R", focusUrl: "Mod+L", nextContainer: "Mod+]", prevContainer: "Mod+[", zoomIn: "Mod+=", zoomOut: "Mod+-",
  },
  customCss: "",
  language: "ru",
};

export function merge(s: Partial<Settings>): Settings {
  return { ...DEFAULTS, ...s, layout: { ...DEFAULTS.layout, ...(s.layout || {}) }, screen: { ...DEFAULTS.screen, ...(s.screen || {}) }, hotkeys: { ...DEFAULTS.hotkeys, ...(s.hotkeys || {}) } };
}

export function resolvedMode(s: Settings): "dark" | "light" {
  if (s.theme !== "system") return s.theme;
  return window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

export function applyTheme(s: Settings) {
  const mode = resolvedMode(s);
  const preset = PRESETS[mode === "dark" ? s.darkPreset : s.lightPreset] || PRESETS[mode === "dark" ? "Graphite" : "Paper"];
  const p = { ...preset.palette, ...(s.accent ? { accent: s.accent } : {}) };
  const r = document.documentElement.style;
  for (const [k, v] of Object.entries(p)) r.setProperty(`--${k}`, v);
  r.setProperty("--font", s.font);
  r.setProperty("--mono", s.monoFont);
  r.setProperty("--fs", `${s.fontSize}px`);
  r.setProperty("--radius", `${s.radius}px`);
  r.setProperty("--pad", s.density === "compact" ? "6px" : "10px");
  document.documentElement.dataset.mode = mode;
  let tag = document.getElementById("custom-css");
  if (!tag) { tag = document.createElement("style"); tag.id = "custom-css"; document.head.append(tag); }
  tag.textContent = s.customCss;
}

const isMac = () => navigator.platform.toLowerCase().includes("mac");
export function comboFromEvent(e: KeyboardEvent): string {
  const parts = [];
  if (isMac() ? e.metaKey : e.ctrlKey) parts.push("Mod");
  if (isMac() && e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  const k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  if (!["Meta", "Control", "Alt", "Shift"].includes(e.key)) parts.push(k === "+" ? "=" : k);
  return parts.join("+");
}
export function prettyCombo(c: string) {
  return c.replace("Mod", isMac() ? "⌘" : "Ctrl").replace("Shift", isMac() ? "⇧" : "Shift").replace("Alt", isMac() ? "⌥" : "Alt").replace(/\+/g, isMac() ? "" : "+");
}
