/**
 * Sprint 7 · historial persistente y versiones con nombre: contratos compartidos por servidor y editor (puro).
 *
 * - El historial (deshacer/rehacer) sobrevive a reinicios: cada paso es una instantánea completa guardada aparte,
 *   con tope de pasos (`HISTORY_STEP_LIMIT`) y de bytes comprimidos (`HISTORY_MAX_BYTES`).
 * - Una versión con nombre es una instantánea completa del documento. Las manuales nunca se descartan solas: al
 *   llegar al tope se rechaza crear otra. Las automáticas («Antes de restaurar…») se crean al restaurar y se
 *   conservan las `AUTO_VERSION_LIMIT` más recientes.
 */

/** Pasos de deshacer (y de rehacer) que se conservan por documento. */
export const HISTORY_STEP_LIMIT = 100;
/** Bytes comprimidos de las instantáneas de deshacer/rehacer por documento (sin contar la actual ni las versiones). */
export const HISTORY_MAX_BYTES = 64 * 1024 * 1024;
/** Versiones manuales por documento: al llegar, crear otra se rechaza (nunca se borra ninguna sola). */
export const MANUAL_VERSION_LIMIT = 50;
/** Versiones automáticas por documento: al crear una nueva se quitan las más antiguas que sobren. */
export const AUTO_VERSION_LIMIT = 10;
/** Bytes comprimidos de todas las versiones de un documento. */
export const VERSIONS_MAX_BYTES = 256 * 1024 * 1024;
export const VERSION_NAME_MAX = 80;
/** Avisos de recuperación guardados por documento (los más recientes). */
export const MAX_HISTORY_WARNINGS = 20;

export const VERSION_ID_RE = /^v-[a-z0-9]{12}$/;
export const WARNING_ID_RE = /^w-[a-z0-9]{12}$/;
/** Huella de una instantánea: sha256 en hexadecimal del texto del documento. */
export const SNAPSHOT_HASH_RE = /^[0-9a-f]{64}$/;

export type VersionKind = "manual" | "auto";

export interface VersionInfo {
  id: string;
  name: string;
  kind: VersionKind;
  createdAt: string;
  /** Quién la creó (`Tú`, `Jav Design`…). */
  agent: string;
  /** Bytes comprimidos en disco. */
  bytes: number;
}

/**
 * - `recovered`: el archivo del documento estaba dañado; se abrió la última versión buena del historial y se
 *   guardó una copia del archivo dañado junto al historial.
 * - `external`: el archivo cambió fuera de Jav; el cambio se conserva y se puede deshacer.
 * - `history-reset`: el índice del historial estaba dañado; se empezó uno nuevo (se apartó el anterior).
 * - `step-lost`: un paso guardado no se pudo leer y se saltó.
 */
export type HistoryWarningKind = "recovered" | "external" | "history-reset" | "step-lost";

export interface HistoryWarning {
  id: string;
  kind: HistoryWarningKind;
  at: string;
}

export const HISTORY_WARNING_TEXT: Record<HistoryWarningKind, string> = {
  recovered:
    "El archivo del documento estaba dañado. Se abrió la última versión buena guardada en el historial y se apartó una copia del archivo dañado junto al historial.",
  external: "El archivo cambió fuera de Jav. Se conserva el cambio; puedes deshacerlo para volver a lo anterior.",
  "history-reset": "El historial guardado de este documento estaba dañado. Se empezó uno nuevo y se apartó el anterior.",
  "step-lost": "Un paso del historial guardado no se pudo leer y se saltó.",
};

export interface HistoryStep {
  summary: string;
  agent: string;
  at: string;
}

export interface HistoryView {
  docId: string;
  /** Marca opaca del estado actual: restaurar la exige igual (una edición intermedia la cambia). */
  revision: string;
  /** Pasos de deshacer, el más reciente primero. */
  undo: HistoryStep[];
  /** Pasos de rehacer, el próximo primero. */
  redo: HistoryStep[];
  /** La más reciente primero. */
  versions: VersionInfo[];
  warnings: HistoryWarning[];
  limits: { steps: number; manual: number; auto: number; versionBytes: number };
}

