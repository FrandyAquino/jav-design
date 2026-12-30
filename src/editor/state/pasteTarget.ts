import { findResolved } from "../../core/render/resolve.ts";
import { containerRefOf, slotHostId } from "../../core/model/slots.ts";
import { nodeMatrix } from "../../core/model/transform.ts";
import { locate, type Located } from "../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import type { ClipboardPayload } from "../../core/operations/edit.ts";
import type { Op } from "../../core/operations/ops.ts";
import { useEditor } from "./store.ts";
import { shiftIntoView, visibleWorld } from "./viewArea.ts";

/** Dónde caen las capas pegadas y cómo. */
export interface PasteSpot {
  /** Contenedor de las ops: id, `instancia/slot` o null en la raíz. */
  parent: string | null;
  offset: number;
  /** Puesto de la primera en un auto layout; sin él, al final. */
  index?: number;
  /** Lo cortado: el primer pegado (`times` 0) devuelve cada capa a su sitio; los siguientes, a su lado en el mismo contenedor. */
  cut?: { homes: ReadonlyMap<string, Home>; groups: ReadonlyMap<string, Rebuilt>; times: number };
  /** Vuelve al contenedor de donde salió: una capa `absolute` lo sigue siendo. */
  home?: boolean;
  /** Lo que ya se movió respecto a la copia (para que se viera en la raíz). */
  shift?: { dx: number; dy: number };
}

/** Sitio de una capa cortada. Sin `x`/`y`, la coloca el flujo del auto layout. */
interface Home { parent: string | null; index: number; x?: number; y?: number; absolute?: boolean }
/** Grupo que se quedó vacío y desapareció: vuelve entero, con su aspecto, en su sitio. */
interface Rebuilt { node: JavNode; home: Home }

/** Lo último cortado, con el documento de antes de cortar. `gone`: ya se confirmó que no está; si reaparece es que se deshizo. `back`: el grupo reconstruido ya se vio en el documento. */
let cut: { docId: string; pageId: string; doc: JavDocument; ids: ReadonlySet<string>; gone: boolean; used: boolean; back: boolean } | null = null;
/** El último pegado: repetir ⌘V sin cambiar la selección sigue en el mismo sitio, aunque lo elegido sea un frame recién pegado. */
let last: { docId: string; pageId: string; key: string; selection: readonly string[]; spot: PasteSpot; count: number } | null = null;

const keyOf = (payload: ClipboardPayload) => `${payload.source?.docId ?? ""}\n${payload.nodes.map((n) => n.id).join("\n")}`;
/** Puesto entre sus hermanas; en un slot, entre las de ese slot. */
const placeOf = (l: Located) => (l.parent?.type === "instance" ? l.siblings.filter((s) => s.slotOf === l.node.slotOf).indexOf(l.node) : l.index);

function container(doc: JavDocument, ref: string, pageId: string): JavNode | null {
  const node = findResolved(doc, ref);
  return locate(doc, ref.split("/")[0]!)?.page.id === pageId && (node?.type === "frame" || node?.type === "group") ? node : null;
}
const flows = (doc: JavDocument, ref: string | null) => !!ref && (findResolved(doc, ref)?.layout ?? "none") !== "none";

/** Lo que se corre el origen de un grupo al perder esas capas (el servidor lo ajusta a las que quedan). Null si se queda vacío. */
function groupShift(group: JavNode, ids: ReadonlySet<string>): { dx: number; dy: number } | null {
  let left = 0, dx = Infinity, dy = Infinity;
  for (const child of group.children ?? []) {
    if (ids.has(child.id)) continue;
    const own = child.type === "group" ? groupShift(child, ids) : { dx: 0, dy: 0 };
    if (!own) continue;
    left++;
    if (child.visible === false) continue;
    // Con el subgrupo girado o volteado, como lo ajusta el servidor (`normalizeGroup`).
    const [a, b, c, d] = nodeMatrix(child);
    dx = Math.min(dx, (child.x ?? 0) + ((a + 1) * own.dx + c * own.dy) / 2);
    dy = Math.min(dy, (child.y ?? 0) + (b * own.dx + (d + 1) * own.dy) / 2);
  }
  return left ? { dx: Number.isFinite(dx) ? dx : 0, dy: Number.isFinite(dy) ? dy : 0 } : null;
}

