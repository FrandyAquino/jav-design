import { isNoteNode } from "../../../core/model/note.ts";
import { containerRefOf } from "../../../core/model/slots.ts";
import { transformCss } from "../../../core/model/transform.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { isLocked } from "../../lib/doc.ts";

/**
 * Cambiar de contenedor al arrastrar, como en Figma: la capa pasa al frame que queda bajo el puntero o, fuera de todos,
 * a la página. Puro: la medida y la vista previa las pone `dropPreview.ts`.
 */

export interface Size { w: number; h: number }

/** Página y contenedor de cada capa (`inst/slot` si es contenido de un slot): viajan como condición del lote para no pisar el cambio de sitio de otra persona. */
export type Homes = ReadonlyMap<string, { page: string; parent: string | null }>;

export function homesOf(doc: JavDocument, ids: readonly string[]): Homes {
  const homes = new Map<string, { page: string; parent: string | null }>();
  for (const id of ids) {
    const found = id.includes("/") ? null : locateInEditor(doc, id);
    if (found) homes.set(id, { page: found.page.id, parent: found.parent?.type === "instance" ? containerRefOf(doc, id) : (found.parent?.id ?? null) });
  }
  return homes;
}

/** Alguna capa ya no está donde se pulsó. */
export function leftHome(doc: JavDocument, homes: Homes): boolean {
  const now = homesOf(doc, [...homes.keys()]);
  return [...homes].some(([id, home]) => now.get(id)?.page !== home.page || now.get(id)?.parent !== home.parent);
}

/** Condición de la op de `id`; vacía para lo que vive dentro de una instancia. */
export function expectedHome(homes: Homes, id: string): { expectedPage?: string; expectedParent?: string | null } {
  const home = homes.get(id);
  return home ? { expectedPage: home.page, expectedParent: home.parent } : {};
}

/** Ancestros desde la raíz hasta `id` (incluido). */
function chainOf(doc: JavDocument, id: string): JavNode[] {
  const out: JavNode[] = [];
  for (let at = locateInEditor(doc, id); at; at = at.parent ? locateInEditor(doc, at.parent.id) : null) out.unshift(at.node);
  return out;
}

/** Cadena de frames sin girar ni voltear: las posiciones se suman sin más. */
const plainChain = (chain: readonly JavNode[]) => chain.every((n) => n.type === "frame" && transformCss(n) === undefined);

/** Contenedor actual, común a todas las capas movidas: id, null (página) o undefined si el gesto no puede cambiarlo. */
export function commonContainer(doc: JavDocument, moving: readonly string[]): string | null | undefined {
  let common: string | null | undefined;
  for (const id of moving) {
    const found = id.includes("/") ? null : locateInEditor(doc, id);
    // Notas y frames web viven en la página; lo de grupos, instancias y conjuntos de variantes no se saca arrastrando.
    if (!found || isNoteNode(found.node) || found.node.web || found.node.variant) return undefined;
    const parent = found.parent?.id ?? null;
    if (common !== undefined && common !== parent) return undefined;
    common = parent;
  }
  return common && !plainChain(chainOf(doc, common)) ? undefined : common;
}

/**
 * Frame que recibiría las capas en el punto (`hits`: rutas bajo el puntero, la de encima primero), null = página. Se
 * entra en un frame solo si lo movido cabe y no es igual de grande: pasar una pantalla por encima de otra no la mete.
 */
export function dropContainer(doc: JavDocument, moving: readonly string[], from: string | null, hits: readonly (readonly string[])[], size: Size, sizeOf: (id: string) => Size | null): string | null {
  const path = hits.find((hit) => !hit.some((id) => moving.includes(id)));
  if (!path) return null;
  const up = new Set(from ? chainOf(doc, from).map((n) => n.id) : []);
  for (const id of [...path].reverse()) {
    if (id === from) return id;
    if (id.includes("/")) continue;
    const chain = chainOf(doc, id);
    const node = chain.at(-1);
    if (!node || node.type !== "frame" || isNoteNode(node) || node.web || node.variantSet || isLocked(doc, id) || !plainChain(chain)) continue;
    if (up.has(id)) return id;
    const box = sizeOf(id);
    if (box && size.w <= box.w && size.h <= box.h && (size.w < box.w || size.h < box.h)) return id;
  }
  return null;
}

