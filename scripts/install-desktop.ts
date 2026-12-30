/**
 * `npm run desktop:install -- --channel nightly [--dest /Applications]`: instala el artefacto de `desktop:build`
 * del canal indicado (producción solo si se nombra con `--channel production`).
 *
 * Comprueba recibo, identidad y firma; toma un candado por destino canónico y recupera un intento interrumpido; se
 * niega si esa app está abierta; copia a una carpeta temporal del destino, vuelve a verificar la copia y solo entonces
 * aparta la versión anterior y pone la nueva. Si algo falla, restaura la anterior. Nunca toca la app del otro canal ni
 * termina procesos.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { channelIdentity } from "../desktop/channel.ts";
import { unpackedDir } from "./desktop-config.ts";
import { hashTree, manifestChannel, readBuildManifest } from "./desktopBuild.ts";
import { installOptions, productionNotice, receiptProblem, runInstall, runningInstalled } from "./desktopInstall.ts";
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

  // Candado por destino, recuperación de intentos interrumpidos, `lstat` de destino y copia, y retirada solo de lo
  // que puso este intento (`desktopInstall.ts · runInstall`).
  const result = runInstall(options.channel, artifact, options.dest, artifactHash, {
    copy: (from, to) => execFileSync("ditto", [from, to], { stdio: "inherit" }),
    verify,
    hash: hashTree,
    running: (target) => runningInstalled(desktopProcesses(), target).length > 0,
  });
  console.log(JSON.stringify({ channel: options.channel, installed: result.target, buildId: manifest.buildId, commit: manifest.commit, artifactHash, signingVerified: true, replacedPrevious: result.replacedPrevious, recovered: result.recovered, review: result.review }, null, 2));
  // Restos que se conservaron porque no eran de esta instalación o no se pudieron identificar: la persona decide.
  for (const note of result.review) console.warn(`Revisa: ${note}`);
  const notice = productionNotice(options.channel, options.dest);
  if (notice) console.warn(notice);
}

try { main(); } catch (error) { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; }
