import { MAX_SLOT_SUGGESTED, isSlotFrame, parseSlotRef, slotContent, slotLabel, slotOwner, slotProblem, slotsOf } from "../../../core/model/slots.ts";
import { locate, walk } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { removeSlotBlocker } from "../../state/slotActions.ts";

export { hugPatch, removeSlotBlocker } from "../../state/slotActions.ts";

// Lógica pura de la sección «Slot» / «Slots» del Inspector (spec 030 · D8): qué caso toca, filas, motivos y menús.

/** Un componente del documento, tal como se ofrece en los menús. */
export interface ComponentChoice {
  id: string;
  name: string;
  /** Nombre de la página donde vive (para distinguir homónimos). */
  page: string;
}

/** Fila de un slot de una instancia («Cuerpo · Vacío · Insertar»). */
export interface SlotRow {
  /** Id del slot en el componente. */
  slotId: string;
  /** Destino de los lotes: «instancia/slot». */
  ref: string;
  name: string;
  count: number;
  /** «Vacío», «1 capa», «3 capas». */
  status: string;
  suggested: ComponentChoice[];
  all: ComponentChoice[];
  /** Por qué no se puede insertar, si no se puede. */
  blocker: string | null;
}

export interface OrphanRow {
  ids: string[];
  /** «3 capas fuera de slot». */
  label: string;
}

export interface SuggestedRow {
  id: string;
  name: string;
  /** El componente ya no existe en el documento. */
  missing: boolean;
}

export type SlotSectionModel =
  | { kind: "convert"; title: "Slot"; note: string; problem: string | null }
  | {
      kind: "slot";
      title: "Slot";
      /** Id del frame slot. */
      id: string;
      note: string;
      suggested: SuggestedRow[];
      /** Componentes que aún se pueden sugerir (sin el propio ni los ya sugeridos). */
      choices: ComponentChoice[];
      addBlocker: string | null;
      removeBlocker: string | null;
    }
  | { kind: "instance"; title: string; rows: SlotRow[]; orphans: OrphanRow | null };

export const CONVERT_NOTE = "Cada instancia pondrá aquí su propio contenido.";
export const MISSING_COMPONENT = "Componente eliminado";
const HAS_CHILDREN_PROBLEM = "Vacía el frame: el contenido del slot lo pone cada instancia";
export const NO_SUGGESTED = "Sin sugeridos: las instancias pueden insertar cualquier componente.";
export const NO_COMPONENTS = "No hay componentes en el documento";
export const NO_MORE_COMPONENTS = "No hay más componentes en el documento";
export const MAX_SUGGESTED_TIP = `Máximo ${MAX_SLOT_SUGGESTED} sugeridos`;

/** «1 capa» / «3 capas». */
export function layersLabel(n: number): string {
  return n === 1 ? "1 capa" : `${n} capas`;
}

/** Estado de una fila: «Vacío», «1 capa», «3 capas». */
export function slotStatus(n: number): string {
  return n === 0 ? "Vacío" : layersLabel(n);
}

/** Todos los componentes del documento (frames `reusable`), en orden de documento. */
export function componentChoices(doc: JavDocument): ComponentChoice[] {
  const out: ComponentChoice[] = [];
  for (const page of doc.pages) {
    walk(page.children, (n) => {
      if (n.reusable) out.push({ id: n.id, name: slotLabel(n), page: page.name ?? "" });
    });
  }
  return out;
}

/** Por qué «Convertir en slot» no aplica a `id` (motivo de `slotProblem`), o null. */
export function convertBlocker(doc: JavDocument, id: string): string | null {
  return slotProblem(doc, id);
}

