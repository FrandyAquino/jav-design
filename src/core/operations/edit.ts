import { remapMotion } from "../model/motion.ts";
import { remapReceipt } from "../model/importReceipt.ts";
import { remapRequirements } from "../model/devRequirements.ts";
import { remapPrototype } from "../model/prototype.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { interactiveComponentIds } from "../model/interactiveStates.ts";
import { newId } from "../model/id.ts";
import { collectIds } from "../model/tree.ts";
import type { Op } from "./ops.ts";
import { expandInstance, findResolved } from "../render/resolve.ts";
import { parentLayoutOf } from "../render/style.ts";
import { isFreeChild } from "../model/layout.ts";
import { clearSlotsOf, containerRefOf, layoutParentOf, parseSlotRef, slotHostId, slotOwner } from "../model/slots.ts";
import { locate, walk, type Located } from "../model/tree.ts";
import { apply, composeTransform, nodeMatrix, transformCss } from "../model/transform.ts";
import type { JavDocument, JavNode, Layout, ParentLayout, ThemeAxis, Variable } from "../model/types.ts";
import type { ClipboardSource } from "./pastePlan.ts";

/** Caja de un nodo en coordenadas locales de su padre (medida en el editor). */
export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Caja sin girar en el padre, solo si el nodo o un ancestro está girado o volteado (spec 013 · D9). */
  inner?: Bounds;
}

export const CLIPBOARD_MARK = "jav-design/nodes@1";

export interface ClipboardPayload {
  kind: typeof CLIPBOARD_MARK;
  nodes: JavNode[];
  /** Caja de cada nodo copiado, para poder pegarlo con posición aunque venga de un auto-layout. */
  bounds: Record<string, Bounds>;
  /** Spec 032 · D10 (opcionales, aditivos; los rellena `clipboardExtras`): de dónde viene lo copiado. */
  source?: ClipboardSource;
  /** Variables del cierre de lo copiado (≤ 500). */
  variables?: Record<string, Variable>;
  /** Ejes de esas variables y de los `theme` de lo copiado. */
  themes?: ThemeAxis[];
  /** Componentes que usan las instancias copiadas y no están en lo copiado (cierre ≤ 2000 nodos). */
  components?: JavNode[];
  /** Componente → copia de librería de origen (`lib` + id original). */
  libraryRefs?: Record<string, { lib: string; id: string }>;
}

/** Copia sin ids (se regeneran al insertar). Solo conserva componentes de conjuntos con estados. */
export function withoutIds(node: JavNode, keepReusable = false): Record<string, unknown> {
  const { id: _id, children, reusable: _reusable, ...rest } = node;
  const out: Record<string, unknown> = { ...rest };
  if (keepReusable && _reusable) out.reusable = true;
  if (children) out.children = children.map(c => withoutIds(c, !!node.variantSet?.states));
  return out;
}

/** Tipo MIME propio con el JSON completo: el texto plano del portapapeles solo lleva los ids. */
export const CLIPBOARD_MIME = "application/x-jav-nodes";

/** Lo que se lee al pegar fuera de Jav (un chat, un agente): `Node ID: abc123`, uno por línea. */
export function nodeIdsText(ids: readonly string[]): string {
  return ids.map((id) => `Node ID: ${id}`).join("\n");
}

/** Ids de un texto `Node ID: …` (como lo escribe `nodeIdsText`); null si el texto es otra cosa. */
export function parseNodeIdsText(text: string): string[] | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const ids = lines.map((l) => /^Node ID: (\S+)$/.exec(l)?.[1]);
  return ids.length && ids.every((id) => id) ? (ids as string[]) : null;
}

export function parseClipboard(text: string): ClipboardPayload | null {
  try {
    const data = JSON.parse(text) as ClipboardPayload;
    return data?.kind === CLIPBOARD_MARK && Array.isArray(data.nodes) ? data : null;
  } catch {
    return null;
  }
}

/**
 * Ops para pegar nodos. Si el destino es libre (raíz, frame sin layout o grupo) se colocan
 * con un desplazamiento; si es un auto-layout se añaden al final y se quitan x/y.
 */
