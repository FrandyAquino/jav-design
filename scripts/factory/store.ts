/**
 * Registro de trabajos en disco: `.factory/jobs/<id>/events.jsonl` (append-only), artefactos y logs.
 * Un candado por trabajo serializa escrituras de procesos distintos (director, comprobaciones, cancelar).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reduce, type EventBody, type FactoryEvent, type JobSnapshot } from "./model.ts";

export const JOB_ID = /^\d{8}-\d{6}-[a-f0-9]{4}$/;
const LOCK_STALE_MS = 30_000;

export function jobsDir(root: string): string {
  return join(root, ".factory", "jobs");
}

export function jobDir(root: string, id: string): string {
  if (!JOB_ID.test(id)) throw new Error(`Id de trabajo no válido: ${id}`);
  return join(jobsDir(root), id);
}

export function newJobId(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `${stamp}-${randomBytes(2).toString("hex")}`;
}

export function listJobs(root: string): string[] {
  const dir = jobsDir(root);
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((d) => JOB_ID.test(d) && existsSync(join(dir, d, "events.jsonl"))).sort();
}

export function readEvents(root: string, id: string): FactoryEvent[] {
  const file = join(jobDir(root, id), "events.jsonl");
  if (!existsSync(file)) throw new Error(`No existe el trabajo ${id}.`);
  const out: FactoryEvent[] = [];
  for (const line of readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    // Una línea a medias (corte de luz a mitad de escritura) no invalida el resto del registro.
    try {
      out.push(JSON.parse(line) as FactoryEvent);
    } catch {}
  }
  return out;
}

export function loadJob(root: string, id: string): JobSnapshot {
  return reduce(id, readEvents(root, id));
}

/** Como loadJob, pero un registro roto de otro trabajo no tumba a quien solo está mirando la lista. */
export function tryLoadJob(root: string, id: string): JobSnapshot | null {
  try {
    return loadJob(root, id);
  } catch {
    return null;
  }
}

/** Candado sobre un directorio para operaciones de leer-y-crear (p. ej. deduplicar y abrir un trabajo). */
export function withDirLock<T>(dir: string, fn: () => T): T {
  mkdirSync(dir, { recursive: true });
  return withLock(dir, fn);
}

function withLock<T>(dir: string, fn: () => T): T {
  const lock = join(dir, ".lock");
  // Cada candado lleva su dueño: solo lo borra quien lo creó, y uno caducado se aparta con rename
  // (atómico: si dos procesos lo ven caducado, solo uno gana).
  const token = `${process.pid}-${randomBytes(6).toString("hex")}`;
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      writeFileSync(lock, token, { flag: "wx" });
      break;
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
          const aside = `${lock}.stale-${token}`;
          renameSync(lock, aside);
          rmSync(aside, { force: true });
          continue;
        }
      } catch {}
      if (Date.now() > deadline) throw new Error(`El trabajo está bloqueado por otro proceso (${lock}).`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return fn();
  } finally {
    try {
      if (readFileSync(lock, "utf8") === token) rmSync(lock, { force: true });
    } catch {}
  }
}

/**
 * Añade un evento. Con `key`, es idempotente: si ya hay un evento con esa clave, devuelve ese y no
 * escribe nada (reintentos y reanudaciones no duplican recibos ni entregas).
 */
export function append(root: string, id: string, actor: string, body: EventBody, key?: string): FactoryEvent {
  const dir = jobDir(root, id);
  mkdirSync(dir, { recursive: true });
  return withLock(dir, () => {
    const file = join(dir, "events.jsonl");
    const events = existsSync(file) ? readEvents(root, id) : [];
    if (key) {
      const prev = events.find((e) => e.key === key);
      if (prev) return prev;
    }
    if (!events.length && body.type !== "job.created") throw new Error(`No existe el trabajo ${id}.`);
    const event = { seq: (events.at(-1)?.seq ?? 0) + 1, id: randomUUID(), at: new Date().toISOString(), actor, ...(key ? { key } : {}), ...body } as FactoryEvent;
    // Si un corte dejó la última línea a medias, el evento nuevo empieza en su propia línea.
    const raw = existsSync(file) ? readFileSync(file, "utf8") : "";
    appendFileSync(file, `${raw && !raw.endsWith("\n") ? "\n" : ""}${JSON.stringify(event)}\n`);
    return event;
  });
}
