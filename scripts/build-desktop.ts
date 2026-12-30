/**
 * Compila la app de escritorio:
 *   npx tsx scripts/build-desktop.ts                    → build/desktop (main de Electron + servidor y MCP empaquetados)
 *   npx tsx scripts/build-desktop.ts --channel nightly  → build/desktop-nightly (canal fijado en main.cjs y la identidad)
 * El editor (dist/) lo compila `vite build` antes; electron-builder empaqueta el resultado.
 */
import { build, version as esbuildVersion } from "esbuild";
import { packageCodeRuntime, packageRegistryRuntime } from "./package-code-runtime.ts";
import { cpSync, existsSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hashTree, sourceIdentity, type DesktopBuildManifest } from "./desktopBuild.ts";
import { compileMcp } from "../src/server/mcpWeb.ts";
import { channelFromArgs, channelIdentity } from "../desktop/channel.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const channel = channelFromArgs(process.argv.slice(2));
const identity = channelIdentity(channel);
// Cada canal compila en su carpeta: construir uno nunca borra el del otro.
const OUT = join(ROOT, identity.buildDir);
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
  external: ["bufferutil", "utf-8-validate", "esbuild", "esbuild-wasm", "@libsql/*"],
  banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
  logLevel: "warning" as const,
};
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "main.ts")], outfile: join(OUT, "server", "server.mjs") });
writeFileSync(join(OUT, "server", "mcp.mjs"), await compileMcp(ROOT, false));
// La utilidad trabaja en el repositorio del cliente, sin cargar su código en Electron.
await build({
  ...esm,
  stdin: {contents: 'import { runHandoff } from "./src/server/cli/handoff.ts"; process.exitCode = await runHandoff(process.argv.slice(2));', resolveDir:ROOT, sourcefile:"handoff.ts", loader:"ts"},
  outfile: join(OUT, "server", "handoff.mjs"),
  banner: {js: `${esm.banner.js}\nimport {fileURLToPath as __jav_file} from "node:url"; const __filename = __jav_file(import.meta.url);`},
});
// Hilo de decodificación de la captura web v2 (spec 066 · D4): `decoderPool.ts` lo busca junto a `server.mjs`.
await build({ ...esm, entryPoints: [join(ROOT, "src", "server", "web", "snapshotWorker.ts")], outfile: join(OUT, "server", "webSnapshotWorker.mjs") });
await packageCodeRuntime(join(OUT, "server"));
await packageRegistryRuntime(join(OUT, "server"));
// El driver JS se empaqueta en server.mjs y carga el binario N-API de su plataforma por nombre.
const driver = JSON.parse(readFileSync(join(ROOT, "node_modules/libsql/package.json"), "utf8")) as { optionalDependencies: Record<string, string> };
for (const name of Object.keys(driver.optionalDependencies)) {
  const binary = join(ROOT, "node_modules", name);
  if (existsSync(binary)) cpSync(binary, join(OUT, "server/node_modules", name), { recursive: true, dereference: true });
}

// El id también fija el runtime realmente generado, no solo sus fuentes/configuración.
const serverHash = hashTree(join(OUT, "server"));
const builtAt = new Date().toISOString();
const buildId = createHash("sha256").update(JSON.stringify({ ...source, editorHash, serverHash, seedDirectory: join(ROOT, "documents"), channel, node: process.version, electronVersion, esbuildVersion })).digest("hex");
await build({
  entryPoints: [join(ROOT, "desktop", "main.ts")],
  outfile: join(OUT, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  define: {
    JAV_SEED_DIR: JSON.stringify(join(ROOT, "documents")), JAV_BUILD_ID: JSON.stringify(buildId),
    // El canal queda fijado en el binario: la app nunca lo toma del entorno.
    JAV_CHANNEL: JSON.stringify(channel), JAV_BUILD_COMMIT: JSON.stringify(source.commit), JAV_BUILT_AT: JSON.stringify(builtAt),
  },
  logLevel: "warning",
});

if (sourceIdentity(ROOT).sourceHash !== source.sourceHash || hashTree(join(ROOT, "dist")) !== editorHash) {
  throw new Error("Las fuentes o el editor cambiaron durante la compilación. Repite el build cuando terminen las ediciones.");
}
const manifest: DesktopBuildManifest = {
  schema: 1, buildId, channel, ...source, builtAt, node: process.version, electron: electronVersion,
  hashes: { main: hashTree(join(OUT, "main.cjs")), server: serverHash, editor: editorHash },
};
writeFileSync(join(OUT, "build-identity.json"), `${JSON.stringify(manifest, null, 2)}\n`);

console.log(`App de escritorio (${identity.productName}) compilada en ${OUT}`);
