# Mini protocol v1

One protocol for everything that talks to Mini: the Mini app, the `mini` CLI, the MCP server, other apps and SDK users, and the engine `minid` inside the mini Linux VM. No TCP port is ever opened, localhost included.

## 1. Transport

```
 client (app / CLI / MCP / other app)
     │  Unix socket (macOS)  ~/Library/Application Support/Mini/mini.sock   mode 0600
     │  named pipe (Windows) \\.\pipe\mini-<username>                        ACL: current user only
     ▼
 mini-vmm  (host helper that boots the VM: Virtualization.framework on Mac, WSL2 on Windows)
     │  dumb byte forwarder, one guest stream per client connection
     │  vsock (Mac: VZVirtioSocketDevice) / AF_HYPERV hvsocket (WSL2), guest port 7070
     ▼
 minid  (Rust, inside the VM) — owns containers, browser, screen, keys, steps
```

- `mini-vmm` forwards bytes and does nothing else. All auth and logic is in `minid`.
- Linux dev and the mock engine listen directly on `$XDG_RUNTIME_DIR/mini/mini.sock` or `~/.mini/mini.sock`.
- `MINI_SOCKET` overrides the path, `MINI_HOME` the data dir. See `src/paths.ts`.
- Remote and web access (later, via iroh) tunnels the same frames; nothing in the protocol changes.

## 2. Framing

Every message: **4-byte unsigned big-endian length N, then N bytes of UTF-8 JSON.** Max N = 16 MiB. Same on every leg. See `src/framing.ts`.

## 3. Messages: JSON-RPC 2.0

```json
→ {"jsonrpc":"2.0","id":1,"method":"container.new","params":{"ram_gb":3}}
← {"jsonrpc":"2.0","id":1,"result":{"id":"c_8f2a","name":"swift-otter","status":"running",...}}
← {"jsonrpc":"2.0","id":2,"error":{"code":-32010,"message":"container not found: x"}}
← {"jsonrpc":"2.0","method":"event","params":{"type":"screen.frame","container":"c_8f2a","data":{...},"at":"2026-12-13T14:00:00Z"}}
```

- Requests may be pipelined; responses can come out of order (match by `id`).
- Server-to-client events are notifications with `method: "event"`. Clients get only the types they asked for with `events.subscribe` (plus `screen.frame` after `screen.subscribe`).
- `container` params accept the id or the name.
- Binary data is base64 (`*_b64` fields). Files over 8 MiB go in chunks (`fs.upload` offset/done, `fs.download` offset/length).

## 4. Handshake and keys

The first request on a connection must be `system.hello`:

```json
{"key":"mk_live_...","protocol":1,"client":{"name":"mini-cli","version":"0.1.0"}}
→ {"engine":"minid","version":"0.1.0","protocol":1,"key":{"id":"k_1","name":"admin","scopes":["admin"]}}
```

Anything before it fails with `-32001 unauthenticated`. Wrong protocol version: `-32600` with `data.supported`.

