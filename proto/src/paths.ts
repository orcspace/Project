import os from "node:os";
import path from "node:path";

// Where the host socket lives. Never a TCP port.
//  macOS:   ~/Library/Application Support/Mini/mini.sock   (Unix socket, mode 0600)
//  Windows: \\.\pipe\mini-<username>                       (named pipe, ACL: current user)
//  Linux:   $XDG_RUNTIME_DIR/mini/mini.sock or ~/.mini/mini.sock (dev and mock)
// MINI_SOCKET overrides it. MINI_HOME overrides the data dir.

export function dataDir(): string {
  if (process.env.MINI_HOME) return process.env.MINI_HOME;
  const home = os.homedir();
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "Mini");
  if (process.platform === "win32") return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Mini");
  return path.join(home, ".mini");
}

export function socketPath(): string {
  if (process.env.MINI_SOCKET) return process.env.MINI_SOCKET;
  if (process.platform === "win32") return `\\\\.\\pipe\\mini-${os.userInfo().username}`;
  if (process.platform === "linux" && process.env.XDG_RUNTIME_DIR) return path.join(process.env.XDG_RUNTIME_DIR, "mini", "mini.sock");
  return path.join(dataDir(), "mini.sock");
}

/** Admin key for the Mini app and the local CLI. Written by the engine side, mode 0600. */
export function adminKeyPath(): string {
  return path.join(dataDir(), "admin.key");
}

/** Guest side: minid listens on vsock port 7070 (any CID). */
export const VSOCK_PORT = 7070;
export const PROTOCOL_VERSION = 1;
