/**
 * Empaqueta la app de escritorio con electron-builder y la configuración de `scripts/desktop-config.ts`.
 *
 *   npx tsx scripts/package-desktop.ts                      → plataforma y arquitectura de esta máquina, destino dir
 *   npx tsx scripts/package-desktop.ts --os mac --arch x64  → otro destino (compilación cruzada: NO es validación)
 *   npx tsx scripts/package-desktop.ts --target dmg         → otro formato del mismo sistema
 *   npx tsx scripts/package-desktop.ts --config-only        → solo escribe y valida build/desktop/electron-builder.json
 *   npx tsx scripts/package-desktop.ts --channel nightly    → «Jav Design Nightly» desde build/desktop-nightly en release-nightly/
 *
 * Requiere `vite build` y `tsx scripts/build-desktop.ts` antes. En macOS firma ad hoc cada `.app` resultante (sin
 * identidad: no está notarizada) y comprueba la firma. Las compilaciones para otro sistema o arquitectura se
 * marcan como cruzadas en la salida: un artefacto cruzado no sustituye la prueba nativa.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { extractFile } from "@electron/asar";
import { arch as hostArch, platform as hostPlatform } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESKTOP_MATRIX, desktopBuilderConfig, unpackedDir, type DesktopArch, type DesktopOs } from "./desktop-config.ts";
import { hashTree, manifestChannel, readBuildManifest } from "./desktopBuild.ts";
import { channelFromArgs, channelIdentity } from "../desktop/channel.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const hostOs: DesktopOs | null = hostPlatform() === "darwin" ? "mac" : hostPlatform() === "win32" ? "win" : hostPlatform() === "linux" ? "linux" : null;
const os = (flag("os") ?? hostOs) as DesktopOs;
const arch = (flag("arch") ?? (hostArch() === "arm64" ? "arm64" : "x64")) as DesktopArch;
const target = flag("target") ?? "dir";
if (!DESKTOP_MATRIX[os]) throw new Error(`--os debe ser mac, win o linux`);
if (!DESKTOP_MATRIX[os].archs.includes(arch)) throw new Error(`--arch ${arch} no está en la matriz de ${os}`);
if (!DESKTOP_MATRIX[os].targets.includes(target)) throw new Error(`--target ${target} no está en la matriz de ${os}`);
const channel = channelFromArgs(args);
const id = channelIdentity(channel);
const PRODUCT_NAME = id.productName;
const BUILD = id.buildDir;
const cross = os !== hostOs || arch !== (hostArch() === "arm64" ? "arm64" : "x64");

const configFile = join(ROOT, BUILD, "electron-builder.json");
mkdirSync(join(ROOT, BUILD), { recursive: true });
const config = desktopBuilderConfig(channel);
const nativeDriver = `${BUILD}/server/node_modules/@libsql`;
if (existsSync(join(ROOT, nativeDriver))) config.extraResources.push({ from: nativeDriver, to: "server/node_modules/@libsql", filter: ["**/*"] });
writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);

// Validación con el esquema del electron-builder instalado (el mismo que usa `build`).
const { validateConfiguration } = (await import("app-builder-lib/out/util/config/config.js")) as unknown as {
  validateConfiguration: (config: unknown, logger: { add: () => void }) => Promise<void>;
};
await validateConfiguration(config, { add: () => {} });
console.log(`Configuración válida para electron-builder: ${configFile}`);
if (args.includes("--config-only")) process.exit(0);

const targets = os === "mac" ? [`darwin-${arch}`] : os === "win" ? [`win32-${arch}-msvc`] : [`linux-${arch}-gnu`, `linux-${arch}-musl`];
if (!targets.some(name => existsSync(join(ROOT, nativeDriver, name, "index.node")))) {
  console.warn(`No se encontró libSQL para ${os}/${arch}. El índice de Inicio en ese destino usará memoria sin persistencia.`);
}

// `webSnapshotWorker.mjs` junto a `server.mjs`: sin él la captura web cae siempre a v1 (`workerUnavailable`, spec 066).
for (const need of [join(ROOT, "dist", "index.html"), join(ROOT, BUILD, "main.cjs"), join(ROOT, BUILD, "server", "server.mjs"), join(ROOT, BUILD, "server", "webSnapshotWorker.mjs")]) {
  if (!existsSync(need)) throw new Error(`falta ${need}: ejecuta antes \`vite build\` y \`tsx scripts/build-desktop.ts --channel ${channel}\``);
}
const identity = readBuildManifest(join(ROOT, BUILD, "build-identity.json"));
if (manifestChannel(identity) !== channel) throw new Error(`${BUILD} es del canal ${manifestChannel(identity)}, no de ${channel}.`);
if (hashTree(join(ROOT, "dist")) !== identity.hashes.editor || hashTree(join(ROOT, BUILD, "server")) !== identity.hashes.server || hashTree(join(ROOT, BUILD, "main.cjs")) !== identity.hashes.main) {
  throw new Error("Los recursos cambiaron después del build. Ejecuta desktop:build de nuevo.");
}

const { build, Platform, Arch } = await import("electron-builder");
const platform = os === "mac" ? Platform.MAC : os === "win" ? Platform.WINDOWS : Platform.LINUX;
await build({
  projectDir: ROOT,
  config: configFile,
  targets: platform.createTarget([target], arch === "arm64" ? Arch.arm64 : Arch.x64),
  publish: "never",
});

const out = join(ROOT, id.releaseDir, unpackedDir(os, arch));
const resources = os === "mac" ? join(out, `${PRODUCT_NAME}.app`, "Contents", "Resources") : join(out, "resources");
if (readBuildManifest(join(resources, "build-identity.json")).buildId !== identity.buildId || hashTree(join(resources, "editor")) !== identity.hashes.editor || hashTree(join(resources, "server")) !== identity.hashes.server ||
  hashTree(join(ROOT, BUILD, "main.cjs")) !== identity.hashes.main || !extractFile(join(resources, "app.asar"), `${BUILD}/main.cjs`).equals(readFileSync(join(ROOT, BUILD, "main.cjs")))) {
  throw new Error("Los recursos empaquetados no coinciden con la identidad del build.");
}
for (const file of ["webSnapshotWorker.mjs", "node_modules/esbuild-wasm/esbuild.wasm", "node_modules/esbuild-wasm/lib/browser.js", "node_modules/tailwindcss/package.json", "node_modules/tailwindcss/dist/lib.mjs", "registry-runtime.js", "registry-font.css", "registry-tailwind.css"]) {
  if (!existsSync(join(resources, "server", file))) throw new Error(`El paquete no contiene el runtime requerido: ${file}`);
}
if (os === "mac" && hostOs === "mac") {
  const app = join(out, `${PRODUCT_NAME}.app`);
  if (existsSync(app)) {
    // Ad hoc (sin identidad): Apple Silicon no ejecuta binarios sin firma; Intel lo acepta igual.
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
    execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
    console.log(`Firmada ad hoc: ${app}`);
  }
}
const artifact = os === "mac" ? join(out, `${PRODUCT_NAME}.app`) : out;
writeFileSync(join(ROOT, id.releaseDir, `${unpackedDir(os, arch)}-receipt.json`), `${JSON.stringify({ ...identity, channel, artifact, artifactHash: hashTree(artifact), os, arch, target, cross, signingVerified: os === "mac" && hostOs === "mac", nativeValidated: false }, null, 2)}\n`);
console.log(JSON.stringify({ channel, os, arch, target, output: out, cross, nativeValidated: false }, null, 2));
if (cross) console.log("Compilación cruzada: el artefacto no está probado en su sistema. No cuenta como validación nativa.");