export function pasteOps(doc: JavDocument, payload: ClipboardPayload, parentId: string | null, offset = 24): Op[] {
  // `inst/slot` (spec 030): se pega en el slot; libre o en flujo según el frame slot expandido.
  const slotRef = parentId ? parseSlotRef(doc, parentId) : null;
  const parent = slotRef ? (findResolved(doc, parentId!) ?? slotRef.inst) : parentId ? locate(doc, parentId)?.node : null;
  if (parentId && !slotRef && parent?.type !== "frame" && parent?.type !== "group") throw new Error("solo se puede pegar dentro de un frame o un grupo");
  const free = !parent || (parent.layout ?? "none") === "none";
  const inComponent = !slotRef && !!parent && (!!parent.reusable || !!slotOwner(doc, parent.id));
  const copies = cloneDocumentData(payload.nodes), ids = new Map<string, string>(), taken = collectIds(doc);
  // Pegar solo conserva como componentes los estados interactivos; los demás pierden sus slots (#22).
  const keep = interactiveComponentIds(copies), demoted = new Set<string>();
  walk(copies, (n) => { if (n.reusable && !keep.has(n.id)) demoted.add(n.id); });
  clearSlotsOf(copies, demoted);
  let hasReferences = false;
  walk(copies, (n) => { if (n.prototype?.length || n.motion || n.importReceipt || n.devRequirements) hasReferences = true; });
  if (hasReferences) {
    walk(copies, (n) => { const old = n.id; n.id = newId(taken); ids.set(old, n.id); if (!keep.has(old)) delete n.reusable; });
    remapPrototype(copies, ids);
  remapMotion(copies, ids);
    // U10: las capas del recibo apuntan a las pegadas; las que no venían en la copia se descartan y siguen en `total`.
    walk(copies, (n) => { if (n.importReceipt) n.importReceipt = remapReceipt(n.importReceipt, ids); });
    // U11: los requisitos siguen a las capas pegadas; las ausentes quedan huérfanas a la vista.
    walk(copies, (n) => { if (n.devRequirements) n.devRequirements = remapRequirements(n.devRequirements, ids); });
  }
  return copies.map((n, i): Op => {
    const node = hasReferences ? n as unknown as Record<string, unknown> : withoutIds(n);
    // El slot lo decide el destino (spec 030): copiado de un slot y pegado en otro sitio no arrastra el suyo.
    delete node.slotOf;
    // Un slot solo vale dentro de un componente: pegado fuera, el hueco pasa a ser un frame normal.
    if (!inComponent) delete node.slot;
    if (free) {
      const b = payload.bounds[payload.nodes[i]!.id]?.inner ?? payload.bounds[payload.nodes[i]!.id];
      node.x = Math.round((n.x ?? b?.x ?? 0) + offset);
      node.y = Math.round((n.y ?? b?.y ?? 0) + offset);
    } else {
      // En el flujo del auto layout: sin x/y ni `absolute` (sin x/y quedaría fuera del flujo en 0,0).
      delete node.x;
      delete node.y;
      delete node.absolute;
    }
    return { op: "insert", parent: parentId, node };
  });
}

/** ¿Es un auto layout? (raíz, frame libre y grupo colocan con x/y). */
const isStack = (layout: ParentLayout): layout is Exclude<Layout, "none"> => layout === "horizontal" || layout === "vertical";

function siblingsOf(doc: JavDocument, ids: string[]) {
  if (ids.length === 0) throw new Error("no hay nada seleccionado");
  const located = ids.map((id) => {
    if (id.includes("/")) throw new Error("no se pueden agrupar elementos dentro de una instancia");
    const l = locate(doc, id);
    if (!l) throw new Error(`nodo "${id}" no existe`);
    return l;
  });
  // Contenido de un slot (spec 030 · D3): el contenedor de las ops es `inst/slot` y el de layout, el frame slot.
  const refs = located.map((l) => containerRefOf(doc, l.node.id));
  if (refs.some((r) => r !== refs[0])) {
    if (located.some((l) => l.parent?.type === "instance")) throw new Error(SAME_SLOT);
    throw new Error("para agrupar, los elementos deben tener el mismo padre");
  }
  const sorted = located.sort((a, b) => a.index - b.index);
  const container = refs[0];
  const inSlot = sorted[0].parent?.type === "instance";
  const parent = inSlot ? layoutParentOf(doc, sorted[0].node.id) : sorted[0].parent;
  /** Índice del primero en su contenedor: dentro del slot si es contenido. */
  const first = inSlot ? slotIndexOf(sorted[0]) : sorted[0].index;
  return { located: sorted, parent, container, first };
}

