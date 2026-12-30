/** Reconstrucción nativa de macOS con identidad y diagnóstico, sin sustituir /Applications. */
import { execFileSync, spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { STARTUP_MESSAGES } from "../desktop/startup.ts";
import { hashTree, readBuildManifest, sourceIdentity } from "./desktopBuild.ts";
import { conflictingDesktops, desktopProcesses, rebuildOptions, waitForDesktop } from "./desktopRebuild.ts";
import { unpackedDir } from "./desktop-config.ts";
import { channelIdentity } from "../desktop/channel.ts";
import { manifestChannel } from "./desktopBuild.ts";

async function main() {
  const options = rebuildOptions(process.argv.slice(2));
  if (options.help) {
    console.log("npm run desktop:rebuild -- [--channel production|nightly] [--open] [--timeout-ms 30000] | --verify-only\nReconstruye y verifica el artefacto generado en release/. --open espera servidor y renderer del mismo build. Solo macOS nativo; no instala, cierra otras apps ni modifica el llavero.");
    return;
  }
  if (process.platform !== "darwin" || !["arm64", "x64"].includes(process.arch)) throw new Error("Este flujo supervisado requiere macOS nativo arm64/x64. desktop:build y desktop:matrix conservan los demás destinos; no están certificados por este comando.");
  const root = resolve(import.meta.dirname, "..");
  const id = channelIdentity(options.channel);
  const outputName = unpackedDir("mac", process.arch as "arm64" | "x64");
  const artifact = join(root, id.releaseDir, outputName, `${id.productName}.app`);
  const executable = join(artifact, "Contents", "MacOS", id.productName);
  const receiptFile = join(root, id.releaseDir, `${outputName}-receipt.json`);
  const refuseConflicts = () => {
    const conflicts = conflictingDesktops(desktopProcesses(), artifact, options.open, id.productName);
    if (conflicts.length) throw new Error(`Hay instancias abiertas; ciérralas normalmente antes de reconstruir/abrir. No se termina ningún proceso.\n${conflicts.map(p => `PID ${p.pid}: ${p.command}`).join("\n")}`);
  };
  if (!options.verifyOnly) {
    refuseConflicts();
    const before = sourceIdentity(root);
    execFileSync("npm", ["run", "desktop:build", "--", "--channel", options.channel], { cwd: root, stdio: "inherit" });
    if (sourceIdentity(root).sourceHash !== before.sourceHash) throw new Error("Las fuentes cambiaron durante el build completo. No se abre el artefacto; repite cuando terminen las ediciones.");
  }
  const manifest = readBuildManifest(join(artifact, "Contents/Resources/build-identity.json"));
  if (manifestChannel(manifest) !== options.channel) throw new Error(`El artefacto es del canal ${manifestChannel(manifest)}, no de ${options.channel}.`);
  const receipt = JSON.parse(readFileSync(receiptFile, "utf8")) as { artifact: string; artifactHash: string; buildId: string; sourceHash: string };
  if (receipt.artifact !== artifact || receipt.buildId !== manifest.buildId || receipt.sourceHash !== manifest.sourceHash || receipt.artifactHash !== hashTree(artifact)) throw new Error("El artefacto no coincide con su recibo. Ejecuta desktop:rebuild de nuevo.");
  execFileSync("codesign", ["--verify", "--deep", "--strict", artifact], { stdio: "inherit", timeout: 30_000 });
  const sourceMatchesWorkingTree = sourceIdentity(root).sourceHash === manifest.sourceHash;
  console.log(JSON.stringify({ channel: options.channel, artifact, buildId: manifest.buildId, sourceHash: manifest.sourceHash, sourceMatchesWorkingTree, commit: manifest.commit, dirty: manifest.dirty, artifactHash: receipt.artifactHash, signingVerified: true, receiptFile, rendererValidated: false }, null, 2));
  if (!options.open) return;
  if (!sourceMatchesWorkingTree) throw new Error("El artefacto es íntegro, pero las fuentes actuales son distintas. Repite desktop:rebuild antes de abrir.");
  refuseConflicts();
  const runs = join(root, ".factory/desktop-rebuild", options.channel);
  mkdirSync(runs, { recursive: true });
  const run = mkdtempSync(join(runs, "launch-"));
  const startupFile = join(run, "startup.json");
  const logFile = join(run, "desktop.log");
  const fd = openSync(logFile, "a", 0o600);
  const env: NodeJS.ProcessEnv = { ...process.env, JAV_STARTUP_REPORT: startupFile };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = (() => {
    try { return spawn(executable, [], { env, detached: true, stdio: ["ignore", fd, fd] }); }
    finally { closeSync(fd); }
  })();
  await new Promise<void>((resolveStarted, reject) => { child.once("spawn", resolveStarted); child.once("error", reject); });
  const desktopPid = child.pid!;
  child.unref();
  const result = await waitForDesktop(startupFile, { buildId: manifest.buildId, desktopPid, executable }, options.timeoutMs);
  const launchReceipt = join(run, "receipt.json");
  writeFileSync(launchReceipt, `${JSON.stringify({ ...result, artifact, artifactHash: receipt.artifactHash, buildId: manifest.buildId, sourceHash: manifest.sourceHash, desktopPid, executable, logFile, checkedAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
  console.log(`${result.status}: ${STARTUP_MESSAGES[result.status]}\nRecibo: ${launchReceipt}\nLog: ${logFile}`);
  if (result.status !== "ready") process.exitCode = 1;
}

await main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
