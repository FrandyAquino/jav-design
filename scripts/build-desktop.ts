/**
 * Compila la app de escritorio:
 *   npx tsx scripts/build-desktop.ts         → build/desktop (main de Electron + servidor y MCP empaquetados)
 * El editor (dist/) lo compila `vite build` antes; electron-builder empaqueta el resultado.
 */
import { build, version as esbuildVersion } from "esbuild";
import { packageCodeRuntime, packageRegistryRuntime } from "./package-code-runtime.ts";
import { rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashTree, sourceIdentity, type DesktopBuildManifest } from "./desktopBuild.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "build", "desktop");
const source = sourceIdentity(ROOT);
const editorHash = hashTree(join(ROOT, "dist"));
const electronVersion = (JSON.parse(readFileSync(join(ROOT, "node_modules/electron/package.json"), "utf8")) as { version: string }).version;
rmSync(OUT, { recursive: true, force: true });

// Servidor y MCP: ESM con top-level await; las dependencias CommonJS necesitan require.
const esm = {
  bundle: true,
  platform: "node" as const,
  format: "esm" as const,
  target: "node22",
  external: ["bufferutil", "utf-8-validate", "esbuild", "esbuild-wasm"],
  banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
  logLevel: "warning" as const,
};
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "main.ts")], outfile: join(OUT, "server", "server.mjs") });
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "mcp.ts")], outfile: join(OUT, "server", "mcp.mjs") });
// Hilo de decodificación de la captura web v2 (spec 066 · D4): `decoderPool.ts` lo busca junto a `server.mjs`.
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "web", "snapshotWorker.ts")], outfile: join(OUT, "server", "webSnapshotWorker.mjs") });
await packageCodeRuntime(join(OUT, "server"));
await packageRegistryRuntime(join(OUT, "server"));

// El id también fija el runtime realmente generado, no solo sus fuentes/configuración.
const serverHash = hashTree(join(OUT, "server"));
const buildId = createHash("sha256").update(JSON.stringify({ ...source, editorHash, serverHash, seedDirectory: join(ROOT, "documents"), node: process.version, electronVersion, esbuildVersion })).digest("hex");
await build({
  entryPoints: [join(ROOT, "desktop", "main.ts")],
  outfile: join(OUT, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  define: { JAV_SEED_DIR: JSON.stringify(join(ROOT, "documents")), JAV_BUILD_ID: JSON.stringify(buildId) },
  logLevel: "warning",
});

if (sourceIdentity(ROOT).sourceHash !== source.sourceHash || hashTree(join(ROOT, "dist")) !== editorHash) {
  throw new Error("Las fuentes o el editor cambiaron durante la compilación. Repite el build cuando terminen las ediciones.");
}
const manifest: DesktopBuildManifest = {
  schema: 1, buildId, ...source, builtAt: new Date().toISOString(), node: process.version, electron: electronVersion,
  hashes: { main: hashTree(join(OUT, "main.cjs")), server: serverHash, editor: editorHash },
};
writeFileSync(join(OUT, "build-identity.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`App de escritorio compilada en ${OUT}`);
