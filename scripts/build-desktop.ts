/**
 * Compila la app de escritorio:
 *   npx tsx scripts/build-desktop.ts         → build/desktop (main de Electron + servidor y MCP empaquetados)
 * El editor (dist/) lo compila `vite build` antes; electron-builder empaqueta el resultado.
 */
import { build } from "esbuild";
import { packageCodeRuntime, packageRegistryRuntime } from "./package-code-runtime.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OUT = join(ROOT, "build", "desktop");
rmSync(OUT, { recursive: true, force: true });

// Proceso principal de Electron (CommonJS: "type": "module" en package.json obliga a .cjs).
await build({
  entryPoints: [join(ROOT, "desktop", "main.ts")],
  outfile: join(OUT, "main.cjs"),
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
  define: { JAV_SEED_DIR: JSON.stringify(join(ROOT, "documents")) },
  logLevel: "warning",
});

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
await packageCodeRuntime(join(OUT, "server"));
await packageRegistryRuntime(join(OUT, "server"));

console.log(`App de escritorio compilada en ${OUT}`);
