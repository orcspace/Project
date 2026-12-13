// Bundles main, preload and renderer into dist/. Renderer is loaded via file://, no dev server.
import { build } from "esbuild";
import fs from "node:fs";
const common = { bundle: true, sourcemap: true, logLevel: "info" };
await build({ ...common, entryPoints: ["src/main/main.ts"], outfile: "dist/main.cjs", platform: "node", format: "cjs", external: ["electron"] });
await build({ ...common, entryPoints: ["src/main/preload.ts"], outfile: "dist/preload.cjs", platform: "node", format: "cjs", external: ["electron"] });
await build({ ...common, entryPoints: { renderer: "src/renderer/index.tsx" }, outdir: "dist", platform: "browser", format: "iife", minify: true, jsx: "automatic", loader: { ".css": "css" } });
fs.copyFileSync("src/renderer/index.html", "dist/index.html");