/** Motivo (y error) de una selección con capas de slots distintos. */
const SAME_SLOT = "Elige capas del mismo slot";

/** Posición de un nodo de contenido dentro de su slot (los hermanos con su mismo `slotOf`). */
function slotIndexOf(l: Located): number {
  return l.siblings.slice(0, l.index).filter((s) => s.slotOf === l.node.slotOf).length;
}

/** Dirección y gap que mejor describen cómo están colocadas las cajas. */
export function inferStack(boxes: Bounds[]): { layout: Exclude<Layout, "none">; gap: number; order: number[] } {
  const spread = (vals: number[]) => Math.max(...vals) - Math.min(...vals);
  const horizontal = spread(boxes.map((b) => b.x + b.w / 2)) > spread(boxes.map((b) => b.y + b.h / 2));
  const order = boxes.map((_, i) => i).sort((a, b) => (horizontal ? boxes[a].x - boxes[b].x : boxes[a].y - boxes[b].y));
  const gaps: number[] = [];
  for (let k = 1; k < order.length; k++) {
    const prev = boxes[order[k - 1]];
    const cur = boxes[order[k]];
    gaps.push(horizontal ? cur.x - (prev.x + prev.w) : cur.y - (prev.y + prev.h));
  }
  const gap = gaps.length ? Math.max(0, Math.round(gaps.reduce((a, b) => a + b, 0) / gaps.length)) : 0;
  return { layout: horizontal ? "horizontal" : "vertical", gap, order };
}

/** Qué crea «Agrupar» (spec 016 · D4): un `group`, un frame libre («Frame») o un frame con auto layout. */
export type GroupKind = "group" | "frame" | "autoLayout";

/**
 * Envuelve hermanos en un contenedor nuevo según `kind`:
 * - `"group"`: un `group` sin caja propia; los hijos llevan x/y relativos (caja sin girar − mínimo de la AABB) y
 *   un `fill` pasa al tamaño medido. Libre (x/y = AABB) si todos lo son; si no, entra en el flujo del auto layout.
 * - `"frame"`: un frame libre «Frame» del tamaño de la selección.
 * - `"autoLayout"`: un frame con auto layout deducido de la posición actual.
 * Acepta el booleano antiguo (`true` → `"autoLayout"`, `false` → `"frame"`) hasta que el editor use `GroupKind`.
 */
