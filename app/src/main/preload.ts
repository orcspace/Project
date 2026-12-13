import { contextBridge, ipcRenderer } from "electron";

// The only bridge between the page and Mini. The page never gets Node or a socket.
contextBridge.exposeInMainWorld("miniHost", {
  call: (method: string, params?: Record<string, unknown>) => ipcRenderer.invoke("mini:call", method, params),
  info: () => ipcRenderer.invoke("mini:info"),
  onEvent: (fn: (e: any) => void) => {
    const h = (_: unknown, e: any) => fn(e);
    ipcRenderer.on("mini:event", h);
    return () => ipcRenderer.removeListener("mini:event", h);
  },
  settings: { get: () => ipcRenderer.invoke("settings:get"), set: (s: unknown) => ipcRenderer.invoke("settings:set", s) },
  copy: (text: string) => ipcRenderer.invoke("clipboard:write", text),
  platform: process.platform,
});