/** Mensajes para la persona (el WS los reenvía tal cual). */
export const VERSION_ERRORS = {
  missing: "Esa versión ya no existe.",
  docMissing: "Ese documento ya no existe.",
  stale: "El documento cambió desde que abriste el historial. Revisa la lista y vuelve a intentarlo.",
  busy: "Hay trabajo en curso en este documento (un agente, una imagen o una importación). Espera a que termine o detenlo antes de restaurar.",
  manualFull: `Ya hay ${MANUAL_VERSION_LIMIT} versiones con nombre. Borra alguna para guardar otra.`,
  bytesFull: "No queda espacio para más versiones de este documento. Borra alguna para guardar otra.",
  backupFailed: "No se pudo guardar una copia del estado actual antes de restaurar; no se cambió nada.",
  unreadable: "Esa versión está dañada y no se puede restaurar.",
  create: "No se pudo guardar la versión.",
  rename: "No se pudo renombrar la versión.",
  remove: "No se pudo borrar la versión.",
  restore: "No se pudo restaurar la versión.",
  list: "No se pudo leer el historial.",
} as const;

/** Error con texto apto para la persona. */
export class HistoryError extends Error {}

const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/** Problema del nombre de una versión, o `null`. */
export function versionNameProblem(raw: unknown): string | null {
  if (typeof raw !== "string") return "Escribe un nombre para la versión.";
  const name = raw.trim();
  if (!name) return "Escribe un nombre para la versión.";
  if (CONTROL.test(name)) return "El nombre no puede tener saltos de línea ni caracteres de control.";
  if (name.length > VERSION_NAME_MAX) return `El nombre es demasiado largo (máx. ${VERSION_NAME_MAX} caracteres).`;
  return null;
}

/** Nombre de la versión automática que guarda el estado actual antes de restaurar otra. */
export function autoVersionName(restored: string): string {
  const base = `Antes de restaurar «${restored}»`;
  return base.length > VERSION_NAME_MAX ? `${base.slice(0, VERSION_NAME_MAX - 2)}…»` : base;
}

export interface VersionLimits {
  manual: number;
  auto: number;
  bytes: number;
}

export const DEFAULT_VERSION_LIMITS: VersionLimits = { manual: MANUAL_VERSION_LIMIT, auto: AUTO_VERSION_LIMIT, bytes: VERSIONS_MAX_BYTES };

export type VersionAddPlan = { ok: true; evict: string[] } | { ok: false; error: string };

/**
 * ¿Cabe una versión nueva? Las manuales nunca desalojan nada (si no cabe, error). Las automáticas desalojan las
 * automáticas más antiguas que sobren (por número y, si hace falta, por bytes), salvo `protect` (la versión que se
 * está restaurando): nunca desaparece durante su propia restauración.
 */
export function planVersionAdd(
  versions: readonly Pick<VersionInfo, "id" | "kind" | "bytes" | "createdAt">[],
  add: { kind: VersionKind; bytes: number },
  limits: VersionLimits = DEFAULT_VERSION_LIMITS,
  protect?: string,
): VersionAddPlan {
  const total = versions.reduce((n, v) => n + v.bytes, 0);
  if (add.kind === "manual") {
    if (versions.filter((v) => v.kind === "manual").length >= limits.manual) return { ok: false, error: VERSION_ERRORS.manualFull };
    if (total + add.bytes > limits.bytes) return { ok: false, error: VERSION_ERRORS.bytesFull };
    return { ok: true, evict: [] };
  }
  const autos = versions
    .filter((v) => v.kind === "auto" && v.id !== protect)
    .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const keptProtected = versions.some((v) => v.kind === "auto" && v.id === protect) ? 1 : 0;
  const evict: string[] = [];
  let count = autos.length + keptProtected;
  let bytes = total;
  for (const v of autos) {
    if (count + 1 <= limits.auto && bytes + add.bytes <= limits.bytes) break;
    evict.push(v.id);
    count--;
    bytes -= v.bytes;
  }
  if (count + 1 > limits.auto || bytes + add.bytes > limits.bytes) return { ok: false, error: VERSION_ERRORS.bytesFull };
  return { ok: true, evict };
}

