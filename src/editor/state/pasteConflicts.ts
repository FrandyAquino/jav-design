import type { VariableConflict } from "../../core/library/variableMerge.ts";
import type { Variable, VariableConflictMode } from "../../core/model/types.ts";
import { isSafeColor } from "../../core/model/safe.ts";

/**
 * Spec 032 · D9, D10, Experiencia 6: diálogo «Variables con el mismo nombre». Estado externo (como
 * `webImport.ts`) que lee `PasteConflictDialog` con `useSyncExternalStore`; lo piden pegar entre documentos
 * (T6) y «Usar» una librería con conflictos (T5). Una sola petición a la vez: otra nueva sustituye a la abierta,
 * que resuelve `null` (cancelada).
 */

/**
 * Un conflicto que enseñar. Pegar (T6) da `VariableConflict` completos; el servidor, en «Usar», puede mandar solo
 * nombres: entonces faltan los valores y la fila enseña solo lo que haya.
 */
export type ConflictItem = Pick<VariableConflict, "name"> & Partial<Omit<VariableConflict, "name">>;

export interface PasteConflictRequest {
  /** Nombre del documento de origen («Kit Marca»). */
  source: string;
  conflicts: readonly ConflictItem[];
}

export interface PasteConflictState {
  open: boolean;
  source: string;
  conflicts: readonly ConflictItem[];
  mode: VariableConflictMode;
  /** Sube con cada apertura: el diálogo enfoca la opción marcada al cambiar. */
  seq: number;
}

export const PASTE_CONFLICT_TITLE = "Variables con el mismo nombre";
export const PASTE_CONFLICT_GROUP_LABEL = "Qué hacer";
export const PASTE_CONFLICT_CONFIRM = "Pegar";
export const PASTE_CONFLICT_CANCEL = "Cancelar";
export const HERE_LABEL = "Aquí";
export const COPIED_LABEL = "Copiada";
/** Filas visibles de la lista; el resto se resume en «y N más». */
export const MAX_CONFLICT_ROWS = 6;

export const CONFLICT_OPTIONS: readonly { value: VariableConflictMode; label: string }[] = [
  { value: "keep", label: "Usar las de este documento" },
  { value: "replace", label: "Reemplazar por las copiadas" },
  { value: "rename", label: "Mantener las dos" },
];

// ── Puras ─────────────────────────────────────────────────────────────────────────────────────────────

const oneLine = (raw: string, max: number) => {
  const clean = String(raw).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").replace(/[«»]/g, "'").trim() || "otro documento";
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

/** «3 variables de «Kit Marca» ya existen en este documento con otro valor.» (1: «1 variable… ya existe…»). */
export function conflictDescription(count: number, source: string): string {
  return `${count} ${count === 1 ? "variable" : "variables"} de «${oneLine(source, 60)}» ya ${count === 1 ? "existe" : "existen"} en este documento con otro valor.`;
}

/** Filas visibles y cuántas quedan fuera («y N más»; null si caben todas). */
export function visibleConflicts(conflicts: readonly ConflictItem[], max = MAX_CONFLICT_ROWS): { rows: ConflictItem[]; more: string | null } {
  const rows = conflicts.slice(0, max);
  const rest = conflicts.length - rows.length;
  return { rows, more: rest > 0 ? `y ${rest} más` : null };
}

/** Nota de «Mantener las dos»: «Las copiadas se renombran: $color.primary-2». */
export function renameNote(conflicts: readonly ConflictItem[]): string | null {
  const first = conflicts[0];
  return first ? `Las copiadas se renombran: $${first.renameTo ?? `${first.name}-2`}` : null;
}

export interface ConflictValue {
  /** Color para la muestra (solo colores literales seguros); null si no es un color. */
  swatch: string | null;
  /** Texto del valor («#2563eb», «16», «$blue.600»). */
  text: string;
}

/** Valor en el modo predeterminado (`value`), sin resolver alias: el de la copia es de otro documento. */
export function conflictValue(v: Variable): ConflictValue {
  const raw = v.value;
  const text = typeof raw === "number" ? String(raw) : oneLine(raw, 40);
  const swatch = v.type === "color" && typeof raw === "string" && !raw.startsWith("$") && isSafeColor(raw) ? raw : null;
  return { swatch, text };
}

/** Siguiente opción con ↑/↓ (cíclica), como `Segmented`. */
export function stepMode(mode: VariableConflictMode, step: 1 | -1): VariableConflictMode {
  const i = Math.max(0, CONFLICT_OPTIONS.findIndex((o) => o.value === mode));
  return CONFLICT_OPTIONS[(i + step + CONFLICT_OPTIONS.length) % CONFLICT_OPTIONS.length]!.value;
}

// ── Store ─────────────────────────────────────────────────────────────────────────────────────────────

const CLOSED: PasteConflictState = { open: false, source: "", conflicts: [], mode: "keep", seq: 0 };
let state: PasteConflictState = CLOSED;
let pending: ((mode: VariableConflictMode | null) => void) | null = null;
const listeners = new Set<() => void>();

function set(next: PasteConflictState) {
  state = next;
  for (const l of listeners) l();
}

export const subscribePasteConflict = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const getPasteConflict = (): PasteConflictState => state;

function settle(mode: VariableConflictMode | null) {
  const resolve = pending;
  pending = null;
  resolve?.(mode);
}

/**
 * Abre el diálogo y resuelve con el modo elegido o `null` si se cancela. Sin conflictos no abre nada (`keep`).
 * Una segunda petición con una abierta la sustituye: la primera resuelve `null`.
 */
export function askPasteConflict(input: PasteConflictRequest): Promise<VariableConflictMode | null> {
  if (!input.conflicts.length) return Promise.resolve("keep");
  settle(null);
  return new Promise((resolve) => {
    pending = resolve;
    set({ open: true, source: input.source, conflicts: input.conflicts, mode: "keep", seq: state.seq + 1 });
  });
}

export function choosePasteConflictMode(mode: VariableConflictMode): void {
  if (state.open && mode !== state.mode) set({ ...state, mode });
}

/** «Pegar» (o Enter): resuelve con la opción marcada y cierra. */
export function confirmPasteConflict(): void {
  if (!state.open) return;
  const mode = state.mode;
  set({ ...CLOSED, seq: state.seq });
  settle(mode);
}

/** «Cancelar», X o Esc: no pega nada. */
export function cancelPasteConflict(): void {
  if (!state.open) return;
  set({ ...CLOSED, seq: state.seq });
  settle(null);
}

/** Solo pruebas. */
export function resetPasteConflictForTests(): void {
  settle(null);
  set(CLOSED);
}