/** Sitio de una capa (o de un grupo que desapareció) en el documento sin lo cortado. Null si su contenedor ya no está. */
function homeOf(doc: JavDocument, pageId: string, at: Located): Home | null {
  const { doc: old, ids } = cut!;
  const parent = containerRefOf(old, at.node.id);
  if (parent !== null && !container(doc, parent, pageId)) return null;
  const { dx, dy } = (at.parent?.type === "group" && groupShift(at.parent, ids)) || { dx: 0, dy: 0 };
  const place = { parent, index: placeOf(at) };
  if (flows(doc, parent) && !at.node.absolute) return place;
  return { ...place, x: (at.node.x ?? 0) - dx, y: (at.node.y ?? 0) - dy, ...(at.node.absolute ? { absolute: true } : {}) };
}

function planCut(doc: JavDocument, pageId: string, payload: ClipboardPayload): Omit<NonNullable<PasteSpot["cut"]>, "times"> | null {
  const { doc: old, ids } = cut!;
  const homes = new Map<string, Home>(), groups = new Map<string, Rebuilt>();
  for (const n of payload.nodes) {
    let at = locate(old, n.id);
    if (!at) return null;
    let gone: Located | null = null;
    while (at.parent?.type === "group" && !groupShift(at.parent, ids)) {
      gone = locate(old, at.parent.id);
      if (!gone) return null;
      at = gone;
    }
    if (gone) {
      const home = homeOf(doc, pageId, gone);
      if (!home) return null;
      groups.set(gone.node.id, { node: gone.node, home });
      homes.set(n.id, { parent: containerRefOf(old, n.id), index: placeOf(locate(old, n.id)!) });
      continue;
    }
    const home = homeOf(doc, pageId, at);
    if (!home) return null;
    homes.set(n.id, home);
  }
  return { homes, groups };
}

export function rememberCut(ids: readonly string[]): void {
  const { doc, docId, pageId } = useEditor.getState();
  cut = doc ? { docId, pageId, doc, ids: new Set(ids), gone: false, used: false, back: true } : null;
}
export function confirmCut(): void { if (cut) cut.gone = true; }
export function forgetCut(): void { cut = null; }

/**
 * Dónde pegar: seguir donde el pegado anterior, dentro del frame elegido, de vuelta a donde se cortó, junto al original
 * si sigue en la página activa o, si no, en la raíz.
 */
export function pasteTarget(payload: ClipboardPayload): PasteSpot | null {
  const { doc, docId, selection, pageId } = useEditor.getState();
  if (!doc) return null;
  const here = (at: { docId: string; pageId: string }) => at.docId === docId && at.pageId === pageId;
  const reachable = (ref: string | null) => ref === null || !!container(doc, ref, pageId);
  // Un grupo que se acaba de reconstruir existe para el servidor aunque aún no haya llegado aquí.
  const pending = !!cut && here(cut) && cut.used && !cut.back;
  // El grupo que se reconstruye aún no existe aquí: se planea sobre su contenedor y `placeCut` pone cada capa en el suyo.
  const planOver = (ref: string | null, groups: ReadonlyMap<string, Rebuilt>) => (reachable(ref) ? ref : ([...groups.values()].find((g) => reachable(g.home.parent))?.home.parent ?? null));
  if (last && here(last) && last.selection === selection && last.key === keyOf(payload)) {
    const { spot, count } = last;
    if (spot.cut && (pending || [...spot.cut.homes.values()].every((h) => reachable(h.parent)))) return { ...spot, parent: planOver(spot.parent, spot.cut.groups), offset: spot.offset + 24, cut: { ...spot.cut, times: spot.cut.times + 1 } };
    if (!spot.cut && reachable(spot.parent)) {
      const after = spot.index === undefined ? undefined : spot.index + count;
      return { ...spot, offset: spot.offset + 24, index: flows(doc, spot.parent) ? after : undefined };
    }
  }
  const copied = new Set(payload.nodes.map((n) => n.id));
  const target = selection.length === 1 && !selection[0]!.includes("/") ? locate(doc, selection[0]!) : null;
  if (target?.node.type === "frame" && !copied.has(target.node.id)) return { parent: target.node.id, offset: 0 };
  // De otro documento, un id igual aquí es casualidad: en la raíz.
  if (typeof payload.source?.docId === "string" && payload.source.docId !== docId) return { parent: null, offset: 24 };
  const originals = payload.nodes.map((n) => locate(doc, n.id)).filter((l) => !!l);
  if (cut && here(cut) && payload.nodes.every((n) => cut!.ids.has(n.id))) {
    if (!originals.length) cut.gone = true;
    // Aún presentes sin haberse ido: el borrado va de camino y el servidor lo aplica antes que este pegado.
    const away = !originals.length || !cut.gone;
    const plan = away ? planCut(doc, pageId, payload) : null;
    if (plan) {
      // Ya pegado una vez: los siguientes van a su lado. Si ese pegado se deshizo, el grupo se reconstruye otra vez.
      const again = cut.used && (pending || [...plan.homes.values()].every((h) => reachable(h.parent)));
      const parent = planOver(plan.homes.get(payload.nodes[0]!.id)!.parent, plan.groups);
      return { parent, offset: again ? 24 : 0, cut: { ...plan, times: again ? 1 : 0 }, home: true };
    }
  }
  const original = locate(doc, payload.nodes[0]!.id);
  if (original?.page.id !== pageId) return { parent: null, offset: 24 };
  // Contenido de un slot: al slot, no a la instancia.
  const parent = original.parent?.type === "instance" ? slotHostId(doc, original.node.id) : (original.parent?.id ?? null);
  const beside = originals.filter((l) => containerRefOf(doc, l.node.id) === parent).map(placeOf);
  return { parent, offset: 24, home: true, ...(flows(doc, parent) && beside.length ? { index: Math.max(...beside) + 1 } : {}) };
}