/**
 * Recorte del historial por bytes: quita los pasos de deshacer más antiguos y, si no basta, los de rehacer más
 * lejanos, hasta que la suma de instantáneas **distintas** quepa. Devuelve cuántos quitar de cada pila (desde el
 * fondo). Las pilas van del más antiguo (índice 0) al más reciente/próximo (último).
 */
export function planHistoryTrim(
  undo: readonly { hash: string; bytes: number }[],
  redo: readonly { hash: string; bytes: number }[],
  maxBytes: number,
): { dropUndo: number; dropRedo: number } {
  const size = (from: number, to: number) => {
    const seen = new Map<string, number>();
    for (const e of undo.slice(from)) seen.set(e.hash, e.bytes);
    for (const e of redo.slice(to)) seen.set(e.hash, e.bytes);
    let n = 0;
    for (const b of seen.values()) n += b;
    return n;
  };
  let dropUndo = 0;
  let dropRedo = 0;
  while (size(dropUndo, dropRedo) > maxBytes) {
    if (dropUndo < undo.length) dropUndo++;
    else if (dropRedo < redo.length) dropRedo++;
    else break;
  }
  return { dropUndo, dropRedo };
}

const str = (v: unknown, max: number): string | null => (typeof v === "string" && v.length <= max ? v : null);
const count = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);
const WARNING_KINDS: readonly HistoryWarningKind[] = ["recovered", "external", "history-reset", "step-lost"];

function stepOf(raw: unknown): HistoryStep | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const summary = str(r.summary, 500);
  const agent = str(r.agent, 200);
  const at = str(r.at, 40);
  return summary !== null && agent !== null && at !== null ? { summary, agent, at } : null;
}

function versionOf(raw: unknown): VersionInfo | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 20);
  const name = str(r.name, VERSION_NAME_MAX);
  const createdAt = str(r.createdAt, 40);
  const agent = str(r.agent, 200);
  const bytes = count(r.bytes);
  if (!id || !VERSION_ID_RE.test(id) || name === null || createdAt === null || agent === null || bytes === null) return null;
  if (r.kind !== "manual" && r.kind !== "auto") return null;
  return { id, name, kind: r.kind, createdAt, agent, bytes };
}

function warningOf(raw: unknown): HistoryWarning | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const id = str(r.id, 20);
  const at = str(r.at, 40);
  const kind = WARNING_KINDS.find((k) => k === r.kind);
  return id && WARNING_ID_RE.test(id) && at !== null && kind ? { id, kind, at } : null;
}

function listOf<T>(raw: unknown, parse: (v: unknown) => T | null, max: number): T[] | null {
  if (!Array.isArray(raw) || raw.length > max) return null;
  const out: T[] = [];
  for (const item of raw) {
    const v = parse(item);
    if (!v) return null;
    out.push(v);
  }
  return out;
}

/** `HistoryView` recibido por la red, con forma comprobada; `null` si no la tiene. */
export function parseHistoryView(raw: unknown): HistoryView | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const docId = str(r.docId, 128);
  const revision = str(r.revision, 64);
  const undo = listOf(r.undo, stepOf, HISTORY_STEP_LIMIT);
  const redo = listOf(r.redo, stepOf, HISTORY_STEP_LIMIT);
  const versions = listOf(r.versions, versionOf, MANUAL_VERSION_LIMIT + AUTO_VERSION_LIMIT);
  const warnings = listOf(r.warnings, warningOf, MAX_HISTORY_WARNINGS);
  const l = r.limits && typeof r.limits === "object" ? (r.limits as Record<string, unknown>) : null;
  const steps = count(l?.steps);
  const manual = count(l?.manual);
  const auto = count(l?.auto);
  const versionBytes = count(l?.versionBytes);
  if (!docId || !revision || !undo || !redo || !versions || !warnings || steps === null || manual === null || auto === null || versionBytes === null) return null;
  return { docId, revision, undo, redo, versions, warnings, limits: { steps, manual, auto, versionBytes } };
}
