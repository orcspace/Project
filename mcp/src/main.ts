// mini-mcp — MCP server (stdio) exposing every Mini method as a tool: mini_<group>_<action>.
// Config: MINI_KEY (agent key from "Connect agent"), optional MINI_CONTAINER (default container), MINI_SOCKET.
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, ListToolsRequestSchema, ListPromptsRequestSchema, GetPromptRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { MiniClient, MiniError, METHODS, agentPrompt, type MethodDef } from "@mini/proto";

// Methods that make no sense as one-shot tools (streams, handshake) or are for the user only.
const SKIP = new Set(["system.hello", "events.subscribe", "events.unsubscribe", "shell.open", "shell.write", "shell.resize", "shell.close", "screen.subscribe", "screen.unsubscribe", "preview.decide", "keys.create", "keys.ls", "keys.revoke"]);
const toolName = (m: MethodDef) => "mini_" + m.name.replace(/\./g, "_");
const TOOLS = METHODS.filter((m) => !SKIP.has(m.name));
const byTool = new Map(TOOLS.map((m) => [toolName(m), m]));
const defaultContainer = process.env.MINI_CONTAINER;

let client: Promise<MiniClient> | undefined;
function mini() {
  if (!client) {
    client = MiniClient.connect({ client: { name: "mini-mcp", version: "0.1.0" } });
    client.then((c) => c.on("close", () => (client = undefined)), () => (client = undefined));
  }
  return client;
}

function schemaFor(m: MethodDef) {
  const s = JSON.parse(JSON.stringify(m.params));
  if (defaultContainer && s.required) s.required = s.required.filter((r: string) => r !== "container");
  return s;
}

const server = new Server({ name: "mini", version: "0.1.0" }, { capabilities: { tools: {}, prompts: {} }, instructions: agentPrompt({ container: defaultContainer }) });

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: TOOLS.map((m) => ({
    name: toolName(m),
    description: m.summary + (m.step ? " (Recorded as a step; can be rewound.)" : ""),
    inputSchema: schemaFor(m),
    annotations: { readOnlyHint: !m.step && /\.(ls|info|stats|logs|read|dom|find|tabs|cookies|frame|state|rules|log|status|ps|output|stat|download|screenshot|size)$/.test(m.name), destructiveHint: /rm|reset|rewind|restore|kill/.test(m.name) },
  })),
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const m = byTool.get(req.params.name);
  if (!m) return { isError: true, content: [{ type: "text", text: `unknown tool ${req.params.name}` }] };
  const args: Record<string, unknown> = { ...(req.params.arguments || {}) };
  if (defaultContainer && m.params.properties?.container && args.container === undefined) args.container = defaultContainer;
  try {
    const r: any = await (await mini()).call(m.name, args);
    if (r && typeof r.data_b64 === "string" && typeof r.mime === "string" && r.mime.startsWith("image/")) {
      return { content: [{ type: "image", data: r.data_b64, mimeType: r.mime }, { type: "text", text: `screen ${r.w}×${r.h}. screen.input uses these pixel coordinates.` }] };
    }
    if (m.name === "exec.run") return { isError: r.exit_code !== 0, content: [{ type: "text", text: `exit ${r.exit_code}\n${r.stdout}${r.stderr ? `\nstderr:\n${r.stderr}` : ""}` }] };
    if (m.name === "browser.read" || m.name === "fs.read") return { content: [{ type: "text", text: r.content }] };
    return { content: [{ type: "text", text: JSON.stringify(r, null, 2) }] };
  } catch (e) {
    const msg = e instanceof MiniError ? `Mini error ${e.code}: ${e.message}` : String((e as Error).message || e);
    return { isError: true, content: [{ type: "text", text: msg }] };
  }
});

server.setRequestHandler(ListPromptsRequestSchema, async () => ({ prompts: [{ name: "mini", description: "How to use Mini" }] }));
server.setRequestHandler(GetPromptRequestSchema, async () => ({ messages: [{ role: "user", content: { type: "text", text: agentPrompt({ container: defaultContainer }) } }] }));

await server.connect(new StdioServerTransport());
