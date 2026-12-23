import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { McpLaunch } from "./agents/cli.ts";

const ROOT = resolve(import.meta.dirname, "../..");
const PREFIX = "// jav-mcp-v1 ";
const MAX_BYTES = 16 * 1024 * 1024;
const hash = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export function webMcpPath(root: string) {
  const dir = join(root, "build");
  if (!lstatSync(dir).isDirectory()) throw new Error("Directorio del MCP no válido.");
  return join(dir, "mcp.mjs");
}

function fingerprint(root: string, inputs: string[]) {
  const digest = createHash("sha256");
  for (const name of inputs) {
    const data = readFileSync(join(root, name));
    digest.update(JSON.stringify([name, data.length])).update(data);
  }
  return digest.digest("hex");
}

/** Una sola receta para escritorio y web. No cargar esbuild en procesos MCP ni en escritorio. */
export async function compileMcp(root: string, web: boolean) {
  const { build } = await import("esbuild");
  const result = await build({
    absWorkingDir: root, entryPoints: ["src/server/mcp.ts"], write: false, metafile: true,
    platform: "node", format: "esm", target: "node22", bundle: true, logLevel: "warning",
    external: ["bufferutil", "utf-8-validate", "esbuild", "esbuild-wasm", "@libsql/*"],
    banner: { js: 'import { createRequire as __jav_cr } from "node:module"; const require = __jav_cr(import.meta.url);' },
    preserveSymlinks: web, minifyWhitespace: web,
  });
  const code = result.outputFiles[0]!.contents;
  if (!web) return code;
  const files = new Set([...Object.keys(result.metafile.inputs), "package.json", "package-lock.json", "tsconfig.json",
    "scripts/build-mcp.ts", "src/server/mcpWeb.ts", "src/server/mcpWebEntry.ts"]);
  // esbuild omite los manifiestos que solo participan en la resolución (exports, type, main).
  const visited = new Set<string>();
  const missing = new Set<string>();
  for (const [name, input] of Object.entries(result.metafile.inputs)) {
    for (const dep of input.imports) {
      if (dep.external || !dep.original || dep.original.startsWith(".")) continue;
      const pkg = dep.original.split("/").slice(0, dep.original.startsWith("@") ? 2 : 1).join("/");
      // Una instalación más cercana puede cambiar la resolución sin modificar la dependencia antigua.
      for (let dir = dirname(name); dir !== "."; dir = dirname(dir)) {
        const candidate = join(dir, "node_modules", pkg);
        if (existsSync(join(root, candidate))) break;
        missing.add(candidate);
      }
    }
  }
  for (const name of files) {
    for (let dir = dirname(name); dir !== "." && !visited.has(dir); dir = dirname(dir)) {
      visited.add(dir);
      const manifest = join(dir, "package.json");
      if (existsSync(join(root, manifest))) files.add(manifest);
      else missing.add(manifest);
    }
  }
  const inputs = [...files].sort();
  const header = JSON.stringify({ inputs, missing: [...missing].sort(), fingerprint: fingerprint(root, inputs) });
  return Buffer.concat([Buffer.from(PREFIX + header + "\n"), code]);
}

export async function buildWebMcp(root: string) {
  mkdirSync(join(root, "build"), { recursive: true });
  const out = webMcpPath(root);
  const tmp = out + "." + randomUUID();
  const bytes = await compileMcp(root, true);
  writeFileSync(tmp, bytes, { flag: "wx", mode: 0o600 });
  try { renameSync(tmp, out); } finally { rmSync(tmp, { force: true }); }
  return bytes;
}

function artifact(root: string) {
  const file = webMcpPath(root);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Artefacto MCP no válido.");
  return readFileSync(file);
}

/** La huella de confianza procede de la compilación en memoria, nunca del directorio de salida.
 * Comprobar una vez por servidor y fijar la identidad de los bytes para todos los turnos. */
export async function webMcpLaunch(root = ROOT, prepare = false): Promise<McpLaunch | undefined> {
  if (!process.features.typescript || typeof process.getBuiltinModule("node:module").registerHooks !== "function") return;
  try {
    const bytes = prepare ? await buildWebMcp(root) : artifact(root);
    const digest = hash(bytes);
    if (bytes.length > MAX_BYTES || (!prepare && digest !== hash(await compileMcp(root, true)))) return;
    return { command: process.execPath, args: [join(root, "src/server/mcpWebEntry.ts"), digest] };
  } catch {
    return;
  }
}

/** El hijo vuelve a comprobar el artefacto y sus entradas justo antes de cargarlo. */
export function verifiedMcp(expected: string, root = ROOT) {
  try {
    const bytes = artifact(root);
    if (hash(bytes) !== expected) return;
    const header = bytes.subarray(0, bytes.indexOf(10)).toString();
    if (!header.startsWith(PREFIX)) return;
    const receipt = JSON.parse(header.slice(PREFIX.length)) as { inputs: string[]; missing: string[]; fingerprint: string };
    if (receipt.missing.some(name => existsSync(join(root, name)))) return;
    if (fingerprint(root, receipt.inputs) === receipt.fingerprint) return bytes;
  } catch {
    // Una compilación incompleta o fuentes que ya no existen obligan a usar tsx.
  }
}