/**
 * Una insignia con posición absoluta suele colgar del borde de su tarjeta: aunque el puntero salga a la página, sigue
 * siendo suya mientras la toque. `boxes`: cada capa movida como se ve (con su giro); `home`: su contenedor.
 */
export function staysHanging(doc: JavDocument, ids: readonly string[], boxes: readonly ({ x: number; y: number } & Size)[], home: { x: number; y: number } & Size): boolean {
  return ids.every((id) => locateInEditor(doc, id)?.node.absolute === true)
    && boxes.every((box) => box.x < home.x + home.w && box.x + box.w > home.x && box.y < home.y + home.h && box.y + box.h > home.y);
}

/** Capas en el orden del documento: al cambiar de contenedor conservan cuál tapa a cuál. */
export function inDocumentOrder(doc: JavDocument, ids: readonly string[]): string[] {
  return [...ids].sort((a, b) => (locateInEditor(doc, a)?.index ?? 0) - (locateInEditor(doc, b)?.index ?? 0));
}

/**
 * Lleva `ids` (en orden) juntas al hueco `at` de la lista: los `move` mínimos, uno tras otro, cada uno con el índice que
 * tendrá la capa una vez quitada de su sitio.
 */
export function blockMoves(siblings: readonly string[], ids: readonly string[], at: number): { id: string; index: number }[] {
  const moving = new Set(ids);
  let list = [...siblings], before = siblings.slice(0, at).filter((id) => !moving.has(id)).at(-1) ?? null;
  const moves: { id: string; index: number }[] = [];
  for (const id of ids) {
    const rest = list.filter((s) => s !== id);
    const index = before === null ? 0 : rest.indexOf(before) + 1;
    if (list[index] !== id) moves.push({ id, index });
    list = [...rest.slice(0, index), id, ...rest.slice(index)];
    before = id;
  }
  return moves;
}

/**
 * Un lote que cambia de contenedor sin que nada salte: `boxes` son las cajas (sin girar) en el mundo donde se soltó y
 * `origin`, el del contenedor nuevo. En un auto layout entran en `index` y pierden su posición; al salir de uno, lo que
 * rellenaba («fill») se queda con el tamaño que se veía.
 */
export function reparentOps(doc: JavDocument, ids: readonly string[], target: string | null, boxes: ReadonlyMap<string, { x: number; y: number } & Size>, origin: { x: number; y: number }, index: number | null, round: (v: number) => number, homes: Homes = homesOf(doc, ids)): Op[] {
  const parent = target ? locateInEditor(doc, target)?.node : null;
  const stack = !!parent && (parent.layout ?? "none") !== "none";
  return inDocumentOrder(doc, ids).flatMap((id, i): Op[] => {
    const found = locateInEditor(doc, id);
    const node = found?.node;
    const box = boxes.get(id);
    if (!node || !box) return [];
    const props: Record<string, unknown> = {};
    if (node.absolute !== undefined) props.absolute = null;
    if (stack) {
      if (node.x !== undefined) props.x = null;
      if (node.y !== undefined) props.y = null;
    } else {
      props.x = round(box.x - origin.x);
      props.y = round(box.y - origin.y);
      // Una instancia puede heredar «fill» de su componente.
      const seen = node.type === "instance" ? findResolvedInEditor(doc, id) ?? node : node;
      if (seen.width === "fill") props.width = Math.round(box.w);
      if (seen.height === "fill") props.height = Math.round(box.h);
    }
    // La página del gesto también para el destino: si otra persona se llevó el frame a otra, el lote no lo sigue.
    const page = homes.get(id)?.page;
    const move: Op = { op: "move", id, parent: target, ...(page ? { page } : {}), ...expectedHome(homes, id), ...(stack && index !== null ? { index: index + i } : {}) };
    return Object.keys(props).length ? [move, { op: "update", id, props }] : [move];
  });
}