export function groupOps(doc: JavDocument, ids: string[], bounds: Record<string, Bounds>, kind: GroupKind | boolean): Op[] {
  const mode: GroupKind = kind === true ? "autoLayout" : kind === false ? "frame" : kind;
  const { located, parent, container, first } = siblingsOf(doc, ids);
  const parentLayout = parentLayoutOf(parent);
  // Libres = se colocan con x/y (`isFreeChild`): si todas lo son, el grupo también; en un auto layout, como `absolute`.
  const freeParent = located.every((l) => isFreeChild(l.node, parent));
  const absoluteGroup = freeParent && isStack(parentLayout);
  const boxes = located.map((l) => bounds[l.node.id] ?? { x: l.node.x ?? 0, y: l.node.y ?? 0, w: 0, h: 0 });
  const minX = Math.min(...boxes.map((b) => b.x));
  const minY = Math.min(...boxes.map((b) => b.y));
  const maxX = Math.max(...boxes.map((b) => b.x + b.w));
  const maxY = Math.max(...boxes.map((b) => b.y + b.h));
  // La caja del grupo envuelve lo visible (AABB); la x/y de cada hijo es la de su caja sin girar.
  const inners = located.map((l, i) => bounds[l.node.id]?.inner ?? boxes[i]);

  if (mode === "group") {
    const group: Record<string, unknown> = { type: "group", name: "Grupo" };
    if (freeParent) {
      group.x = Math.round(minX);
      group.y = Math.round(minY);
      if (absoluteGroup) group.absolute = true;
    }
    const ops: Op[] = [{ op: "insert", parent: container, index: first, node: group, as: "group" }];
    for (const l of located) ops.push({ op: "move", id: l.node.id, parent: "@group" });
    located.forEach((l, i) => {
      // Dentro de un grupo todo es libre: x/y relativos medidos y sin `absolute`; `fill` no tiene caja que llenar.
      const props: Record<string, unknown> = { x: Math.round(inners[i].x - minX), y: Math.round(inners[i].y - minY) };
      if (l.node.absolute !== undefined) props.absolute = null;
      if (l.node.width === "fill") props.width = Math.round(inners[i].w);
      if (l.node.height === "fill") props.height = Math.round(inners[i].h);
      ops.push({ op: "update", id: l.node.id, props });
    });
    return ops;
  }

  const autoLayout = mode === "autoLayout";
  const group: Record<string, unknown> = { type: "frame", name: autoLayout ? "Auto layout" : "Frame" };
  let order = located.map((_, i) => i);
  if (freeParent) {
    group.x = Math.round(minX);
    group.y = Math.round(minY);
    if (absoluteGroup) group.absolute = true;
  }
  if (autoLayout || !freeParent) {
    const stack = freeParent
      ? inferStack(boxes)
      : { layout: parentLayout as Exclude<Layout, "none">, gap: parent?.gap ?? 0, order };
    group.layout = stack.layout;
    if (stack.gap) group.gap = stack.gap;
    if (freeParent) order = stack.order;
  } else {
    group.width = Math.round(maxX - minX);
    group.height = Math.round(maxY - minY);
  }

  const ops: Op[] = [{ op: "insert", parent: container, index: first, node: group, as: "group" }];
  for (const i of order) ops.push({ op: "move", id: located[i].node.id, parent: "@group" });
  for (const i of order) {
    const l = located[i];
    const free = group.layout === undefined;
    const props: Record<string, unknown> = free
      ? { x: Math.round(inners[i].x - minX), y: Math.round(inners[i].y - minY) }
      : { x: null, y: null };
    // Dentro del grupo `absolute` ya no aplica (grupo libre) o lo sacaría del flujo (grupo con auto layout).
    if (l.node.absolute !== undefined) props.absolute = null;
    if (free || l.node.x !== undefined || l.node.y !== undefined || l.node.absolute !== undefined) {
      ops.push({ op: "update", id: l.node.id, props });
    }
  }
  return ops;
}

/** Caja `[0, máx]` de los hijos visibles con tamaño numérico (la que pinta CSS para un grupo); sin medidas del editor. */
function unionOf(children: JavNode[]): Bounds {
  let w = 0;
  let h = 0;
  for (const c of children) {
    if (c.visible === false) continue;
    if (typeof c.width === "number") w = Math.max(w, (c.x ?? 0) + c.width);
    if (typeof c.height === "number") h = Math.max(h, (c.y ?? 0) + c.height);
  }
  return { x: 0, y: 0, w, h };
}

/**
 * Saca los hijos de un frame o de un grupo a su padre (conservando su posición visual) y lo borra.
 * Si el frame está girado o volteado, compone su transformación con la de cada hijo (spec 013 · D9);
 * para un frame sin ancho/alto numéricos (hug, fill) o un grupo (sin tamaño propio) su caja se lee de `childBounds[id]`.
 */