/** Ajusta las inserciones de `planPaste` (una por capa copiada, en su orden) al sitio elegido. Devuelve el sitio para el siguiente pegado. */
export function placePasted(ops: Op[], spot: PasteSpot, payload: ClipboardPayload): PasteSpot {
  const { doc } = useEditor.getState();
  const inserts = ops.filter((op) => op.op === "insert");
  if (spot.cut) placeCut(ops, inserts, spot, payload);
  else {
    const inFlow = !!doc && flows(doc, spot.parent);
    inserts.forEach((op, i) => {
      const source = payload.nodes[i];
      if (spot.index !== undefined) op.index = spot.index + i;
      if (inFlow && spot.home && source?.absolute) Object.assign(op.node as object, { absolute: true, x: (source.x ?? 0) + spot.offset, y: (source.y ?? 0) + spot.offset });
    });
  }
  // Lo que cae en la raíz se trae a la vista.
  const roots = ops.flatMap((op) => (op.op === "insert" && op.parent === null ? [op.node as Box] : []));
  if (!roots.length) return spot;
  const before = spot.shift ?? { dx: 0, dy: 0 };
  const move = ({ dx, dy }: { dx: number; dy: number }) => { for (const n of roots) { n.x = (n.x ?? 0) + dx; n.y = (n.y ?? 0) + dy; } };
  move(before);
  const measured = new Map(inserts.map((op, i) => [op.node as Box, payload.bounds?.[payload.nodes[i]?.id ?? ""]]));
  const size = (n: Box, side: "w" | "h"): number => {
    const own = measured.get(n)?.[side] ?? (side === "w" ? n.width : n.height);
    return typeof own === "number" ? own : Math.max(0, ...(n.children ?? []).map((c) => ((side === "w" ? c.x : c.y) ?? 0) + size(c, side)));
  };
  const more = shiftIntoView(roots.map((n) => ({ x: n.x ?? 0, y: n.y ?? 0, w: size(n, "w"), h: size(n, "h") })), visibleWorld());
  move(more);
  return { ...spot, shift: { dx: before.dx + more.dx, dy: before.dy + more.dy } };
}

interface Box { x?: number; y?: number; width?: unknown; height?: unknown; children?: Box[] }
type Insert = Extract<Op, { op: "insert" }>;

