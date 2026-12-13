// Electron main process. Talks to the engine over the host socket (Unix socket / named pipe).
// The renderer is loaded from file:// and reaches Mini only through IPC. No HTTP server, no localhost.
import { app, BrowserWindow, ipcMain, nativeTheme, shell, clipboard } from "electron";
import fs from "node:fs";
import path from "node:path";
import { MiniClient, socketPath, dataDir } from "@mini/proto";
import { startMock } from "../../../proto/src/mock/engine.ts";

let win: BrowserWindow | null = null;
let mini: MiniClient | null = null;
let usingMock = false;
const wantMock = process.argv.includes("--mock") || process.env.MINI_MOCK === "1";

const settingsFile = () => path.join(app.getPath("userData"), "settings.json");
const readSettings = () => { try { return JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { return {}; } };

let connecting: Promise<MiniClient> | null = null;
function connect(): Promise<MiniClient> {
  if (mini) return Promise.resolve(mini);
  if (!connecting) connecting = doConnect().finally(() => (connecting = null));
  return connecting;
}

async function doConnect(): Promise<MiniClient> {
  if (!wantMock) {
    try {
      mini = await MiniClient.connect({ client: { name: "mini-app", version: app.getVersion() } });
    } catch {
      /* engine not running yet: fall back to the mock engine below */
    }
  }
  if (!mini) {
    // Until minid exists, run the mock engine inside the app on its own socket.
    if (!process.env.MINI_HOME) process.env.MINI_HOME = path.join(app.getPath("userData"), "mock");
    if (!process.env.MINI_SOCKET && process.platform !== "win32") process.env.MINI_SOCKET = path.join(process.env.MINI_HOME, "mini.sock");
    if (!process.env.MINI_SOCKET && process.platform === "win32") process.env.MINI_SOCKET = `\\\\.\\pipe\\mini-mock-${process.pid}`;
    const server = startMock(process.env.MINI_SOCKET);
    await new Promise((r) => server.once("listening", r));
    usingMock = true;
    mini = await MiniClient.connect({ socket: process.env.MINI_SOCKET, client: { name: "mini-app", version: app.getVersion() } });
  }
  mini.on("event", (e) => win?.webContents.send("mini:event", e));
  mini.on("close", () => { mini = null; win?.webContents.send("mini:status", { connected: false }); });
  await mini.call("events.subscribe", {});
  return mini;
}

function createWindow() {
  const s = readSettings();
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 960, minHeight: 600,
    title: "Mini",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    titleBarOverlay: process.platform === "win32" ? { color: "#00000000", symbolColor: s.theme === "light" ? "#222" : "#ddd", height: 40 } : undefined,
    backgroundColor: s.theme === "light" ? "#f7f7f8" : "#0f1012",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.loadFile(path.join(__dirname, "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  if (process.env.MINI_CAPTURE) {
    win.webContents.on("console-message", (_e, level, message) => console.log(`[renderer ${level}] ${message}`));
    win.webContents.once("did-finish-load", () => setTimeout(async () => {
      const img = await win!.webContents.capturePage();
      fs.writeFileSync(process.env.MINI_CAPTURE!, img.toPNG());
      app.quit();
    }, Number(process.env.MINI_CAPTURE_DELAY || 4000)));
  }
}

ipcMain.handle("mini:call", async (_e, method: string, params: Record<string, unknown>) => {
  const c = await connect();
  try {
    return { ok: true, result: await c.call(method, params || {}) };
  } catch (err: any) {
    return { ok: false, error: { code: err.code ?? -1, message: err.message } };
  }
});
ipcMain.handle("mini:info", async () => {
  await connect().catch(() => {});
  return { connected: !!mini, mock: usingMock, socket: process.env.MINI_SOCKET || socketPath(), dataDir: process.env.MINI_HOME || dataDir(), platform: process.platform, version: app.getVersion(), mcp: mcpLaunch() };
});
ipcMain.handle("settings:get", () => readSettings());
ipcMain.handle("settings:set", (_e, s) => { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2)); nativeTheme.themeSource = s.theme === "system" ? "system" : s.theme || "dark"; return true; });
ipcMain.handle("clipboard:write", (_e, text: string) => clipboard.writeText(String(text)));

/** How an MCP client should start mini-mcp. The packaged app runs it with its own binary, so no Node install is needed. */
function mcpLaunch() {
  const script = mcpPath();
  if (app.isPackaged) return { command: process.execPath, args: [script], env: { ELECTRON_RUN_AS_NODE: "1" } };
  return { command: "node", args: [script], env: {} as Record<string, string> };
}

function mcpPath() {
  // Packaged: resources/mcp/mini-mcp.mjs. Dev: repo mcp/dist.
  const packaged = path.join(process.resourcesPath || "", "mcp", "mini-mcp.mjs");
  if (fs.existsSync(packaged)) return packaged;
  return path.resolve(__dirname, "..", "..", "mcp", "dist", "mini-mcp.mjs");
}

// Dev: MINI_USER_DATA sets the settings dir; MINI_CAPTURE=<file.png> saves a screenshot and quits.
if (process.env.MINI_USER_DATA) app.setPath("userData", process.env.MINI_USER_DATA);

app.whenReady().then(() => {
  nativeTheme.themeSource = readSettings().theme || "dark";
  createWindow();
  app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