export function ungroupOps(doc: JavDocument, id: string, childBounds: Record<string, Bounds>): Op[] {
  const found = locate(doc, id);
  if (!found) throw new Error(`nodo "${id}" no existe`);
  if (found.node.type !== "frame" && found.node.type !== "group") throw new Error("solo se pueden desagrupar frames y grupos");
  const children = found.node.children ?? [];
  // Contenido de un slot (spec 030): los hijos van a `inst/slot` y el padre de layout es el frame slot.
  const inSlot = found.parent?.type === "instance";
  const layoutParent = inSlot ? layoutParentOf(doc, id) : found.parent;
  const target = inSlot ? containerRefOf(doc, id) : (found.parent?.id ?? null);
  const at = inSlot ? slotIndexOf(found) : found.index;
  // Los hijos ocupan el sitio del frame: libres si él lo era (`isFreeChild`); en un auto layout, como `absolute`.
  const freeParent = isFreeChild(found.node, layoutParent);
  const parentLayout = parentLayoutOf(layoutParent);
  const absolute = freeParent && isStack(parentLayout) ? true : null;
  const fx = found.node.x ?? 0;
  const fy = found.node.y ?? 0;
  const frame = found.node;
  const turned = transformCss(frame) !== undefined;
  const ops: Op[] = [];
  children.forEach((c, k) => {
    ops.push({ op: "move", id: c.id, parent: target, index: at + 1 + k });
    // Frame girado o volteado: el hijo hereda la transformación compuesta (y `null` en lo que ya no trae).
    const turn: Record<string, unknown> = {};
    if (absolute || c.absolute !== undefined) turn.absolute = freeParent ? absolute : null;
    if (turned) {
      const composed = composeTransform(frame, c);
      for (const key of ["rotation", "flipX", "flipY"] as const) {
        if (composed[key] !== undefined) turn[key] = composed[key];
        else if (c[key] !== undefined) turn[key] = null;
      }
    }
    if (freeParent) {
      const measured = childBounds[c.id];
      const b = measured?.inner ?? measured ?? { x: c.x ?? 0, y: c.y ?? 0, w: 0, h: 0 };
      const local = (frame.layout ?? "none") === "none" ? { x: c.x ?? b.x, y: c.y ?? b.y } : b;
      if (!turned) {
        ops.push({ op: "update", id: c.id, props: { x: Math.round(fx + local.x), y: Math.round(fy + local.y), ...turn } });
      } else {
        // El centro visual del hijo no se mueve: centro' = centroFrame + Mf·(centroHijo − mitadFrame).
        const fb = childBounds[id]?.inner ?? childBounds[id] ?? (frame.type === "group" ? unionOf(children) : undefined);
        const fw = typeof frame.width === "number" ? frame.width : (fb?.w ?? 0);
        const fh = typeof frame.height === "number" ? frame.height : (fb?.h ?? 0);
        const cw = typeof c.width === "number" ? c.width : b.w;
        const ch = typeof c.height === "number" ? c.height : b.h;
        const d = apply(nodeMatrix(frame), { x: local.x + cw / 2 - fw / 2, y: local.y + ch / 2 - fh / 2 });
        const cx = fx + fw / 2 + d.x;
        const cy = fy + fh / 2 + d.y;
        ops.push({ op: "update", id: c.id, props: { x: Math.round(cx - cw / 2), y: Math.round(cy - ch / 2), ...turn } });
      }
    } else if (c.x !== undefined || c.y !== undefined) {
      ops.push({ op: "update", id: c.id, props: { x: null, y: null, ...turn } });
    } else if (Object.keys(turn).length) {
      ops.push({ op: "update", id: c.id, props: turn });
    }
  });
  ops.push({ op: "delete", id });
  return ops;
}

/** Índice destino para `move` cuando se suelta antes/después de un hermano. */
export function reorderIndex(siblings: JavNode[], movingId: string, targetIndex: number): number {
  const from = siblings.findIndex((s) => s.id === movingId);
  return from >= 0 && from < targetIndex ? targetIndex - 1 : targetIndex;
}

export type ArrangeMode = "front" | "forward" | "backward" | "back";

/**
 * Orden de apilado: lo último de la lista se pinta encima. Mueve la selección dentro de su padre
 * (cada grupo de hermanos por separado) y devuelve los `move` mínimos para llegar al orden final.
 */
export function arrangeOps(doc: JavDocument, ids: string[], mode: ArrangeMode): Op[] {
  // Por grupo de hermanos: el padre, o la raíz de la página si no tiene padre.
  const groups = new Map<string, { parent: string | null; siblings: JavNode[]; moving: Set<string> }>();
  for (const id of ids) {
    const found = locate(doc, id);
    if (!found) continue;
    // Contenido de un slot (spec 030 · D3): se ordena dentro del slot, con `parent: "inst/slot"`.
    const host = found.parent?.type === "instance" ? slotHostId(doc, id) : null;
    const key = host ? `slot:${host}` : found.parent ? `node:${found.parent.id}` : `page:${found.page.id}`;
    const siblings = host ? found.siblings.filter((s) => s.slotOf === found.node.slotOf) : found.siblings;
    const group = groups.get(key) ?? { parent: host ?? found.parent?.id ?? null, siblings, moving: new Set<string>() };
    group.moving.add(id);
    groups.set(key, group);
  }
  const ops: Op[] = [];
  for (const { parent, siblings, moving } of groups.values()) {
    const current = siblings.map((n) => n.id);
    let final: string[];
    if (mode === "front") final = [...current.filter((id) => !moving.has(id)), ...current.filter((id) => moving.has(id))];
    else if (mode === "back") final = [...current.filter((id) => moving.has(id)), ...current.filter((id) => !moving.has(id))];
    else {
      final = [...current];
      // Un paso: cada seleccionado salta al hermano no seleccionado de al lado (de lejos a cerca para no chocar).
      const order = mode === "forward" ? [...final.keys()].reverse() : [...final.keys()];
      for (const i of order) {
        const j = mode === "forward" ? i + 1 : i - 1;
        if (moving.has(final[i]!) && j >= 0 && j < final.length && !moving.has(final[j]!)) [final[i], final[j]] = [final[j]!, final[i]!];
      }
    }
    ops.push(...reorderOps(current, final, parent));
  }
  return ops;
}