/** Lo cortado: la primera vez a su sitio exacto; después, junto a él y desplazado, cada capa en su contenedor. */
function placeCut(ops: Op[], inserts: Insert[], spot: PasteSpot, payload: ClipboardPayload): void {
  const { homes, groups, times } = spot.cut!;
  // Vuelve a su componente: un hueco lo sigue siendo aunque el lote se planeara sobre otro contenedor.
  const slots = new Map(inserts.flatMap((op, i) => (payload.nodes[i]?.slot ? [[op, payload.nodes[i]!.slot] as const] : [])));
  const put = (op: Insert, place: Home) => {
    const node = op.node as Record<string, unknown>;
    if (slots.has(op)) node.slot = slots.get(op);
    op.parent = place.parent;
    op.index = place.index;
    for (const key of ["x", "y", "absolute"] as const) { if (place[key] === undefined) delete node[key]; else node[key] = place[key]; }
  };
  const byId = new Map(inserts.map((op, i) => [payload.nodes[i]!.id, op]));
  if (times > 0) {
    const doc = useEditor.getState().doc!;
    const seen = new Map<string | null, number>(), free: Insert[] = [];
    const last = (parent: string | null) => Math.max(...[...homes.values()].filter((h) => h.parent === parent).map((h) => h.index));
    for (const [id, { parent }] of [...homes].sort((a, b) => a[1].index - b[1].index)) {
      const source = payload.nodes.find((n) => n.id === id)!, nth = seen.get(parent) ?? 0;
      seen.set(parent, nth + 1);
      const op = byId.get(id)!, flow = flows(doc, parent), count = [...homes.values()].filter((h) => h.parent === parent).length;
      const at = { x: (source.x ?? 0) + spot.offset, y: (source.y ?? 0) + spot.offset };
      put(op, { parent, index: last(parent) + 1 + (times - 1) * count + nth, ...(!flow || source.absolute ? at : {}), ...(source.absolute ? { absolute: true } : {}) });
      if (!flow) free.push(op);
    }
    // En el orden de apilamiento de las originales, también sin puesto fijo (al final del contenedor).
    if (ops.every((op) => op.op === "insert")) ops.sort((a, b) => ((a as Insert).index ?? 1e9) - ((b as Insert).index ?? 1e9));
    for (const op of free) delete op.index;
    return;
  }
  const inside = new Set<Op>();
  const rebuild = (group: JavNode): Record<string, unknown> => {
    const { children, slotOf: _slot, ...rest } = group;
    return { ...rest, children: (children ?? []).flatMap((child) => {
      const op = byId.get(child.id);
      if (!op) return child.type === "group" ? [rebuild(child)] : [];
      inside.add(op);
      return [Object.assign(op.node as object, { x: child.x ?? 0, y: child.y ?? 0 }, slots.has(op) ? { slot: slots.get(op) } : {})];
    }) };
  };
  const whole = [...groups.values()].map(({ node, home }) => { const op = { op: "insert", parent: null, node: rebuild(node) } as unknown as Insert; put(op, home); return op; });
  for (const [id, home] of homes) if (!inside.has(byId.get(id)!)) put(byId.get(id)!, home);
  const placed = [...ops.filter((op) => !inside.has(op)), ...whole];
  // De menor a mayor puesto: cada índice cuenta con las anteriores ya colocadas.
  if (placed.every((op) => op.op === "insert")) placed.sort((a, b) => ((a as Insert).index ?? 0) - ((b as Insert).index ?? 0));
  ops.splice(0, ops.length, ...placed);
}

const BACK_MS = 30_000;
/** Espera a ver los grupos reconstruidos: desde entonces, si faltan es que se deshizo. Un error visible (lote rechazado, conexión perdida) también acaba la espera. */
function watchBack(entry: NonNullable<typeof cut>, groups: readonly string[]): void {
  if (!groups.length) return;
  entry.back = false;
  const done = () => { entry.back = true; clearTimeout(timer); stop(); };
  const timer = setTimeout(done, BACK_MS);
  const stop = useEditor.subscribe((s, prev) => {
    if (s.docId !== entry.docId || (s.error && s.error !== prev.error) || (s.doc !== prev.doc && s.doc && groups.every((id) => locate(s.doc!, id)))) done();
  });
}

/** Tras enviar el lote y elegir lo pegado. */
export function notePaste(payload: ClipboardPayload, spot: PasteSpot): void {
  const { docId, pageId, selection } = useEditor.getState();
  if (spot.cut && cut) { cut.used = true; if (spot.cut.times === 0) watchBack(cut, [...spot.cut.groups.keys()]); }
  last = { docId, pageId, key: keyOf(payload), selection, spot, count: payload.nodes.length };
}
