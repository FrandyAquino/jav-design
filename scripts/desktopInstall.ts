/**
 * Instalación local de la app de macOS (decisiones puras, probadas en tests/scripts/desktopInstall.test.ts).
 * El script `install-desktop.ts` ejecuta los pasos; aquí solo se decide qué se toca y en qué orden.
 */
import { closeSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { channelFromArgs, channelIdentity, withoutChannel, type DesktopChannel } from "../desktop/channel.ts";
import type { NativeProcessRow } from "./sprint15/nativeProcesses.ts";

export interface InstallOptions {
  channel: DesktopChannel;
  dest: string;
  help: boolean;
}

/** `--channel` es obligatorio (también para producción) y `--dest` debe ser absoluto (por defecto /Applications). */
export function installOptions(all: readonly string[]): InstallOptions {
  if (all.includes("--help")) return { channel: "production", dest: "/Applications", help: true };
  if (!all.includes("--channel")) throw new Error("Indica el canal: --channel nightly o --channel production.");
  const channel = channelFromArgs(all);
  const args = withoutChannel(all);
  let dest = "/Applications";
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dest") {
      const value = args[++i];
      if (!value || !isAbsolute(value) || value.includes("\0")) throw new Error("--dest exige una carpeta absoluta.");
      dest = value.replace(/\/+$/, "") || "/";
    } else throw new Error(`Opción desconocida: ${args[i]}`);
  }
  return { channel, dest, help: false };
}

/** Rutas de una instalación: destino final, copia temporal y respaldo de la versión anterior (mismo volumen). */
export function installPlan(channel: DesktopChannel, dest: string, stamp: string) {
  const { productName } = channelIdentity(channel);
  const app = `${productName}.app`;
  return {
    productName,
    target: join(dest, app),
    staging: join(dest, `.${app}.installing-${stamp}`),
    previous: join(dest, `.${app}.previous-${stamp}`),
  };
}

/** Procesos que ejecutan la app instalada de este canal. La del otro canal nunca bloquea la instalación. */
export function runningInstalled(rows: readonly NativeProcessRow[], target: string): NativeProcessRow[] {
  return rows.filter((row) => row.command.startsWith(`${target}/Contents/`));
}

/** Un recibo sirve si es del canal pedido, apunta al artefacto que se va a copiar y su firma se comprobó. */
export function receiptProblem(receipt: Record<string, unknown>, expected: { channel: DesktopChannel; artifact: string; buildId: string; artifactHash: string }): string | null {
  if ((receipt.channel ?? "production") !== expected.channel) return `El recibo es del canal ${String(receipt.channel ?? "production")}.`;
  if (receipt.artifact !== expected.artifact) return "El recibo no corresponde a este artefacto.";
  if (receipt.buildId !== expected.buildId) return "El recibo no coincide con la identidad del build.";
  if (receipt.artifactHash !== expected.artifactHash) return "El artefacto cambió después de empaquetarlo.";
  if (receipt.signingVerified !== true || receipt.cross === true || receipt.os !== "mac") return "El recibo no acredita una firma nativa de macOS.";
  return null;
}

// ── Instalación transaccional ────────────────────────────────────────


export type InstallStep = "locked" | "staged" | "verified" | "moved-previous" | "placed" | "done";

export interface InstallDeps {
  /** Copia el artefacto a una ruta que no existe (`ditto`). */
  copy(from: string, to: string): void;
  /** Lanza si la firma no es válida (`codesign --verify`). */
  verify(app: string): void;
  hash(app: string): string;
  /** ¿Hay procesos ejecutando esta app instalada? */
  running(target: string): boolean;
  /** Pruebas: se llama tras cada paso; puede terminar el proceso para simular una interrupción. */
  step?(name: InstallStep): void;
  now?(): number;
  pid?: number;
  alive?(pid: number): boolean;
}

const isAlive = (pid: number) => {
  try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
};

const lstatOrNull = (path: string) => {
  try { return lstatSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
};

/** Huella de una carpeta concreta. El inodo solo no basta: ext4 lo reutiliza en cuanto se borra la carpeta. */
export interface DirIdentity { dev: bigint; ino: bigint; birthtimeNs: bigint }

export const sameDir = (a: DirIdentity | null, b: DirIdentity | null) =>
  !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;

function identityOf(path: string): DirIdentity | null {
  try { const { dev, ino, birthtimeNs } = lstatSync(path, { bigint: true }); return { dev, ino, birthtimeNs }; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

/** Una carpeta normal (`.app`), nunca un enlace: no se sigue ni se borra a través de él. */
function assertAppDir(path: string, what: string) {
  const s = lstatOrNull(path);
  if (s && (s.isSymbolicLink() || !s.isDirectory())) throw new Error(`${what} (${path}) no es una carpeta normal. No se toca.`);
  return s;
}

/** Carpeta de destino real (sin enlaces) y nombres del canal dentro de ella. */
function canonicalPlan(channel: DesktopChannel, dest: string, stamp: string) {
  const real = realpathSync(dest);
  if (!lstatSync(real).isDirectory()) throw new Error(`${dest} no es una carpeta.`);
  const plan = installPlan(channel, real, stamp);
  return { ...plan, dest: real, lock: join(real, `.${plan.productName}.app.install-lock`) };
}

const stampPid = (name: string) => Number(/-(\d+)$/.exec(name)?.[1] ?? NaN);

/**
 * Candado por destino canónico: un directorio creado de forma atómica con el PID dueño. Un candado de un proceso que
 * ya no existe se recupera; uno vivo hace fallar la instalación sin tocar nada.
 */
function acquireLock(lock: string, pid: number, alive: (pid: number) => boolean) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      const fd = openSync(join(lock, "owner"), "wx", 0o600);
      try { writeSync(fd, String(pid)); } finally { closeSync(fd); }
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const s = lstatSync(lock);
      if (s.isSymbolicLink() || !s.isDirectory()) throw new Error(`El candado ${lock} no es válido. No se toca.`, { cause: error });
      let owner = NaN;
      try { owner = Number(readFileSync(join(lock, "owner"), "utf8")); } catch { /* sin dueño legible */ }
      if (Number.isInteger(owner) && owner > 0 && alive(owner)) throw new Error(`Otra instalación (PID ${owner}) está en curso para ${basename(lock)}.`, { cause: error });
      // Sin dueño legible: solo se recupera si el candado tiene más de un minuto (pudo crearse justo ahora).
      if (!Number.isInteger(owner) && Date.now() - s.mtimeMs < 60_000) throw new Error(`Otra instalación está empezando para ${basename(lock)}.`, { cause: error });
      rmSync(lock, { recursive: true, force: true });
    }
  }
  throw new Error("No se pudo obtener el candado de instalación.");
}