function rowOf(inst: JavNode, slot: { id: string; name: string; suggested: string[] }, count: number, components: ComponentChoice[]): SlotRow {
  const byId = new Map(components.map((c) => [c.id, c]));
  const suggested: ComponentChoice[] = [];
  for (const id of slot.suggested) {
    const c = byId.get(id);
    if (c && c.id !== inst.ref && !suggested.some((s) => s.id === c.id)) suggested.push(c);
  }
  const taken = new Set(suggested.map((s) => s.id));
  const all = components.filter((c) => c.id !== inst.ref && !taken.has(c.id));
  return {
    slotId: slot.id,
    ref: `${inst.id}/${slot.id}`,
    name: slot.name,
    count,
    status: slotStatus(count),
    suggested,
    all,
    blocker: suggested.length + all.length === 0 ? NO_COMPONENTS : null,
  };
}

function instanceModel(doc: JavDocument, inst: JavNode, only: string | null): SlotSectionModel | null {
  if (!inst.ref) return null;
  const slots = slotsOf(doc, inst.ref);
  const { bySlot, orphans } = slotContent(doc, inst);
  if (slots.length === 0 && orphans.length === 0) return null;
  const components = componentChoices(doc);
  const rows = slots
    .filter((s) => only === null || s.id === only)
    .map((s) => rowOf(inst, s, bySlot.get(s.id)?.length ?? 0, components));
  const orphanRow = only === null && orphans.length ? { ids: orphans.map((o) => o.id), label: `${layersLabel(orphans.length)} fuera de slot` } : null;
  if (rows.length === 0 && !orphanRow) return null;
  const title = only === null ? "Slots" : `Slot «${rows[0]?.name ?? only}»`;
  return { kind: "instance", title, rows, orphans: orphanRow };
}

/**
 * Qué muestra el Inspector de `id` (un solo seleccionado), o null si nada:
 * 1. frame de un componente sin slot → «Convertir en slot»;
 * 2. frame slot del componente → quitar, sugeridos;
 * 3. instancia con slots (o contenido huérfano) → una fila por slot;
 * 4. frame slot interno `inst/slot` → la fila de ese slot.
 */
export function slotSectionModel(doc: JavDocument, id: string): SlotSectionModel | null {
  if (id.includes("/")) {
    const ref = parseSlotRef(doc, id);
    return ref ? instanceModel(doc, ref.inst, ref.slot.id) : null;
  }
  const node = locate(doc, id)?.node;
  if (!node) return null;
  if (node.type === "instance") return instanceModel(doc, node, null);
  if (node.type !== "frame" || node.reusable) return null;
  const owner = slotOwner(doc, id);
  if (!owner) return null;
  if (!isSlotFrame(node)) {
    const problem = slotProblem(doc, id);
    // Con hijos, el frame es contenido normal del componente: ofrecer un slot aquí solo estorba.
    if (problem === HAS_CHILDREN_PROBLEM) return null;
    return { kind: "convert", title: "Slot", note: CONVERT_NOTE, problem };
  }

  const name = slotLabel(node);
  const ids = Array.isArray(node.slot?.suggested) ? node.slot.suggested : [];
  const components = componentChoices(doc);
  const byId = new Map(components.map((c) => [c.id, c]));
  const suggested: SuggestedRow[] = ids.map((cid) => {
    const c = byId.get(cid);
    return { id: cid, name: c?.name ?? MISSING_COMPONENT, missing: !c };
  });
  const choices = components.filter((c) => c.id !== owner.id && !ids.includes(c.id));
  const addBlocker = ids.length >= MAX_SLOT_SUGGESTED ? MAX_SUGGESTED_TIP : choices.length === 0 ? NO_MORE_COMPONENTS : null;
  return {
    kind: "slot",
    title: "Slot",
    id,
    note: `Las instancias rellenan «${name}» con su contenido.`,
    suggested,
    choices,
    addBlocker,
    removeBlocker: removeSlotBlocker(doc, node),
  };
}

/** Sugeridos tras quitar `compId`. */
export function withoutSuggested(current: readonly string[], compId: string): string[] {
  return current.filter((id) => id !== compId);
}

/** Sugeridos tras añadir `compId` (sin repetir; respeta el máximo). */
export function withSuggested(current: readonly string[], compId: string): string[] {
  if (current.includes(compId) || current.length >= MAX_SLOT_SUGGESTED) return [...current];
  return [...current, compId];
}
