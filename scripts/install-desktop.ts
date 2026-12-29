/**
 * `npm run desktop:install -- --channel nightly [--dest /Applications]`: instala el artefacto de `desktop:build`
 * del canal indicado (producción solo si se nombra con `--channel production`).
 *
 * Comprueba recibo, identidad y firma; se niega si esa app está abierta; copia a una carpeta temporal del destino,
 * vuelve a verificar la copia y solo entonces aparta la versión anterior y pone la nueva. Si algo falla, restaura
 * la anterior. Nunca toca la app del otro canal ni termina procesos.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { channelIdentity } from "../desktop/channel.ts";
import { unpackedDir } from "./desktop-config.ts";
import { hashTree, manifestChannel, readBuildManifest } from "./desktopBuild.ts";
import { installOptions, installPlan, receiptProblem, runningInstalled } from "./desktopInstall.ts";
import { desktopProcesses } from "./desktopRebuild.ts";

function main() {
  const options = installOptions(process.argv.slice(2));
  if (options.help) {
    console.log("npm run desktop:install -- --channel nightly|production [--dest /carpeta/absoluta]\nInstala el artefacto verificado de desktop:build. No cierra apps ni toca el otro canal.");
    return;
  }
  if (process.platform !== "darwin") throw new Error("desktop:install solo está disponible en macOS.");
  const root = resolve(import.meta.dirname, "..");
  const id = channelIdentity(options.channel);
  const output = unpackedDir("mac", process.arch === "arm64" ? "arm64" : "x64");
  const artifact = join(root, id.releaseDir, output, `${id.productName}.app`);
  const receiptFile = join(root, id.releaseDir, `${output}-receipt.json`);
  if (!existsSync(artifact) || !existsSync(receiptFile)) throw new Error(`No hay artefacto de ${id.productName}. Ejecuta antes npm run desktop:build -- --channel ${options.channel}.`);
  if (!existsSync(options.dest)) throw new Error(`No existe el destino ${options.dest}.`);

  const manifest = readBuildManifest(join(artifact, "Contents/Resources/build-identity.json"));
  if (manifestChannel(manifest) !== options.channel) throw new Error(`El artefacto es del canal ${manifestChannel(manifest)}.`);
  const artifactHash = hashTree(artifact);
  const problem = receiptProblem(JSON.parse(readFileSync(receiptFile, "utf8")) as Record<string, unknown>, { channel: options.channel, artifact, buildId: manifest.buildId, artifactHash });
  if (problem) throw new Error(`${problem} Ejecuta de nuevo desktop:build -- --channel ${options.channel}.`);
  const verify = (app: string) => execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit", timeout: 60_000 });
  verify(artifact);

  const plan = installPlan(options.channel, options.dest, `${Date.now()}-${process.pid}`);
  const running = runningInstalled(desktopProcesses(), plan.target);
  if (running.length) throw new Error(`${id.productName} está abierta. Ciérrala normalmente y vuelve a instalar.\n${running.map((p) => `PID ${p.pid}: ${p.command}`).join("\n")}`);

  let moved = false;
  let placed = false;
  try {
    // `ditto` conserva enlaces, permisos y firma. La copia se verifica antes de retirar nada.
    execFileSync("ditto", [artifact, plan.staging], { stdio: "inherit" });
    if (hashTree(plan.staging) !== artifactHash) throw new Error("La copia no coincide con el artefacto.");
    verify(plan.staging);
    if (runningInstalled(desktopProcesses(), plan.target).length) throw new Error(`${id.productName} se abrió durante la copia. No se cambió nada.`);
    if (existsSync(plan.target)) { renameSync(plan.target, plan.previous); moved = true; }
    renameSync(plan.staging, plan.target);
    placed = true;
    if (hashTree(plan.target) !== artifactHash) throw new Error("La app instalada no coincide con el artefacto.");
    verify(plan.target);
  } catch (error) {
    // Solo se retira lo que puso este intento; la versión anterior vuelve a su sitio.
    if (placed) rmSync(plan.target, { recursive: true, force: true });
    if (moved && existsSync(plan.previous)) { renameSync(plan.previous, plan.target); }
    throw error;
  } finally {
    rmSync(plan.staging, { recursive: true, force: true });
  }
  if (moved) rmSync(plan.previous, { recursive: true, force: true });
  console.log(JSON.stringify({ channel: options.channel, installed: plan.target, buildId: manifest.buildId, commit: manifest.commit, artifactHash, signingVerified: true, replacedPrevious: moved }, null, 2));
}

try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