/** Recolocar en orden ascendente: lo anterior ya está en su sitio, así el índice tras quitar el nodo es exacto. */
function reorderOps(current: readonly string[], final: readonly string[], parent: string | null): Op[] {
  const ops: Op[] = [];
  const work = [...current];
  for (let i = 0; i < final.length; i++) {
    if (work[i] === final[i]) continue;
    const id = final[i]!;
    work.splice(work.indexOf(id), 1);
    work.splice(i, 0, id);
    ops.push({ op: "move", id, parent, index: i });
  }
  return ops;
}

/**
 * Flecha sobre capas en el flujo de un auto layout: cambian de sitio con la hermana visible de al lado. Null si la
 * selección no está en un mismo flujo o la flecha no va en su dirección; vacío si ya están en el extremo.
 */
export function flowStepOps(doc: JavDocument, ids: readonly string[], dx: number, dy: number): Op[] | null {
  const located = ids.map((id) => (id.includes("/") ? null : locate(doc, id)));
  const first = located[0];
  if (!first?.parent || !located.every((l) => l && l.siblings === first.siblings && l.node.slotOf === first.node.slotOf && !l.node.absolute)) return null;
  const layout = layoutParentOf(doc, first.node.id)?.layout;
  if (layout !== (dx ? "horizontal" : "vertical")) return null;
  const host = first.parent.type === "instance" ? slotHostId(doc, first.node.id) : null;
  const siblings = host ? first.siblings.filter((s) => s.slotOf === first.node.slotOf) : first.siblings;
  const moving = new Set(ids);
  const seen = new Set(siblings.filter((n) => !n.absolute && n.visible !== false).map((n) => n.id));
  const current = siblings.map((n) => n.id);
  const final = [...current];
  const step = dx + dy > 0 ? 1 : -1;
  const order = step > 0 ? [...final.keys()].reverse() : [...final.keys()];
  for (const i of order) {
    const id = final[i]!;
    if (!moving.has(id)) continue;
    let j = i + step;
    // Las ocultas y las `absolute` no ocupan sitio: se saltan.
    while (final[j] !== undefined && !moving.has(final[j]!) && !seen.has(final[j]!)) j += step;
    if (final[j] === undefined || moving.has(final[j]!)) continue;
    final.splice(i, 1);
    final.splice(j, 0, id);
  }
  // Solo se mueven las elegidas y desde donde estaban: si otra persona se llevó una, el lote no la trae de vuelta.
  const parent = host ?? first.parent.id;
  const ops: Op[] = [];
  const work = [...current];
  final.forEach((id, i) => {
    if (!moving.has(id)) return;
    const from = work.indexOf(id);
    work.splice(from, 1);
    const at = i ? work.indexOf(final[i - 1]!) + 1 : 0;
    work.splice(at, 0, id);
    if (at !== from) ops.push({ op: "move", id, parent, index: at, expectedParent: parent, expectedPage: first.page.id });
  });
  return ops;
}

/** Desvincular una instancia: la sustituye por una copia normal del componente con sus cambios aplicados. */
export function detachOps(doc: JavDocument, id: string): Op[] {
  const inst = locate(doc, id)?.node;
  if (inst?.type !== "instance") throw new Error("solo se puede desvincular una instancia");
  const expanded = expandInstance(doc, inst);
  if (!expanded) throw new Error("el componente de esta instancia ya no existe");
  // Sin ids: el replace conserva el de la instancia y genera ids nuevos para los hijos. El contenido de sus
  // slots (spec 030 · D3) conserva sus ids reales; los huérfanos no se colocan y no pasan a la copia.
  const content = new Set<string>();
  walk(inst.children ?? [], (n) => {
    content.add(n.id);
  });
  // Una instancia que era a su vez componente lo sigue siendo: otras pueden depender de ella.
  return [{ op: "replace", id, node: { ...detachedCopy(expanded, content, null), ...(inst.reusable ? { reusable: true } : {}) } }];
}

