import { sameRecordValue, type RevertKind, type RevertRecord, type UnitValues } from "./revert.ts";

/**
 * U5 · Resumen de lo que cambió un encargo, sacado del registro de su punto de control. Solo ids, nombres de capa y
 * NOMBRES de propiedades: nunca valores anteriores ni actuales (el editor no recibe valores del punto de control).
 * Lo ve únicamente el editor de la persona por su WebSocket.
 */

export const MAX_SUMMARY_ENTRIES = 200;
export const MAX_SUMMARY_FIELDS = 12;
const MAX_NAME = 80;

export interface TaskChangeEntry {
  kind: RevertKind;
  id: string;
  /** Nombre de la capa (o de la variable, eje o página); recortado a una línea. */
  name: string;
  change: "added" | "removed" | "changed";
  /** Nombres de propiedades cambiadas (claves del esquema), nunca sus valores. */
  fields: string[];
  moved?: true;
  /** Otra firma la cambió después del encargo (según los commits observados). */
  changedAfter?: true;
}

export interface TaskChangeSummary {
  entries: TaskChangeEntry[];
  /** Unidades con cambio real (puede ser mayor que `entries`). */
  total: number;
  truncated?: true;
  /** El encargo pasó del tope del registro: no hay desglose. */
  tooBig?: true;
}

const oneLine = (v: unknown, fallback: string) => {
  const text = typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]+/g, " ").trim() : "";
  return (text || fallback).slice(0, MAX_NAME);
};

/** Claves de primer nivel que difieren entre dos objetos de datos (sin mirar sus valores fuera de la igualdad). */
function changedKeys(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): string[] {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => k !== "id" && !sameRecordValue(a?.[k], b?.[k])).sort();
}

function entryOf<T>(kind: RevertKind, id: string, u: UnitValues<T>, name: string, fields: () => string[], writers: ReadonlyMap<string, string>, own: ReadonlySet<string>): TaskChangeEntry | null {
  const change = u.base === null ? (u.last === null ? null : "added") : u.last === null ? "removed" : "changed";
  if (change === null) return null;
  const list = change === "changed" ? fields() : [];
  if (change === "changed" && !list.length && !u.moved) return null;
  const writer = writers.get(`${kind}:${id}`);
  return {
    kind, id, name, change,
    fields: list.slice(0, MAX_SUMMARY_FIELDS),
    ...(u.moved && change === "changed" ? { moved: true as const } : {}),
    ...(writer !== undefined && !own.has(writer) ? { changedAfter: true as const } : {}),
  };
}

/** `writers`: última firma ajena por unidad (`kind:id`); `own`: firmas del propio encargo. */
export function summarizeRecord(rec: RevertRecord, writers: ReadonlyMap<string, string> = new Map(), own: ReadonlySet<string> = new Set()): TaskChangeSummary {
  if (rec.tooBig) return { entries: [], total: 0, tooBig: true };
  const all: TaskChangeEntry[] = [];
  const push = (e: TaskChangeEntry | null) => { if (e) all.push(e); };
  for (const [id, u] of rec.nodes) {
    push(entryOf("node", id, u, oneLine(u.last?.props.name ?? u.base?.props.name, id), () => {
      const keys = changedKeys(u.base?.props as Record<string, unknown> | undefined, u.last?.props as Record<string, unknown> | undefined);
      if (u.base && u.last && (u.base.parent !== u.last.parent || u.base.page !== u.last.page)) keys.push("contenedor");
      return keys;
    }, writers, own));
  }
  for (const [id, u] of rec.pages) push(entryOf("page", id, u, oneLine(u.last?.props.name ?? u.base?.props.name, id), () => changedKeys(u.base?.props as Record<string, unknown> | undefined, u.last?.props as Record<string, unknown> | undefined), writers, own));
  for (const [id, u] of rec.variables) push(entryOf("variable", id, u, oneLine(id, id), () => changedKeys(u.base as unknown as Record<string, unknown> | undefined, u.last as unknown as Record<string, unknown> | undefined), writers, own));
  for (const [id, u] of rec.themes) push(entryOf("theme", id, u, oneLine(u.last?.axis.name ?? u.base?.axis.name, id), () => changedKeys(u.base?.axis as unknown as Record<string, unknown> | undefined, u.last?.axis as unknown as Record<string, unknown> | undefined), writers, own));
  for (const [id, u] of rec.comments) push(entryOf("comment", id, u, "Comentario", () => (sameRecordValue(u.base, u.last) ? [] : ["contenido"]), writers, own));
  return {
    entries: all.slice(0, MAX_SUMMARY_ENTRIES),
    total: all.length,
    ...(all.length > MAX_SUMMARY_ENTRIES ? { truncated: true as const } : {}),
  };
}

const KINDS = new Set<RevertKind>(["node", "variable", "theme", "page", "comment"]);
const CHANGES = new Set<TaskChangeEntry["change"]>(["added", "removed", "changed"]);
const FIELD = /^[\w.$-]{1,64}$/;

/** Lee `agent:reviewed` en el editor: lista cerrada, topes y solo cadenas cortas; lo demás se descarta. */
export function parseTaskChangeSummary(raw: unknown): TaskChangeSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const msg = raw as Record<string, unknown>;
  if (!Array.isArray(msg.entries)) return null;
  const entries: TaskChangeEntry[] = [];
  for (const e of msg.entries.slice(0, MAX_SUMMARY_ENTRIES)) {
    if (!e || typeof e !== "object") continue;
    const x = e as Record<string, unknown>;
    if (!KINDS.has(x.kind as RevertKind) || !CHANGES.has(x.change as TaskChangeEntry["change"]) || typeof x.id !== "string" || !x.id || x.id.length > 128) continue;
    const fields = Array.isArray(x.fields) ? x.fields.filter((f): f is string => typeof f === "string" && FIELD.test(f)).slice(0, MAX_SUMMARY_FIELDS) : [];
    entries.push({
      kind: x.kind as RevertKind, id: x.id, name: oneLine(x.name, x.id), change: x.change as TaskChangeEntry["change"], fields,
      ...(x.moved === true ? { moved: true as const } : {}),
      ...(x.changedAfter === true ? { changedAfter: true as const } : {}),
    });
  }
  const total = Number.isSafeInteger(msg.total) && (msg.total as number) >= entries.length ? (msg.total as number) : entries.length;
  return { entries, total, ...(msg.truncated === true || total > entries.length ? { truncated: true as const } : {}), ...(msg.tooBig === true ? { tooBig: true as const } : {}) };
}
