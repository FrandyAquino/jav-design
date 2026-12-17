/**
 * Compila la extensión de Jav Design para VS Code / Cursor (Sprint 7):
 *   npx tsx scripts/build-extension.ts                → extension/dist (extensión, servidor + MCP, editor, pruebas)
 *   npx tsx scripts/build-extension.ts --skip-editor  → reutiliza dist/ ya compilado (no lanza `vite build`)
 *   npx tsx scripts/build-extension.ts --vsix         → además empaqueta build/extension/jav-design-ide-<versión>.vsix
 *
 * No publica nada. `extension/` tiene su propio package.json y lockfile (`@types/vscode`, `@vscode/vsce`); aquí se
 * usan el esbuild y el Vite del repositorio sin tocar sus dependencias.
 *
 */
import { build } from "esbuild";
import { packageCodeRuntime, packageRegistryRuntime } from "./package-code-runtime.ts";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EXT = join(ROOT, "extension");
const OUT = join(EXT, "dist");
const args = new Set(process.argv.slice(2));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

if (!args.has("--skip-editor")) execFileSync(process.execPath, [join(ROOT, "node_modules", "vite", "bin", "vite.js"), "build"], { cwd: ROOT, stdio: "inherit" });
if (!existsSync(join(ROOT, "dist", "index.html"))) throw new Error("falta dist/index.html: compila el editor (npm run build)");
cpSync(join(ROOT, "dist"), join(OUT, "editor"), { recursive: true });

// Servidor y MCP: ESM con top-level await; las dependencias CommonJS necesitan require (igual que el escritorio).
const esm = {
  bundle: true,
  platform: "node" as const,
  format: "esm" as const,
  target: "node22",
  // El IDE entra directo al editor y no activa el índice nativo de Inicio.
  external: ["bufferutil", "utf-8-validate", "esbuild", "esbuild-wasm", "@libsql/*"],
  banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
  logLevel: "warning" as const,
};
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "main.ts")], outfile: join(OUT, "server", "server.mjs") });
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "mcp.ts")], outfile: join(OUT, "server", "mcp.mjs") });
// Hilo de decodificación de la captura web v2 (spec 066 · D4): `decoderPool.ts` lo busca junto a `server.mjs`.
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "web", "snapshotWorker.ts")], outfile: join(OUT, "server", "webSnapshotWorker.mjs") });
await packageCodeRuntime(join(OUT, "server"));
await packageRegistryRuntime(join(OUT, "server"));

// La extensión: CommonJS (el host la carga con require), `vscode` lo pone el host.
const cjs = { bundle: true, platform: "node" as const, format: "cjs" as const, target: "node20", external: ["vscode", "bufferutil", "utf-8-validate"], logLevel: "warning" as const };
await build({ ...cjs, entryPoints: [join(EXT, "src", "extension.ts")], outfile: join(OUT, "extension.cjs") });
// Suite del host de pruebas (no entra en el VSIX: `.vscodeignore`).
await build({ ...cjs, entryPoints: [join(EXT, "test", "suite.ts")], outfile: join(OUT, "test", "suite.cjs") });

console.log(`Extensión compilada en ${OUT}`);

if (args.has("--vsix")) {
  const version = (JSON.parse(readFileSync(join(EXT, "package.json"), "utf8")) as { version: string }).version;
  const target = join(ROOT, "build", "extension", `jav-design-ide-${version}.vsix`);
  mkdirSync(join(ROOT, "build", "extension"), { recursive: true });
  execFileSync(
    process.execPath,
    [join(EXT, "node_modules", "@vscode", "vsce", "vsce"), "package", "--no-dependencies", "--skip-license", "--allow-missing-repository", "--out", target],
    { cwd: EXT, stdio: "inherit" },
  );
  console.log(`VSIX: ${target}`);
}