/**
 * Como `withoutIds`, pero conserva los ids de `keep` (contenido de slots) y quita `slot` de todo el subárbol
 * (la copia ya no es un componente) y `slotOf` salvo en hijos directos de una instancia, que siguen en su slot.
 * También quita `variantSet`, `variant`, `componentProps`, `bind` y `propValues` (este último salvo en instancias).
 */
function detachedCopy(node: JavNode, keep: ReadonlySet<string>, parent: JavNode | null): Record<string, unknown> {
  // Spec 031 · D8: tampoco es ya variante, conjunto ni dueño de propiedades, y sus capas no se vinculan.
  const { id, children, reusable: _reusable, slot: _slot, slotOf, variantSet: _set, variant: _variant, componentProps: _props, bind: _bind, propValues, ...rest } = node;
  const out: Record<string, unknown> = { ...rest };
  // Lo expandido ya lleva sus valores pintados; solo una instancia real (contenido de un slot) los necesita.
  if (propValues !== undefined && node.type === "instance") out.propValues = propValues;
  if (keep.has(id)) out.id = id;
  if (slotOf !== undefined && parent?.type === "instance") out.slotOf = slotOf;
  if (children) out.children = children.map((c) => detachedCopy(c, keep, node));
  return out;
}

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type DistributeAxis = "h" | "v";

/**
 * Por qué una selección no se puede alinear, o null si se puede.
 * Regla: x/y son relativas al padre y un auto-layout las ignora, así que solo se
 * alinean nodos libres (`isFreeChild`: raíz, frame sin layout o `absolute` en un auto layout)
 * que compartan el mismo padre.
 * Los ids internos de instancias (`a/b`) se descartan antes de comprobar.
 */
export function alignBlocker(doc: JavDocument, ids: string[], locateNode: typeof locate = locate): string | null {
  const own = ids.filter((id) => !id.includes("/"));
  if (own.length < 2) return "Selecciona al menos dos capas que no estén dentro de una instancia";
  const located = own.map((id) => locateNode(doc, id));
  if (located.some((l) => !l)) return "Alguna capa seleccionada ya no existe";
  // Contenido de un slot (spec 030 · D4): mismo slot y libre según el frame slot expandido.
  const refs = located.map((l, i) => l!.parent?.type === "instance" ? containerRefOf(doc, own[i]!) : l!.parent?.id ?? null);
  if (refs.some((r) => r !== refs[0])) {
    return located.some((l) => l!.parent?.type === "instance") ? SAME_SLOT : "Para alinear, las capas deben tener el mismo padre";
  }
  const parent = located[0]!.parent?.type === "instance" ? layoutParentOf(doc, own[0]) : located[0]!.parent;
  if (located.some((l) => !isFreeChild(l!.node, parent))) return "Están en un auto layout: su posición la decide el layout";
  return null;
}

/**
 * Nodos alineables con su caja (medida si existe; si no, x/y/width/height numéricos).
 * Todo o nada: si a algún nodo le falta la medida y no tiene las cuatro props
 * numéricas ("fill", "hug", "$var"…), devuelve [] en vez de alinear con cajas falsas.
 */
function alignTargets(doc: JavDocument, ids: string[], bounds: Record<string, Bounds>) {
  if (alignBlocker(doc, ids)) return [];
  const items: { node: JavNode; box: Bounds }[] = [];
  for (const id of ids) {
    if (id.includes("/")) continue;
    const node = locate(doc, id)!.node;
    const box = bounds[id] ?? numericBox(doc, id);
    if (!box) return [];
    items.push({ node, box });
  }
  return items;
}

/** Caja de una capa sin medir, si sus cuatro props son números. */
export function numericBox(doc: JavDocument, id: string): Bounds | undefined {
  const { x, y, width, height } = (locate(doc, id)?.node ?? {}) as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
  return typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number" ? { x, y, w: width, h: height } : undefined;
}

