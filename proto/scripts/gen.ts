import fs from "node:fs";
import { METHODS, EVENT_TYPES } from "../src/methods.ts";
const out = { protocol: 1, framing: "u32be length + utf8 json, max 16 MiB", events: EVENT_TYPES, methods: METHODS };
fs.writeFileSync(new URL("../methods.json", import.meta.url), JSON.stringify(out, null, 2) + "\n");
console.log(`methods.json: ${METHODS.length} methods, ${EVENT_TYPES.length} events`);
