/**
 * Instalación local de la app de macOS (decisiones puras, probadas en tests/scripts/desktopInstall.test.ts).
 * El script `install-desktop.ts` ejecuta los pasos; aquí solo se decide qué se toca y en qué orden.
 */
import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, linkSync, lstatSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { isAbsolute, join } from "node:path";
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
//
// Tres reglas: (1) el candado es un archivo publicado de forma atómica (escrito completo con otro nombre y enlazado
// en exclusiva) que solo se recupera si es de este usuario y su proceso ya no existe; (2) antes de mover nada se
// escribe un registro de la transacción con la huella (dev/ino/birthtimeNs) de cada carpeta, y la recuperación solo
// restaura o borra lo que coincide con él; (3) nada se borra en su sitio: primero se renombra a un nombre privado de
// este intento, se comprueba allí su huella y solo entonces se borra; si no es nuestro, vuelve a su sitio o se deja.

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

const enc = (id: DirIdentity | null) => (id ? { dev: String(id.dev), ino: String(id.ino), birthtimeNs: String(id.birthtimeNs) } : null);
const dec = (v: unknown): DirIdentity | null => {
  const o = v as { dev?: unknown; ino?: unknown; birthtimeNs?: unknown } | null;
  if (!o || typeof o.dev !== "string" || typeof o.ino !== "string" || typeof o.birthtimeNs !== "string") return null;
  try { return { dev: BigInt(o.dev), ino: BigInt(o.ino), birthtimeNs: BigInt(o.birthtimeNs) }; } catch { return null; }
};

/** Carpeta de destino real (sin enlaces) y nombres del canal dentro de ella. */
function canonicalPlan(channel: DesktopChannel, dest: string, attempt: string) {
  const real = realpathSync(dest);
  if (!lstatSync(real).isDirectory()) throw new Error(`${dest} no es una carpeta.`);
  const plan = installPlan(channel, real, attempt);
  const app = `${plan.productName}.app`;
  return {
    ...plan, dest: real, attempt, channel,
    lock: join(real, `.${app}.install-lock`),
    record: join(real, `.${app}.install-txn.json`),
    trash: (n: number) => join(real, `.${app}.trash-${attempt}-${n}`),
  };
}
type Plan = ReturnType<typeof canonicalPlan>;