/** Ops que llevan el borde de cada caja a `x`/`y` (unidades locales del padre); omite las que no cambian nada. */
function moveOps(moves: { node: JavNode; box: Bounds; x?: number; y?: number }[]): Op[] {
  const ops: Op[] = [];
  for (const m of moves) {
    const props: { x?: number; y?: number } = {};
    if (m.x !== undefined) {
      const x = Math.round((m.node.x ?? m.box.x) + (m.x - m.box.x));
      if (x !== m.node.x) props.x = x;
    }
    if (m.y !== undefined) {
      const y = Math.round((m.node.y ?? m.box.y) + (m.y - m.box.y));
      if (y !== m.node.y) props.y = y;
    }
    if (Object.keys(props).length) ops.push({ op: "update", id: m.node.id, props });
  }
  return ops;
}

/**
 * Alinea la selección al rectángulo que la envuelve. Devuelve [] si la selección
 * no es alineable (ver `alignBlocker`) o si ya está alineada.
 */
export function alignOps(doc: JavDocument, ids: string[], bounds: Record<string, Bounds>, mode: AlignMode): Op[] {
  const items = alignTargets(doc, ids, bounds);
  if (items.length < 2) return [];
  const x = Math.min(...items.map((i) => i.box.x));
  const y = Math.min(...items.map((i) => i.box.y));
  const w = Math.max(...items.map((i) => i.box.x + i.box.w)) - x;
  const h = Math.max(...items.map((i) => i.box.y + i.box.h)) - y;
  return moveOps(items.map((item) => ({ ...item, ...alignedTo({ x, y, w, h }, item.box, mode) })));
}

/** Dónde queda una caja alineada con otra: solo cambia el eje de `mode`. */
function alignedTo(outer: Bounds, box: Bounds, mode: AlignMode): { x?: number; y?: number } {
  switch (mode) {
    case "left":
      return { x: outer.x };
    case "hcenter":
      return { x: outer.x + outer.w / 2 - box.w / 2 };
    case "right":
      return { x: outer.x + outer.w - box.w };
    case "top":
      return { y: outer.y };
    case "vcenter":
      return { y: outer.y + outer.h / 2 - box.h / 2 };
    case "bottom":
      return { y: outer.y + outer.h - box.h };
  }
}

/** Alinea una sola capa libre con el frame que la contiene. `box`: su caja medida; sin ella, sus x/y/width/height numéricos. */
export function alignToParentOps(doc: JavDocument, id: string, box: Bounds | undefined, parent: { x?: number; y?: number; w: number; h: number }, mode: AlignMode): Op[] {
  const node = locate(doc, id)?.node;
  if (!node) return [];
  const { x, y, width, height } = node;
  const own = box ?? (typeof x === "number" && typeof y === "number" && typeof width === "number" && typeof height === "number" ? { x, y, w: width, h: height } : null);
  return own ? moveOps([{ node, box: own, ...alignedTo({ x: 0, y: 0, ...parent }, own, mode) }]) : [];
}

/**
 * Reparte la selección con el mismo espacio entre bordes a lo largo de un eje,
 * dentro del tramo que ya ocupa (el primero y el último no se mueven). Necesita
 * ≥ 3 nodos alineables; si no, devuelve [].
 */
export function distributeOps(doc: JavDocument, ids: string[], bounds: Record<string, Bounds>, axis: DistributeAxis): Op[] {
  const items = alignTargets(doc, ids, bounds);
  if (items.length < 3) return [];
  const start = (b: Bounds) => (axis === "h" ? b.x : b.y);
  const size = (b: Bounds) => (axis === "h" ? b.w : b.h);
  const sorted = [...items].sort((a, b) => start(a.box) - start(b.box) || size(a.box) - size(b.box));
  const first = start(sorted[0].box);
  const end = Math.max(...sorted.map((i) => start(i.box) + size(i.box)));
  const total = sorted.reduce((sum, i) => sum + size(i.box), 0);
  const gap = (end - first - total) / (sorted.length - 1);
  let cursor = first;
  return moveOps(
    sorted.map(({ node, box }) => {
      const at = cursor;
      cursor += size(box) + gap;
      return axis === "h" ? { node, box, x: at } : { node, box, y: at };
    }),
  );
}
