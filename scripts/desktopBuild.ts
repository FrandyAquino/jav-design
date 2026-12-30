import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, readlinkSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { isDesktopChannel, type DesktopChannel } from "../desktop/channel.ts";

/** Hash de nombres, tipos y contenido; no sigue symlinks de frameworks ni del workspace. */
export function hashTree(path: string): string {
  const hash = createHash("sha256");
  function visit(file: string) {
    const stat = lstatSync(file);
    hash.update(JSON.stringify([relative(path, file), stat.isSymbolicLink() ? "link" : stat.isDirectory() ? "dir" : "file"]));
    if (stat.isSymbolicLink()) hash.update(readlinkSync(file));
    else if (stat.isDirectory()) for (const name of readdirSync(file).sort()) visit(join(file, name));
    else if (stat.isFile()) hash.update(createHash("sha256").update(readFileSync(file)).digest());
    else throw new Error(`Tipo de archivo no admitido: ${file}`);
  }
  visit(path);
  return hash.digest("hex");
}

export function sourceIdentity(root: string) {
  const inputs = ["src", "desktop", "scripts", "package.json", "package-lock.json", "vite.config.ts", "tsconfig.json"];
  const sourceHash = createHash("sha256");
  for (const path of inputs) if (existsSync(join(root, path))) sourceHash.update(path).update(hashTree(join(root, path)));
  const git = (args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  return { sourceHash: sourceHash.digest("hex"), commit: git(["rev-parse", "HEAD"]), dirty: git(["status", "--porcelain", "--untracked-files=normal"]) !== "" };
}

export interface DesktopBuildManifest {
  schema: 1;
  buildId: string;
  /** Canal fijado al compilar; los builds anteriores a Nightly no lo traen y son de producción. */
  channel?: DesktopChannel;
  sourceHash: string;
  commit: string;
  dirty: boolean;
  builtAt: string;
  node: string;
  electron: string;
  hashes: { main: string; server: string; editor: string };
}

export function readBuildManifest(file: string): DesktopBuildManifest {
  const value = JSON.parse(readFileSync(file, "utf8")) as DesktopBuildManifest;
  if (value.schema !== 1 || !/^[a-f0-9]{64}$/.test(value.buildId) || !/^[a-f0-9]{64}$/.test(value.sourceHash) ||
    (value.channel !== undefined && !isDesktopChannel(value.channel)) ||
    !value.hashes || ![value.hashes.main, value.hashes.server, value.hashes.editor].every(hash => typeof hash === "string" && /^[a-f0-9]{64}$/.test(hash))) {
    throw new Error(`Identidad de build inválida: ${file}`);
  }
  return value;
}

/** Canal de una identidad de build (`production` si es anterior a los canales). */
export const manifestChannel = (manifest: DesktopBuildManifest): DesktopChannel => manifest.channel ?? "production";
