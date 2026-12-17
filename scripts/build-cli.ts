/**
 * Compila `jav` autónomo (Sprint 7 · R4) en build/cli/:
 *   build/cli/jav.mjs            CLI (ESM, Node ≥ 22, sin tsx ni fuentes)
 *   build/cli/server/server.mjs  servidor de Jav empaquetado (el mismo main.ts)
 *   build/cli/server/mcp.mjs     MCP empaquetado (lo usan los agentes)
 *   build/cli/editor/            editor compilado (lo pinta Chrome headless)
 *
 *   npx tsx scripts/build-cli.ts                 compila también el editor en build/cli/editor (no toca dist/)
 *   npx tsx scripts/build-cli.ts --reuse-dist    copia el dist/ actual en vez de compilarlo
 *
 * Ejecutar: node build/cli/jav.mjs -i in.jav --image out.png
 * Requisitos en la máquina: Node ≥ 22, Chrome/Chromium (para imágenes y capturas del agente) y, para -p,
 * Claude Code o Codex con su sesión iniciada (o perfiles por API).
 */
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { packageCodeRuntime, packageRegistryRuntime } from "./package-code-runtime.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "build", "cli");
const reuseDist = process.argv.includes("--reuse-dist");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "server"), { recursive: true });

const esm = {
  bundle: true,
  platform: "node" as const,
  format: "esm" as const,
  target: "node22",
  external: ["bufferutil", "utf-8-validate", "esbuild", "esbuild-wasm"],
  banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
  logLevel: "warning" as const,
};

await build({
  ...esm,
  stdin: { contents: 'import { runMain } from "./src/server/cli/main.ts";\nawait runMain();\n', resolveDir: ROOT, sourcefile: "jav-cli-entry.ts", loader: "ts" },
  outfile: join(OUT, "jav.mjs"),
  banner: { js: `#!/usr/bin/env node\n${esm.banner.js}\nimport {fileURLToPath as __jav_file} from "node:url"; const __filename = __jav_file(import.meta.url);` },
  define: { __JAV_CLI_BUNDLE__: "true" },
});
chmodSync(join(OUT, "jav.mjs"), 0o755);
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "main.ts")], outfile: join(OUT, "server", "server.mjs") });
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "mcp.ts")], outfile: join(OUT, "server", "mcp.mjs") });
// Hilo de decodificación de la captura web v2 (spec 066 · D4): `decoderPool.ts` lo busca junto a `server.mjs`.
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "web", "snapshotWorker.ts")], outfile: join(OUT, "server", "webSnapshotWorker.mjs") });
await packageCodeRuntime(join(OUT, "server"));
await packageRegistryRuntime(join(OUT, "server"));

const editor = join(OUT, "editor");
if (reuseDist) {
  if (!existsSync(join(ROOT, "dist", "index.html"))) throw new Error("--reuse-dist: falta dist/index.html (npm run build)");
  cpSync(join(ROOT, "dist"), editor, { recursive: true });
} else {
  // Compilación propia del editor: no pisa el dist/ que pueda estar usando otro proceso.
  const vite = spawnSync(process.execPath, [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build", "--outDir", editor, "--emptyOutDir"], { cwd: ROOT, stdio: "inherit" });
  if (vite.status !== 0) throw new Error("vite build falló");
}
if (!existsSync(join(editor, "index.html"))) throw new Error("el editor empaquetado no tiene index.html");
console.log(`jav compilado en ${OUT}\n  node ${join(OUT, "jav.mjs")} --help`);
