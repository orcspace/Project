// <mini-screen> — embeddable live screen of a Mini container, with optional control.
// Works anywhere: the Mini app, another Electron app, a web page. It needs only a transport
// that can call Mini methods and deliver events (the Node MiniClient, Electron IPC, or a tunnel).
//
//   import { defineMiniScreen } from "@mini/app/sdk/mini-screen";
//   defineMiniScreen();
//   const el = document.createElement("mini-screen");
//   el.attach(transport, "research", { control: true });
//   document.body.append(el);

export interface MiniTransport {
  call(method: string, params?: Record<string, unknown>): Promise<any>;
  /** Subscribe to events; returns unsubscribe. */
  onEvent(handler: (e: { type: string; container?: string; data: any }) => void): () => void;
}

export interface AttachOptions { fps?: number; quality?: number; maxWidth?: number; control?: boolean }

const PRINTABLE = /^.$/u;

export class MiniScreen extends HTMLElement {
  private img = document.createElement("img");
  private t?: MiniTransport;
  private container?: string;
  private off?: () => void;
  private frame = { w: 1280, h: 800 };
  private opts: AttachOptions = {};
  private lastMove = 0;
  /** True while this element holds control (screen.takeover). */
  controlling = false;

  constructor() {
    super();
    const root = this.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = `:host{display:flex;align-items:center;justify-content:center;position:relative;outline:none;overflow:hidden}
      img{max-width:100%;max-height:100%;object-fit:contain;user-select:none;-webkit-user-drag:none;border-radius:var(--mini-screen-radius,8px);box-shadow:var(--mini-screen-shadow,none)}
      :host([controlling]) img{cursor:crosshair;box-shadow:0 0 0 2px var(--mini-accent,#f29900)}`;
    this.img.draggable = false;
    this.img.alt = "";
    root.append(style, this.img);
    this.img.addEventListener("mousedown", (e) => this.mouse(e, "down"));
    this.img.addEventListener("mouseup", (e) => this.mouse(e, "up"));
    this.img.addEventListener("mousemove", (e) => { const n = performance.now(); if (n - this.lastMove > 40) { this.lastMove = n; this.mouse(e, "move"); } });
    this.img.addEventListener("wheel", (e) => { if (!this.controlling) return; e.preventDefault(); const p = this.point(e); this.send({ kind: "wheel", x: p.x, y: p.y, dx: e.deltaX, dy: e.deltaY }); }, { passive: false });
    this.img.addEventListener("contextmenu", (e) => this.controlling && e.preventDefault());
    this.addEventListener("keydown", (e) => {
      if (!this.controlling) return;
      e.preventDefault();
      const modifiers = [e.altKey && "Alt", e.ctrlKey && "Control", e.metaKey && "Meta", e.shiftKey && "Shift"].filter(Boolean);
      if (PRINTABLE.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) this.send({ kind: "text", text: e.key });
      else this.send({ kind: "key", action: "press", key: e.key, modifiers });
    });
  }

  async attach(t: MiniTransport, container: string, opts: AttachOptions = {}) {
    await this.detach();
    this.t = t; this.container = container; this.opts = opts;
    this.off = t.onEvent((e) => {
      if (e.container !== container && e.data?.container !== container) return;
      if (e.type === "screen.frame") this.show(e.data);
      if (e.type === "screen.state") this.setControlling(e.data.state === "user" && this.controlling);
    });
    try { this.show(await t.call("screen.frame", { container, max_width: opts.maxWidth ?? 1280 })); } catch {}
    await t.call("screen.subscribe", { container, fps: opts.fps ?? 10, quality: opts.quality ?? 70, max_width: opts.maxWidth ?? 1280 });
  }

  async detach() {
    this.off?.();
    if (this.t && this.container) await this.t.call("screen.unsubscribe", { container: this.container }).catch(() => {});
    this.t = undefined;
  }

  /** Take or release control of the screen. */
  async setControl(on: boolean) {
    if (!this.t || !this.container) return;
    await this.t.call(on ? "screen.takeover" : "screen.release", { container: this.container });
    this.setControlling(on);
    if (on) this.focus();
  }

  connectedCallback() { if (!this.hasAttribute("tabindex")) this.tabIndex = 0; }
  disconnectedCallback() { this.detach(); }

  private setControlling(on: boolean) {
    this.controlling = on;
    this.toggleAttribute("controlling", on);
    this.dispatchEvent(new CustomEvent("control", { detail: on }));
  }

  private show(f: { w: number; h: number; mime?: string; data_b64: string }) {
    this.frame = { w: f.w, h: f.h };
    this.img.src = `data:${f.mime || "image/jpeg"};base64,${f.data_b64}`;
    this.dispatchEvent(new CustomEvent("frame", { detail: this.frame }));
  }

  private point(e: MouseEvent) {
    const r = this.img.getBoundingClientRect();
    return { x: Math.round(((e.clientX - r.left) / r.width) * this.frame.w), y: Math.round(((e.clientY - r.top) / r.height) * this.frame.h) };
  }

  private mouse(e: MouseEvent, action: "down" | "up" | "move") {
    if (!this.controlling) return;
    const p = this.point(e);
    this.send({ kind: "mouse", action, x: p.x, y: p.y, button: e.button === 2 ? "right" : "left" });
  }

  private send(p: Record<string, unknown>) {
    this.t?.call("screen.input", { container: this.container, ...p }).catch(() => {});
  }
}

export function defineMiniScreen(tag = "mini-screen") {
  if (!customElements.get(tag)) customElements.define(tag, MiniScreen);
}