function writeAtomic(path: string, content: string, attempt: string, exclusive: boolean) {
  const tmp = `${path}.${attempt}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeSync(fd, content); } finally { closeSync(fd); }
  try {
    // Exclusivo: `link` falla si el nombre ya existe; así nunca hay un candado visible a medio escribir.
    if (exclusive) linkSync(tmp, path); else renameSync(tmp, path);
  } finally { rmSync(tmp, { force: true }); }
}

interface LockOwner { attempt: string; pid: number; uid: number }

function readLock(lock: string): LockOwner | null {
  try {
    const s = lstatSync(lock);
    if (!s.isFile() || s.size > 1024) return null;
    const v = JSON.parse(readFileSync(lock, "utf8")) as Partial<LockOwner>;
    if (typeof v.attempt !== "string" || !Number.isInteger(v.pid) || v.pid! <= 0 || !Number.isInteger(v.uid)) return null;
    return v as LockOwner;
  } catch { return null; }
}

/** Candado por destino canónico. Vacío, ilegible, de otro usuario o de un proceso vivo: ocupado, sin tocarlo. */
function acquireLock(plan: Plan, pid: number, alive: (pid: number) => boolean) {
  const me: LockOwner = { attempt: plan.attempt, pid, uid: process.getuid?.() ?? -1 };
  const busy = (why: string) => new Error(`${why} Si no hay ninguna instalación en curso, revisa y borra a mano ${plan.lock}.`);
  for (let tries = 0; tries < 2; tries++) {
    try { writeAtomic(plan.lock, JSON.stringify(me), plan.attempt, true); return; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const owner = readLock(plan.lock);
    if (!owner) throw busy("El candado de instalación existe pero no tiene un dueño legible.");
    if (owner.uid !== me.uid) throw busy(`El candado de instalación es de otro usuario (uid ${owner.uid}).`);
    if (alive(owner.pid)) throw busy(`Otra instalación (PID ${owner.pid}) está en curso.`);
    // Dueño muerto: se retira solo si sigue siendo ese mismo candado (renombrado a un nombre privado y releído).
    const stale = plan.trash(900 + tries);
    renameSync(plan.lock, stale);
    const moved = readLock(stale);
    if (moved?.attempt !== owner.attempt) { renameSync(stale, plan.lock); throw busy("El candado cambió mientras se comprobaba."); }
    rmSync(stale, { force: true });
  }
  throw busy("No se pudo obtener el candado de instalación.");
}

function releaseLock(plan: Plan) {
  if (readLock(plan.lock)?.attempt === plan.attempt) rmSync(plan.lock, { force: true });
}

interface TxnRecord {
  attempt: string; phase: "staging" | "ready"; target: string; previous: string; staging: string;
  ids: { target: DirIdentity | null; staging: DirIdentity | null };
}

/** Id de intento: `<ms>-<pid>-<8 hex>`. Las rutas se derivan de él; el registro nunca guarda rutas. */
export const ATTEMPT_RE = /^\d{13}-\d{1,10}-[0-9a-f]{8}$/;
const RECORD_MAX_BYTES = 2048;
const DIGITS = /^\d{1,30}$/;

function writeRecord(plan: Plan, r: TxnRecord) {
  writeAtomic(plan.record, JSON.stringify({ v: 1, attempt: r.attempt, phase: r.phase, ids: { target: enc(r.ids.target), staging: enc(r.ids.staging) } }), plan.attempt, false);
}

function strictIdentity(v: unknown): DirIdentity | null | "invalid" {
  if (v === null) return null;
  if (!v || typeof v !== "object" || Array.isArray(v)) return "invalid";
  const o = v as Record<string, unknown>;
  if (Object.keys(o).sort().join() !== "birthtimeNs,dev,ino" || ![o.dev, o.ino, o.birthtimeNs].every((x) => typeof x === "string" && DIGITS.test(x))) return "invalid";
  return dec(o) ?? "invalid";
}

/**
 * Lee el registro sin seguir enlaces: archivo normal de este usuario, sin escritura para otros, ≤ 2 KiB y con campos
 * exactos. Las rutas de destino, copia y versión anterior se derivan del canal, el destino canónico y el id.
 * Devuelve `null` si no hay registro y `{ problem }` si existe pero no es fiable (no se toca nada).
 */
function readRecord(plan: Plan): TxnRecord | { problem: string } | null {
  let fd: number;
  try { fd = openSync(plan.record, constants.O_RDONLY | constants.O_NOFOLLOW); }
  catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return null;
    return { problem: code === "ELOOP" ? "es un enlace simbólico" : `no se puede leer (${code})` };
  }
  try {
    const s = fstatSync(fd);
    if (!s.isFile()) return { problem: "no es un archivo normal" };
    if (process.getuid && s.uid !== process.getuid()) return { problem: `es de otro usuario (uid ${s.uid})` };
    if ((s.mode & 0o022) !== 0) return { problem: `otros pueden escribirlo (permisos ${(s.mode & 0o777).toString(8)})` };
    if (s.size > RECORD_MAX_BYTES) return { problem: `es demasiado grande (${s.size} bytes)` };
    const buffer = Buffer.alloc(s.size);
    readSync(fd, buffer, 0, s.size, 0);
    let v: unknown;
    try { v = JSON.parse(buffer.toString("utf8")); } catch { return { problem: "no es JSON válido" }; }
    const o = v as Record<string, unknown>;
    if (!o || typeof o !== "object" || Array.isArray(o) || Object.keys(o).sort().join() !== "attempt,ids,phase,v" || o.v !== 1) return { problem: "sus campos no son los esperados" };
    if (typeof o.attempt !== "string" || !ATTEMPT_RE.test(o.attempt)) return { problem: "el id de intento no es válido" };
    if (o.phase !== "staging" && o.phase !== "ready") return { problem: "la fase no es válida" };
    const ids = o.ids as Record<string, unknown> | null;
    if (!ids || typeof ids !== "object" || Array.isArray(ids) || Object.keys(ids).sort().join() !== "staging,target") return { problem: "las huellas no son válidas" };
    const target = strictIdentity(ids.target);
    const staging = strictIdentity(ids.staging);
    if (target === "invalid" || staging === "invalid" || (o.phase === "ready" && !staging)) return { problem: "las huellas no son válidas" };
    const derived = installPlan(plan.channel, plan.dest, o.attempt);
    return { attempt: o.attempt, phase: o.phase, target: plan.target, previous: derived.previous, staging: derived.staging, ids: { target, staging } };
  } finally { closeSync(fd); }
}

/**
 * Borra `path` solo si es `expected`: primero lo aparta con un nombre privado de este intento, comprueba allí la
 * huella y borra. Si no coincide, lo devuelve a su sitio (si sigue libre) o lo deja apartado, y lo dice.
 */
function deleteOwned(plan: Plan, path: string, expected: DirIdentity | null, notes: string[], n: number): boolean {
  if (!expected || !lstatOrNull(path)) return false;
  assertAppDir(path, "La carpeta a retirar");
  const aside = plan.trash(n);
  renameSync(path, aside);
  if (sameDir(identityOf(aside), expected)) { rmSync(aside, { recursive: true, force: true }); return true; }
  if (!lstatOrNull(path)) { renameSync(aside, path); notes.push(`${path} no es de esta instalación; se dejó en su sitio`); }
  else notes.push(`${path} no es de esta instalación; quedó apartada en ${aside}`);
  return false;
}

/**
 * Recupera un intento interrumpido según su registro (con el candado tomado). Solo restaura o borra carpetas cuya
 * huella coincide; lo ambiguo se deja y se nombra. Devuelve lo hecho y lo que requiere revisión manual.
 */
export function recoverInstall(channel: DesktopChannel, dest: string, attempt = `recover-${process.pid}-${Date.now()}`) {
  const plan = canonicalPlan(channel, dest, attempt);
  const done: string[] = [];
  const ambiguous: string[] = [];
  const r = readRecord(plan);
  if (r === null) return { done, ambiguous };
  if ("problem" in r) {
    throw new Error(`El registro de instalación ${plan.record} ${r.problem}; no se tocó nada. Comprueba que es tuyo y qué ` +
      `carpetas «.${plan.productName}.app.*» hay junto a él; restaura o borra a mano lo que corresponda y después borra el registro.`);
  }
  const target = identityOf(plan.target);
  const previous = identityOf(r.previous);
  const staging = identityOf(r.staging);
  if (r.phase === "staging") {
    // Aún no se movió nada: la copia registrada se retira; una sin huella (muerte durante la copia) se deja y se nombra.
    if (staging && r.ids.staging) { if (deleteOwned(plan, r.staging, r.ids.staging, ambiguous, 11)) done.push(`retirada la copia ${r.staging}`); }
    else if (staging) ambiguous.push(`${r.staging} (copia sin huella de un intento interrumpido)`);
  } else if (target && sameDir(target, r.ids.staging)) {
    // La nueva ya está puesta: la anterior, si es la registrada, sobra.
    if (previous) { if (deleteOwned(plan, r.previous, r.ids.target, ambiguous, 12)) done.push(`retirada la versión anterior ${r.previous}`); }
  } else if (!target && previous && sameDir(previous, r.ids.target)) {
    renameSync(r.previous, plan.target);
    done.push(`restaurada la versión anterior desde ${r.previous}`);
    if (staging && deleteOwned(plan, r.staging, r.ids.staging, ambiguous, 13)) done.push(`retirada la copia ${r.staging}`);
  } else if (target && sameDir(target, r.ids.target)) {
    // No llegó a moverse la anterior: solo sobra la copia registrada.
    if (staging && deleteOwned(plan, r.staging, r.ids.staging, ambiguous, 14)) done.push(`retirada la copia ${r.staging}`);
  } else if (!target && !previous && !r.ids.target && staging && sameDir(staging, r.ids.staging)) {
    // Primera instalación interrumpida antes de colocar la copia verificada: se retira la copia.
    if (deleteOwned(plan, r.staging, r.ids.staging, ambiguous, 15)) done.push(`retirada la copia ${r.staging}`);
  } else {
    for (const [path, id] of [[plan.target, target], [r.previous, previous], [r.staging, staging]] as const) if (id) ambiguous.push(path);
    if (!ambiguous.length) ambiguous.push(`${plan.target} (falta y no hay ninguna versión registrada que restaurar)`);
    throw new Error(`Estado de instalación ambiguo; no se tocó nada. Revisa: ${ambiguous.join(", ")} y el registro ${plan.record}.`);
  }
  rmSync(plan.record, { force: true });
  return { done, ambiguous };
}

/** Instala `artifact` en `dest` para `channel`. Devuelve si reemplazó una versión anterior y lo recuperado. */
export function runInstall(channel: DesktopChannel, artifact: string, dest: string, expectedHash: string, deps: InstallDeps) {
  const pid = deps.pid ?? process.pid;
  const plan = canonicalPlan(channel, dest, `${Date.now()}-${pid}-${randomUUID().replace(/-/g, "").slice(0, 8)}`);
  const step = deps.step ?? (() => {});
  acquireLock(plan, pid, deps.alive ?? isAlive);
  const notes: string[] = [];
  let recordWritten = false;
  try {
    step("locked");
    const recovered = recoverInstall(channel, plan.dest, plan.attempt);
    assertAppDir(plan.target, "La app instalada");
    if (lstatOrNull(plan.staging) || lstatOrNull(plan.previous)) throw new Error("La ruta temporal ya existe. No se toca.");
    if (deps.running(plan.target)) throw new Error(`${plan.productName} está abierta. Ciérrala normalmente y vuelve a instalar.`);
    const record: TxnRecord = { attempt: plan.attempt, phase: "staging", target: plan.target, previous: plan.previous, staging: plan.staging, ids: { target: identityOf(plan.target), staging: null } };
    writeRecord(plan, record);
    recordWritten = true;
    deps.copy(artifact, plan.staging);
    if (!assertAppDir(plan.staging, "La copia")) throw new Error("La copia no se creó.");
    // Huella de la copia (aún sin verificar) en el registro: así un intento interrumpido puede retirarla con certeza.
    record.ids.staging = identityOf(plan.staging);
    writeRecord(plan, record);
    step("staged");
    if (deps.hash(plan.staging) !== expectedHash) throw new Error("La copia no coincide con el artefacto.");
    deps.verify(plan.staging);
    record.phase = "ready";
    writeRecord(plan, record);
    step("verified");
    if (deps.running(plan.target)) throw new Error(`${plan.productName} se abrió durante la copia. No se cambió nada.`);
    let moved = false;
    try {
      if (lstatOrNull(plan.target)) { renameSync(plan.target, plan.previous); moved = true; step("moved-previous"); }
      renameSync(plan.staging, plan.target);
      step("placed");
      if (deps.hash(plan.target) !== expectedHash) throw new Error("La app instalada no coincide con el artefacto.");
      deps.verify(plan.target);
    } catch (error) {
      // Se retira la app colocada solo si es la copia registrada; la anterior vuelve si es la registrada y hay sitio.
      deleteOwned(plan, plan.target, record.ids.staging, notes, 1);
      if (moved && !lstatOrNull(plan.target) && sameDir(identityOf(plan.previous), record.ids.target)) renameSync(plan.previous, plan.target);
      if (notes.length && error instanceof Error) error.message += ` (${notes.join("; ")})`;
      throw error;
    }
    if (moved) deleteOwned(plan, plan.previous, record.ids.target, notes, 2);
    rmSync(plan.record, { force: true });
    recordWritten = false;
    step("done");
    return { target: plan.target, replacedPrevious: moved, recovered: recovered.done, review: [...recovered.ambiguous, ...notes] };
  } finally {
    // La copia temporal, si sigue ahí, solo se retira si es la registrada de este intento.
    if (recordWritten) {
      const r = readRecord(plan);
      if (r && !("problem" in r) && r.attempt === plan.attempt) {
        if (r.ids.staging) deleteOwned(plan, plan.staging, r.ids.staging, notes, 3);
        if (!lstatOrNull(plan.staging) && (lstatOrNull(plan.target) || !r.ids.target)) rmSync(plan.record, { force: true });
      }
    }
    releaseLock(plan);
  }
}

/**
 * Una producción instalada sin canal en su identidad es anterior a Nightly: no conoce el puerto 4583 ni el puerto
 * publicado por Nightly (limitación documentada en sprint-07-distribution.md hasta actualizarla).
 */
export function productionNotice(channel: DesktopChannel, dest: string): string | null {
  if (channel !== "nightly") return null;
  const file = join(dest, `${channelIdentity("production").productName}.app`, "Contents", "Resources", "build-identity.json");
  if (!lstatOrNull(file)) return null;
  try {
    if ((JSON.parse(readFileSync(file, "utf8")) as { channel?: unknown }).channel !== undefined) return null;
  } catch { /* identidad ilegible: también es anterior */ }
  return "Aviso: la versión de producción instalada es anterior a los canales y no bloquea el puerto de Nightly al importar o capturar una web. Actualízala para cerrar ese hueco.";
}

