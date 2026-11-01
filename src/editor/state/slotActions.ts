import { newId } from "../../core/model/id.ts";
import { instancesFilling, slotLabel, slotOwner, slotProblem } from "../../core/model/slots.ts";
import { collectIds, locate } from "../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { defaultSize } from "../../core/render/style.ts";
import { nodeEl } from "../lib/dom.ts";
import { sendOps, showError } from "../services/net.ts";
import { useEditor } from "./store.ts";

// Acciones de slots (spec 030 · D8/D9). Cada una es un lote con nombre propio: un ⌘Z lo deshace.

/** Medida mínima de un eje `hug` de un slot vacío: si no, mediría 0 y no se vería ni se podría soltar nada. */
const MIN_SLOT_SIZE = 48;

/**
 * Por qué «Quitar slot» no se puede: si alguna instancia tiene contenido en él, vaciarlas es lo primero
 * (quitarlo las dejaría con capas huérfanas). null si se puede.
 */
export function removeSlotBlocker(doc: JavDocument, slot: JavNode): string | null {
  const owner = slotOwner(doc, slot.id);
  if (!owner) return null;
  const n = instancesFilling(doc, owner.id, slot.id);
  if (n === 0) return null;
  const name = slotLabel(slot);
  return n === 1 ? `1 instancia tiene contenido en «${name}»; vacíala antes` : `${n} instancias tienen contenido en «${name}»; vacíalas antes`;
}

/** Ejes `hug` de un frame slot vacío con su medida (mín. 48); vacío si ninguno es `hug`. */
export function hugPatch(node: JavNode, measured: { w: number; h: number }): { width?: number; height?: number } {
  const patch: { width?: number; height?: number } = {};
  if ((node.width ?? defaultSize(node, "width")) === "hug") patch.width = Math.max(MIN_SLOT_SIZE, Math.round(measured.w));
  if ((node.height ?? defaultSize(node, "height")) === "hug") patch.height = Math.max(MIN_SLOT_SIZE, Math.round(measured.h));
  return patch;
}

/** Id del único seleccionado, o null. */
function onlySelected(): string | null {
  const sel = useEditor.getState().selection;
  return sel.length === 1 ? sel[0]! : null;
}

/** «Convertir en slot»: `slot: {}` y, si el frame está vacío con un eje `hug`, ese eje pasa a su medida (mismo lote). */
export function convertToSlot(id: string | null = onlySelected()): void {
  const doc = useEditor.getState().doc;
  if (!doc || !id) return;
  const problem = slotProblem(doc, id);
  if (problem) return showError(problem);
  const node = locate(doc, id)?.node;
  if (!node) return;
  const el = nodeEl(id);
  const size = hugPatch(node, { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 });
  sendOps([{ op: "update", id, props: { slot: {}, ...size } }], "Convertir en slot");
}

/** «Quitar slot»: `slot: null`. Con contenido en alguna instancia no hace nada (el menú y el Inspector dicen por qué). */
export function removeSlot(id: string | null = onlySelected()): void {
  const doc = useEditor.getState().doc;
  const node = doc && id ? locate(doc, id)?.node : null;
  if (!doc || !id || !node) return;
  const blocker = removeSlotBlocker(doc, node);
  if (blocker) return showError(blocker);
  sendOps([{ op: "update", id, props: { slot: null } }], "Quitar slot");
}

/** Lista de componentes sugeridos del slot (lote «Sugeridos del slot»); vacía = `slot: {}`. */
export function setSuggested(id: string, suggested: readonly string[]): void {
  sendOps([{ op: "update", id, props: { slot: suggested.length ? { suggested: [...suggested] } : {} } }], "Sugeridos del slot");
}

/** Inserta una instancia de `compId` en el slot `slotId` de la instancia `instId` y la selecciona (lote «Insertar en slot»). */
export function insertIntoSlot(instId: string, slotId: string, compId: string): void {
  const doc = useEditor.getState().doc;
  if (!doc) return;
  const id = newId(collectIds(doc));
  // Con el nombre del componente, para que Capas no diga «Instancia» (como al insertar desde Librerías).
  const name = locate(doc, compId)?.node.name;
  const node = { id, type: "instance" as const, ref: compId, ...(name ? { name } : {}) };
  sendOps([{ op: "insert", parent: `${instId}/${slotId}`, node }], "Insertar en slot");
  useEditor.getState().setSelection([id]);
}