Keys:
- **Admin key.** `minid` creates it on first boot and writes it to the host data dir as `admin.key` (mode 0600), through the virtiofs share of the data dir. The Mini app and the local CLI read it.
- **Agent keys.** Made by `keys.create` (the app's "Connect agent" button). Shown once; `minid` stores only a hash. Format `mk_` + 32 random bytes base64url.
- **Scopes:** `admin` (everything), `agent`, `screen.view`, `screen.control`. Default for a new key: `agent`, `screen.view`, `screen.control`. A key can be limited to some containers and can be denied `container.new`.
- Each method lists the scope it needs in `methods.json`. Missing scope: `-32002 forbidden`.

## 5. Methods

The full list with parameter schemas is **`methods.json`** (generated from `src/methods.ts`, do not edit by hand). 80+ methods in these groups:

| Group | Methods |
|---|---|
| system | hello, ping, info, events.subscribe, events.unsubscribe |
| container | new, ls, info, start, stop, restart, rm, rename, set_limits, reset, clone, stats, logs |
| snapshot / steps | snapshot.create/ls/restore/rm, steps.ls, steps.rewind, steps.note |
| preview ("Сначала покажи") | preview.start, preview.status, preview.decide |
| exec / shell | exec.run, spawn, output, kill, ps; shell.open/write/resize/close (PTY) |
| fs | ls, read, write, edit, stat, mkdir, rm, move, find, upload, download |
| browser | open, search, read, dom, find, click, hover, type, press, select, scroll, wait, screenshot, eval, back, forward, reload, tabs, tab_new, tab_switch, tab_close, download, cookies, signin |
| screen | frame, subscribe, unsubscribe, size, state, request_takeover, takeover, release, input |
| net | rules, set_rules, log |
| keys | create, ls, revoke |

Result shapes are in `src/types.ts`.

### Steps and rewind
Every method with `"step": true` in `methods.json`, called by any key, is recorded as a `Step` and followed by a copy-on-write snapshot of the container's writable layer (and the browser profile). `steps.rewind {step: N}` restores the snapshot taken right after step N; `N = 0` is the state before the first step; no N undoes the last step. Steps after N are dropped. Emits `step.added`, `steps.rewound`.

### Preview ("Сначала покажи")
`preview.start` clones the container (copy-on-write) and returns `{id, copy}`. The agent works in `copy`. The user decides in the app (`preview.decide`, admin): approve replaces the original with the copy, reject deletes the copy. Agents poll `preview.status`.

### Browser
- Chromium runs inside each container with a persistent profile at `/home/agent/.mini/browser-profile`. Sign-ins (Google and others) survive restarts and `container.reset` unless `wipe_profile`.
- `minid` drives it over CDP inside the guest. CDP never leaves the VM.
- `browser.read` returns markdown with refs: `[12] link "Sign in"`. Selectors accept `ref:12`, `text:Sign in` or CSS.
- `browser.signin {site:"google"}` opens the provider's sign-in page and sets screen control to `requested` with a reason. The user signs in through the screen. Agents never receive passwords or cookie values (`browser.cookies` returns domains only).

### Screen: show and control it anywhere
Screen = the container's virtual display (Chromium window, default 1280×800).
- `screen.frame` returns one JPEG. `screen.subscribe {fps, quality, max_width}` streams `screen.frame` events: `{container, tab, w, h, mime, data_b64, seq, cursor?}` (`mime` is `image/jpeg` from minid; the mock sends `image/svg+xml`, so clients must honour `mime`). `minid` produces them with CDP `Page.startScreencast` (or the X/Wayland compositor for non-browser apps later).
- Input: `screen.input {kind: mouse|wheel|key|text, action, x, y, button, dx, dy, key, text, modifiers}` in **frame pixels** (the server scales to the real screen size).
- Control: `screen.state` is `none | requested | user`. `screen.takeover` gives control to the caller's key; while held, browser.* calls from other keys fail with `-32022 control held`, and only the holder may send `screen.input`. `screen.release` hands back. With state `none`, an agent key may send `screen.input` directly (computer-use style).
- Any app or service with a key holding `screen.view` / `screen.control` can embed the screen: the Mini app, another Electron app, a web dashboard through the SDK widget (`app/src/sdk/mini-screen.ts`), or an MCP client.

### Network
Containers go out with the host's IP. `minid` runs a filtering proxy per container: `net.set_rules` (first match wins, then `default`), `net.log` and `net.request` events. `ask` holds the request and raises screen state `requested`.

## 6. Events

`container.status, container.stats (every 2 s while subscribed), container.removed, step.added, steps.rewound, preview.created, preview.decided, screen.frame, screen.state, browser.tabs, shell.data, shell.exit, proc.output, proc.exit, net.request`

## 7. Errors

| code | meaning |
|---|---|
| -32700 / -32600 / -32601 / -32602 / -32603 | JSON-RPC standard |
| -32001 | unauthenticated |
| -32002 | forbidden (scope or container limit) |
| -32010 | container not found |
| -32011 | container not running |
| -32012 | limit exceeded (RAM, disk, count) |
| -32020 | browser not ready |
| -32021 | element not found |
| -32022 | screen control held by someone else |
| -32030 | snapshot not found |
| -32040 | timeout |
| -32050 | blocked by network rule |

## 8. Reference implementation

`src/mock/engine.ts` is a mock `minid` in Node that implements every method with fake data, on the real socket and framing. The app, CLI and MCP all run against it today. Run: `npm run mock`.
