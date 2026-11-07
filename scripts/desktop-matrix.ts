/**
 * Matriz de escritorio: qué se puede empaquetar y qué está probado de verdad en esta máquina.
 *
 *   npx tsx scripts/desktop-matrix.ts           → informe (valida la configuración, mira artefactos)
 *   npx tsx scripts/desktop-matrix.ts --run     → además empaqueta el destino nativo y corre la prueba empaquetada
 *   npx tsx scripts/desktop-matrix.ts --run --agent claude   → incluye un turno real del CLI
 *
 * Solo la combinación sistema/arquitectura de esta máquina puede quedar «nativa: probada». Las demás salen como
 * bloqueadas aunque exista un artefacto (compilación cruzada o Rosetta no cuentan).
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DESKTOP_MATRIX, unpackedDir, type DesktopArch, type DesktopOs } from "./desktop-config.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const hostOs: DesktopOs = platform() === "darwin" ? "mac" : platform() === "win32" ? "win" : "linux";
const hostArch: DesktopArch = arch() === "arm64" ? "arm64" : "x64";
const tsx = (script: string, extra: string[] = []) =>
  execFileSync(process.execPath, ["--import", "tsx", join(ROOT, "scripts", script), ...extra], { cwd: ROOT, stdio: "inherit" });

tsx("package-desktop.ts", ["--config-only"]);

let native: "probada" | "no ejecutada" | "falló" = "no ejecutada";
if (args.includes("--run")) {
  const agentIdx = args.indexOf("--agent");
  try {
    execFileSync("npx", ["vite", "build"], { cwd: ROOT, stdio: "inherit" });
    tsx("build-desktop.ts");
    tsx("package-desktop.ts");
    tsx("smoke-desktop-packaged.ts", agentIdx >= 0 ? ["--agent", args[agentIdx + 1]!] : []);
    native = "probada";
  } catch {
    native = "falló";
  }
}

const rows = (Object.keys(DESKTOP_MATRIX) as DesktopOs[]).flatMap((os) =>
  DESKTOP_MATRIX[os].archs.map((a) => {
    const isHost = os === hostOs && a === hostArch;
    return {
      sistema: os,
      arquitectura: a,
      destinos: DESKTOP_MATRIX[os].targets.join(", "),
      artefacto: existsSync(join(ROOT, "release", unpackedDir(os, a))) ? `release/${unpackedDir(os, a)}` : "—",
      nativa: isHost ? native : "bloqueada: sin máquina nativa",
    };
  }),
);
console.table(rows);
if (native === "falló") process.exit(1);