function releaseLock(lock: string, pid: number) {
  try { if (readFileSync(join(lock, "owner"), "utf8") === String(pid)) rmSync(lock, { recursive: true, force: true }); } catch { /* ya no es nuestro */ }
}

/**
 * Recuperación de un intento interrumpido (con el candado tomado): si falta la app y hay una versión anterior
 * apartada, vuelve a su sitio; las copias temporales y anteriores de procesos muertos se retiran.
 */
export function recoverInstall(channel: DesktopChannel, dest: string, alive: (pid: number) => boolean = isAlive): string[] {
  const plan = canonicalPlan(channel, dest, "x");
  const app = `${plan.productName}.app`;
  const actions: string[] = [];
  const leftovers = readdirSync(plan.dest).filter((n) => n.startsWith(`.${app}.installing-`) || n.startsWith(`.${app}.previous-`));
  const dead = leftovers.filter((n) => !alive(stampPid(n)));
  if (!lstatOrNull(plan.target)) {
    const previous = dead.filter((n) => n.includes(".previous-")).sort().at(-1);
    if (previous) {
      assertAppDir(join(plan.dest, previous), "La versión anterior");
      renameSync(join(plan.dest, previous), plan.target);
      actions.push(`restaurada ${previous}`);
    }
  } else assertAppDir(plan.target, "La app instalada");
  for (const name of dead) {
    const path = join(plan.dest, name);
    if (!lstatOrNull(path)) continue;
    assertAppDir(path, "Un resto de instalación");
    rmSync(path, { recursive: true, force: true });
    actions.push(`retirado ${name}`);
  }
  return actions;
}

/** Instala `artifact` en `dest` para `channel`. Devuelve si reemplazó una versión anterior y lo recuperado. */
export function runInstall(channel: DesktopChannel, artifact: string, dest: string, expectedHash: string, deps: InstallDeps) {
  const pid = deps.pid ?? process.pid;
  const alive = deps.alive ?? isAlive;
  const plan = canonicalPlan(channel, dest, `${(deps.now ?? Date.now)()}-${pid}`);
  const step = deps.step ?? (() => {});
  acquireLock(plan.lock, pid, alive);
  try {
    step("locked");
    const recovered = recoverInstall(channel, plan.dest, alive);
    assertAppDir(plan.target, "La app instalada");
    if (lstatOrNull(plan.staging) || lstatOrNull(plan.previous)) throw new Error("La ruta temporal ya existe. No se toca.");
    if (deps.running(plan.target)) throw new Error(`${plan.productName} está abierta. Ciérrala normalmente y vuelve a instalar.`);
    deps.copy(artifact, plan.staging);
    const staged = assertAppDir(plan.staging, "La copia") && identityOf(plan.staging);
    if (!staged) throw new Error("La copia no se creó.");
    step("staged");
    if (deps.hash(plan.staging) !== expectedHash) throw new Error("La copia no coincide con el artefacto.");
    deps.verify(plan.staging);
    step("verified");
    if (deps.running(plan.target)) throw new Error(`${plan.productName} se abrió durante la copia. No se cambió nada.`);
    let moved = false;
    let placed = false;
    try {
      if (lstatOrNull(plan.target)) { renameSync(plan.target, plan.previous); moved = true; step("moved-previous"); }
      renameSync(plan.staging, plan.target);
      placed = true;
      step("placed");
      if (deps.hash(plan.target) !== expectedHash) throw new Error("La app instalada no coincide con el artefacto.");
      deps.verify(plan.target);
    } catch (error) {
      // Solo se retira la app si sigue siendo la copia de este intento (`sameDir`), y la anterior vuelve a su sitio.
      if (placed && sameDir(identityOf(plan.target), staged)) rmSync(plan.target, { recursive: true, force: true });
      if (moved && lstatOrNull(plan.previous) && !lstatOrNull(plan.target)) renameSync(plan.previous, plan.target);
      throw error;
    }
    if (moved) rmSync(plan.previous, { recursive: true, force: true });
    step("done");
    return { target: plan.target, replacedPrevious: moved, recovered };
  } finally {
    const s = lstatOrNull(plan.staging);
    if (s && s.isDirectory() && !s.isSymbolicLink()) rmSync(plan.staging, { recursive: true, force: true });
    releaseLock(plan.lock, pid);
  }
}
