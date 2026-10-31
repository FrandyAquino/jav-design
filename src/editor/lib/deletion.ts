import { pageById } from "../../core/model/pages.ts";
import { locate, walk, type Located } from "../../core/model/tree.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { MAX_CREATED_PER_BATCH, MAX_OPS_PER_BATCH } from "../../core/operations/limits.ts";
import type { Op } from "../../core/operations/ops.ts";
import { layerName } from "./doc.ts";

/**
 * Plan puro de un borrado del editor: qué se borra, cómo nombrarlo en el aviso, si pide confirmación y cómo
 * restaurarlo. «Restaurar» reinserta (lote `insert` con los mismos ids) en vez de usar `undo()` del servidor,
 * cuya pila es global por documento y desharía antes un cambio posterior de un agente.
 */
export interface DeletionPlan {
  /** Capas de más arriba que se borran (si están padre e hijo, solo el padre), en orden de restauración. */
  ids: string[];
  /** Nodos totales que desaparecen, descendientes incluidos. */
  nodes: number;
  /** Cuántas de `ids` son frames raíz de su página. */
  screens: number;
  /** Etiqueta corta para el copy: «Login», «Login» y «Home», 3 capas o 3 pantallas (con comillas angulares). */
  label: string;
  /** Nombres completos (sin recortar) de `ids`, para el tooltip del aviso. */
  names: string[];
  /** Lote «Restaurar»: `insert` con padre, página e índice originales, por padre e índice ascendente. */
  restore: Op[];
}

/** Umbrales de confirmación: varias pantallas a la vez o un árbol enorme suelen ser un ⌘A + Supr accidental. */
export const CONFIRM_SCREENS = 2;
export const CONFIRM_NODES = 300;
/** Largo máximo de un nombre dentro del aviso (el completo va en el tooltip). */
export const NAME_MAX = 32;

export function trimName(name: string, max = NAME_MAX): string {
  const chars = Array.from(name);
  return chars.length <= max ? name : `${chars.slice(0, max - 1).join("").trimEnd()}…`;
}

const quoted = (name: string) => `«${trimName(name)}»`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Plan del borrado de `ids` en la página `pageId`. Ignora ids de dentro de instancias (`a/b`), los que no
 * existen y, si `pageId` existe en el documento, los de otras páginas. null si no queda nada que borrar.
 */
export function planDeletion(doc: JavDocument, ids: readonly string[], pageId: string): DeletionPlan | null {
  const onlyPage = pageById(doc, pageId) ? pageId : null;
  const found = new Map<string, Located>();
  for (const id of ids) {
    if (id.includes("/") || found.has(id)) continue;
    const hit = locate(doc, id);
    if (hit && (!onlyPage || hit.page.id === onlyPage)) found.set(id, hit);
  }
  // Solo las de más arriba: una capa cuyo ancestro también se borra ya va dentro de él.
  const covered = new Set<string>();
  for (const { node } of found.values()) walk(node.children ?? [], (n) => void covered.add(n.id));
  const top = [...found.values()].filter(({ node }) => !covered.has(node.id));
  if (!top.length) return null;

  // Por página, padre e índice ascendente: reinsertar en ese orden deja válidos los índices originales.
  const pageOrder = new Map(doc.pages.map((p, i) => [p.id, i]));
  top.sort(
    (a, b) =>
      pageOrder.get(a.page.id)! - pageOrder.get(b.page.id)! ||
      (a.parent?.id ?? "").localeCompare(b.parent?.id ?? "") ||
      a.index - b.index,
  );

  let nodes = 0;
  for (const { node } of top) walk([node], () => void nodes++);
  const screens = top.filter(({ node, parent }) => !parent && node.type === "frame").length;
  const names = top.map(({ node }) => layerName(node));
  const count = top.length;
  const label =
    count === 1 ? quoted(names[0]) : count === 2 ? `${quoted(names[0])} y ${quoted(names[1])}` : screens === count ? `${count} pantallas` : `${count} capas`;
  const restore: Op[] = top.map(({ node, parent, page, index }) => ({
    op: "insert",
    parent: parent?.id ?? null,
    page: page.id,
    index,
    node: structuredClone(node),
  }));
  return { ids: top.map(({ node }) => node.id), nodes, screens, label, names, restore };
}

/** Lote «Borrar» del plan. */
export function deleteOps(plan: DeletionPlan): Op[] {
  return plan.ids.map((id) => ({ op: "delete", id }));
}

/** ¿Pide confirmación? 2+ pantallas o 300+ nodos. Cortar (⌘X) nunca confirma: decide el que llama. */
export function needsConfirm(plan: DeletionPlan): boolean {
  return plan.screens >= CONFIRM_SCREENS || plan.nodes >= CONFIRM_NODES;
}

/** «Borraste «Login»», «Borraste 3 pantallas», «Cortaste 3 capas»… */
export function deletedMessage(plan: DeletionPlan, cut = false): string {
  return `${cut ? "Cortaste" : "Borraste"} ${plan.label}`;
}

/**
 * «¿Borrar 3 pantallas (412 capas)?», «¿Borrar «Dashboard» (342 capas)?». Con 3+ capas que no son todas pantallas
 * la etiqueta ya dice «capas»: «¿Borrar 3 capas con 412 elementos?» en vez de repetir la palabra.
 */
export function confirmMessage(plan: DeletionPlan): string {
  const count = plan.ids.length;
  if (count >= 3 && plan.screens !== count) return `¿Borrar ${plan.label} con ${plural(plan.nodes, "elemento", "elementos")}?`;
  return `¿Borrar ${plan.label} (${plural(plan.nodes, "capa", "capas")})?`;
}

/** Nodos que crea una op (`insert` cuenta el árbol entero; el resto, ninguno). */
function created(op: Op): number {
  if (op.op !== "insert") return 0;
  let n = 0;
  const count = (node: unknown) => {
    n++;
    const kids = (node as { children?: unknown }).children;
    if (Array.isArray(kids)) kids.forEach(count);
  };
  count(op.node);
  return n;
}

/**
 * Parte un lote en trozos que el servidor acepta: ≤ `MAX_OPS_PER_BATCH` ops y ≤ `MAX_CREATED_PER_BATCH` nodos
 * creados (una op que sola pasa del límite va en su propio trozo y el servidor la rechazará con su error).
 * Mantiene el orden: los índices de `restore` siguen siendo válidos trozo a trozo.
 */
export function chunkOps(ops: readonly Op[], maxOps = MAX_OPS_PER_BATCH, maxCreated = MAX_CREATED_PER_BATCH): Op[][] {
  const out: Op[][] = [];
  let cur: Op[] = [];
  let made = 0;
  for (const op of ops) {
    const n = created(op);
    if (cur.length && (cur.length >= maxOps || made + n > maxCreated)) {
      out.push(cur);
      cur = [];
      made = 0;
    }
    cur.push(op);
    made += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

/** Pista de la confirmación. Las teclas van entre acentos graves: `ToastLayer` las pinta como `<kbd>`. */
export function confirmHint(mac: boolean): string {
  return `Pulsa \`${mac ? "⌫" : "Supr"}\` otra vez para confirmar`;
}
