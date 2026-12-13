// "Connect agent": key + MCP config + a ready prompt any agent can read.

export interface ConnectBundle {
  key: string;
  keyName: string;
  mcpCommand: string; // path to mini-mcp, or "mini-mcp" if on PATH
  mcpArgs?: string[];
  /** Extra env for the MCP process, e.g. ELECTRON_RUN_AS_NODE=1 when the Mini app binary runs it. */
  mcpEnv?: Record<string, string>;
  container?: string;
}

export function mcpConfig(b: ConnectBundle) {
  return {
    mcpServers: {
      mini: {
        command: b.mcpCommand,
        args: b.mcpArgs ?? [],
        env: { ...(b.mcpEnv ?? {}), MINI_KEY: b.key, ...(b.container ? { MINI_CONTAINER: b.container } : {}) },
      },
    },
  };
}

export function claudeCodeCommand(b: ConnectBundle): string {
  const args = [b.mcpCommand, ...(b.mcpArgs ?? [])].map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ");
  const extra = Object.entries(b.mcpEnv ?? {}).map(([k, v]) => ` -e ${k}=${v}`).join("");
  return `claude mcp add mini${extra} -e MINI_KEY=${b.key}${b.container ? ` -e MINI_CONTAINER=${b.container}` : ""} -- ${args}`;
}

export function agentPrompt(b: Pick<ConnectBundle, "container">): string {
  return `You have Mini: your own isolated Linux computer with a terminal, files and a Chromium browser. Nothing you do there touches the user's real computer.

Connect: the MCP server "mini" (already configured with your key). Every tool starts with mini_.

How to work:
1. Get a computer: mini_container_ls. If none fits, mini_container_new (ram_gb 3 or 5).${b.container ? ` Use container "${b.container}" by default.` : ""}
2. Terminal: mini_exec_run runs a shell command and returns stdout, stderr and exit code. Long jobs: mini_exec_spawn, then mini_exec_output.
3. Files: mini_fs_read, mini_fs_write, mini_fs_edit, mini_fs_ls, mini_fs_find, mini_fs_upload, mini_fs_download.
4. Browser: mini_browser_open a URL or mini_browser_search the web. Read the page with mini_browser_read: it returns text with refs like [12]. Act with mini_browser_click / mini_browser_type using "ref:12", a CSS selector or "text:Sign in". Check with mini_browser_screenshot or mini_screen_frame.
5. Screen like a person: mini_screen_frame shows the screen, mini_screen_input clicks and types at pixel coordinates.
6. Accounts: never ask for passwords. Call mini_browser_signin (for example site "google"); the user signs in on the screen and the session stays in this computer's browser profile. For captchas or payments call mini_screen_request_takeover and wait until control is released.
7. Safety: before anything risky or hard to undo, call mini_preview_start, do it in the copy, and wait for the user's decision. Every step is saved; mini_steps_rewind undoes mistakes. Use mini_steps_note to tell the user what you are doing.
8. Network: some sites may be blocked by the user's rules (mini_net_rules). Do not try to get around a block.

The user watches your screen and steps in the Mini app and can take control at any time. If a tool returns "control held", wait and try again after the user releases it.`;
}
