import net from "node:net";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import { encodeFrame, FrameDecoder } from "./framing.ts";
import { adminKeyPath, socketPath, PROTOCOL_VERSION } from "./paths.ts";
import type { MiniEvent } from "./types.ts";

export class MiniError extends Error {
  constructor(public code: number, message: string, public data?: unknown) {
    super(message);
  }
}

export interface ConnectOptions {
  socket?: string;
  key?: string; // default: MINI_KEY, then admin.key
  client?: { name: string; version?: string };
  timeoutMs?: number;
}

export function defaultKey(): string | undefined {
  if (process.env.MINI_KEY) return process.env.MINI_KEY;
  try {
    return fs.readFileSync(adminKeyPath(), "utf8").trim();
  } catch {
    return undefined;
  }
}

/**
 * Node client for the Mini protocol. Used by the app (main process), the CLI, the MCP server and SDK users.
 *   const mini = await MiniClient.connect({ key });
 *   const c = await mini.call("container.new", { ram_gb: 3 });
 *   mini.on("event", (e) => ...)
 */
export class MiniClient extends EventEmitter {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: any) => void; timer: NodeJS.Timeout }>();
  private sock!: net.Socket;
  hello: any;

  private constructor(private opts: ConnectOptions) {
    super();
  }

  static async connect(opts: ConnectOptions = {}): Promise<MiniClient> {
    const c = new MiniClient(opts);
    await c.open();
    return c;
  }

  private open(): Promise<void> {
    const path = this.opts.socket || socketPath();
    return new Promise((resolve, reject) => {
      const sock = net.createConnection(path);
      this.sock = sock;
      const dec = new FrameDecoder((m) => this.onMessage(m), (e) => this.emit("error", e));
      sock.on("data", (d) => dec.push(d));
      sock.once("error", (e) => reject(new MiniError(-1, `Cannot reach Mini at ${path}: ${(e as Error).message}. Is the Mini app or engine running?`)));
      sock.on("close", () => {
        for (const p of this.pending.values()) {
          clearTimeout(p.timer);
          p.reject(new MiniError(-1, "connection closed"));
        }
        this.pending.clear();
        this.emit("close");
      });
      sock.once("connect", async () => {
        try {
          const key = this.opts.key ?? defaultKey();
          if (!key) throw new MiniError(-32001, "No key. Set MINI_KEY or use the key from “Connect agent”.");
          this.hello = await this.call("system.hello", { key, protocol: PROTOCOL_VERSION, client: { name: this.opts.client?.name ?? "mini-client", version: this.opts.client?.version ?? "0.1.0" } });
          sock.on("error", (e) => this.emit("error", e));
          resolve();
        } catch (e) {
          sock.destroy();
          reject(e);
        }
      });
    });
  }

  private onMessage(m: any) {
    if (m.method === "event" && m.params) {
      const ev = m.params as MiniEvent;
      this.emit("event", ev);
      this.emit(ev.type, ev);
      return;
    }
    if (typeof m.id === "number" && this.pending.has(m.id)) {
      const p = this.pending.get(m.id)!;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new MiniError(m.error.code, m.error.message, m.error.data));
      else p.resolve(m.result);
    }
  }

  call<T = any>(method: string, params: Record<string, unknown> = {}, timeoutMs = this.opts.timeoutMs ?? 300_000): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new MiniError(-32040, `${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.sock.write(encodeFrame({ jsonrpc: "2.0", id, method, params }));
    });
  }

  close() {
    this.sock.end();
  }
}
