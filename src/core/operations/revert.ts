import type { JavDocument, JavNode, JavPage, ThemeAxis, Variable } from "../model/types.ts";
import { detachLostComments, type CommentThread } from "../model/comments.ts";
import { normalizeGroups } from "../model/group.ts";
import { JavValidationError, validateDocument } from "../model/schema.ts";
import { createDocumentDelta } from "./documentDelta.ts";

/**
 * Punto de control (spec 022 · D7): deshacer solo lo que hizo un agente durante un encargo.
 *
 * `recordCommit` guarda, por unidad tocada (nodo, variable, eje de tema, página), su valor **base**
 * (antes del primer commit del agente que la tocó; `null` = no existía) y el **último valor del
 * agente** (tras su último commit; `null` = la borró). Sin instantáneas completas: la memoria crece
 * con lo tocado. `planRevert` restaura la base de cada unidad cuyo valor actual sigue siendo el
 * último del agente y deja como conflicto lo que cambió alguien después.
 */

/** Unidades máximas por punto de control: más → `tooBig` (deshacer con ⌘Z). */
export const MAX_REVERT_UNITS = 5000;

export type NodeProps = Omit<JavNode, "children">;
export type PageProps = Omit<JavPage, "children">;

export interface NodeState {
  /** Props sin `children`. */
  props: NodeProps;
  /** El nodo tenía lista de hijos (aunque vacía): al reinsertarlo se recrea. */
  hasChildren: boolean;
  page: string;
  /** `null` = raíz de la página. */
  parent: string | null;
  /** Índice entre sus hermanos en ese momento (solo para reinsertar; no cuenta como conflicto). */
  index: number;
}
export interface PageState {
  props: PageProps;
  index: number;
}
export interface AxisState {
  axis: ThemeAxis;
  index: number;
}
export interface UnitValues<T> {
  base: T | null;
  last: T | null;
  /** El agente la cambió de sitio u orden (no basta comparar índices: los desplazan los hermanos). */
  moved?: true;
  /** Another actor changed this conversation between this agent's commits. */
  interleaved?: true;
}

interface BrandState {
  variables: Record<string, Variable>;
  mode: AxisState | null;
}

export interface RevertRecord {
  /** Los equipos conservan el orden humano posterior incluso si solo cambió el índice. */
  guardOrder?: true;
  orders?: Map<string, string[]>;
  /** Whole-guide guard; individual variables still carry their original values for restoration. */
  brand?: { last: BrandState; interleaved?: true };
  comments: Map<string, UnitValues<CommentThread>>;
  nodes: Map<string, UnitValues<NodeState>>;
  /** Por nombre de variable. */
  variables: Map<string, UnitValues<Variable>>;
  /** Por id de eje (la clave estable de `themes` en los parches). */
  themes: Map<string, UnitValues<AxisState>>;
  pages: Map<string, UnitValues<PageState>>;
  /** Pasó de MAX_REVERT_UNITS: se vacía y deja de registrar. */
  tooBig: boolean;
}

export type RevertKind = "node" | "variable" | "theme" | "page" | "comment";
/**
 * - `changed`: su valor actual no es el último del agente (la cambió la persona, otro agente u otro
 *   encargo; quién, lo sabe quien registra las firmas).
 * - `foreign`: creada por el agente pero dentro quedan capas que no son suyas o están en conflicto.
 * - `missing-parent`: su contenedor (o su página) ya no existe y no vuelve en este deshacer.
 * - `in-use`: componente creado por el agente que sigue usando una instancia que se queda.
 */
export type ConflictReason = "changed" | "foreign" | "missing-parent" | "in-use";
export interface Conflict {
  kind: RevertKind;
  /** Id del nodo o la página, nombre de la variable o id del eje. */
  id: string;
  name: string;
  reason: ConflictReason;
}
export interface RevertPlan {
  doc: JavDocument;
  /** Claves deshechas: id de nodo, `$variable`, `theme:<id>`, `page:<id>`. */
  reverted: string[];
  conflicts: Conflict[];
}

export const REVERT_INVALID_MESSAGE = "No se pudo deshacer: el resultado no sería un documento válido";

export function createRevertRecord(): RevertRecord {
  return { comments: new Map(), nodes: new Map(), variables: new Map(), themes: new Map(), pages: new Map(), tooBig: false };
}

/** Unidades registradas (para el tope). */
export function recordSize(rec: RevertRecord): number {
  return rec.nodes.size + rec.variables.size + rec.themes.size + rec.pages.size + rec.comments.size;
}

/** Unidades que de verdad cambiaron (base ≠ último valor): lo que muestra «Nova cambió N capas». */
export function changedUnits(rec: RevertRecord): number {
  if (rec.tooBig) return 0;
  let n = 0;
  for (const u of rec.nodes.values()) if (!unchanged(u, sameNode)) n++;
  for (const u of rec.pages.values()) if (!unchanged(u, samePage)) n++;
  for (const u of rec.variables.values()) if (!same(u.base, u.last)) n++;
  for (const u of rec.themes.values()) if (!unchanged(u, sameAxis)) n++;
  for (const u of rec.comments.values()) if (!same(u.base, u.last)) n++;
  return n;
}

type Rec = Record<string, unknown>;
const isObject = (v: unknown): v is Rec => v !== null && typeof v === "object" && !Array.isArray(v);

/** Igualdad profunda de datos JSON; una clave con `undefined` cuenta como ausente. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]));
  }
  if (!isObject(a) || !isObject(b)) return false;
  for (const key of Object.keys(a)) if (!same(a[key], Object.hasOwn(b, key) ? b[key] : undefined)) return false;
  for (const key of Object.keys(b)) if (!Object.hasOwn(a, key) && b[key] !== undefined) return false;
  return true;
}

/** Igualdad de datos del registro, para resúmenes que no deben copiar valores (`revertSummary.ts`). */
export const sameRecordValue = same;

/** Misma capa a efectos de conflicto: props y padre (la página solo en la raíz); el índice no cuenta. */
function sameNode(a: NodeState | null, b: NodeState | null): boolean {
  if (!a || !b) return a === b;
  return a.parent === b.parent && (a.parent !== null || a.page === b.page) && same(a.props, b.props);
}
const samePage = (a: PageState | null, b: PageState | null) => (!a || !b ? a === b : same(a.props, b.props));
const sameAxis = (a: AxisState | null, b: AxisState | null) => (!a || !b ? a === b : same(a.axis, b.axis));
/** Base y último valor iguales: el agente la dejó como estaba (también tras su propio ⌘Z). */
function unchanged<T extends { index: number; page?: string }>(u: UnitValues<T>, eq: (a: T | null, b: T | null) => boolean): boolean {
  if (!eq(u.base, u.last)) return false;
  if (!u.base || !u.last) return true;
  return u.base.page === u.last.page && (!u.moved || u.base.index === u.last.index);
}
/** Hay que recolocarla: cambió de padre/página o el agente la reordenó. */
function relocated<T extends { index: number; page?: string; parent?: string | null }>(u: UnitValues<T>): boolean {
  const { base, last } = u;
  if (!base || !last) return false;
  return base.parent !== last.parent || base.page !== last.page || (u.moved === true && base.index !== last.index);
}

interface Placed {
  node: JavNode;
  page: string;
  parent: string | null;
  index: number;
}

function placeIndex(doc: JavDocument): Map<string, Placed> {
  const out = new Map<string, Placed>();
  const visit = (list: JavNode[], page: string, parent: string | null) => {
    for (let index = 0; index < list.length; index++) {
      const node = list[index]!;
      out.set(node.id, { node, page, parent, index });
      if (node.children) visit(node.children, page, node.id);
    }
  };
  for (const page of doc.pages) visit(page.children, page.id, null);
  return out;
}

function nodeState(p: Placed | undefined): NodeState | null {
  if (!p) return null;
  const { children, ...props } = p.node;
  return { props, hasChildren: children !== undefined, page: p.page, parent: p.parent, index: p.index };
}

function pageState(doc: JavDocument, id: string): PageState | null {
  const index = doc.pages.findIndex((p) => p.id === id);
  if (index < 0) return null;
  const { children: _, ...props } = doc.pages[index]!;
  return { props, index };
}

function axisState(doc: JavDocument, id: string): AxisState | null {
  const index = (doc.themes ?? []).findIndex((a) => a.id === id);
  return index < 0 ? null : { axis: doc.themes![index]!, index };
}

const isBrandVariable = (name: string) => name.startsWith("brand.guide.") || name.startsWith("style.");
const hasBrandGuide = (doc: JavDocument) => Object.keys(doc.variables).some(name => name.startsWith("brand.guide."));
function brandState(doc: JavDocument): BrandState {
  return { variables: Object.fromEntries(Object.entries(doc.variables).filter(([name]) => isBrandVariable(name))), mode: axisState(doc, "modo") };
}

/**
 * Ids que entran, salen o cambian de orden en una lista. El orden se compara con la subsecuencia
 * creciente más larga: solo cuentan los que de verdad se movieron, no los hermanos desplazados.
 */
function listChanges(before: readonly string[], after: readonly string[], out: Set<string>) {
  const inBefore = new Set(before);
  const inAfter = new Set(after);
  for (const id of before) if (!inAfter.has(id)) out.add(id);
  for (const id of after) if (!inBefore.has(id)) out.add(id);
  const pos = new Map<string, number>();
  before.forEach((id, i) => pos.set(id, i));
  const common = after.filter((id) => pos.has(id));
  const seq = common.map((id) => pos.get(id)!);
  // LIS O(k log k) con reconstrucción.
  const tails: number[] = [];
  const prevOf = new Array<number>(seq.length).fill(-1);
  for (let i = 0; i < seq.length; i++) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (seq[tails[mid]!]! < seq[i]!) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) prevOf[i] = tails[lo - 1]!;
    tails[lo] = i;
  }
  const keep = new Set<number>();
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prevOf[i]!) keep.add(i);
  common.forEach((id, i) => {
    if (!keep.has(i)) out.add(id);
  });
}

const ids = (list: readonly { id: string }[] | undefined) => (list ?? []).map((n) => n.id);

function touch<T>(map: Map<string, UnitValues<T>>, key: string, base: () => T | null, last: T | null, moved: boolean) {
  let unit = map.get(key);
  if (unit) unit.last = last;
  else map.set(key, (unit = { base: base(), last }));
  if (moved) unit.moved = true;
}

/**
 * Registra un commit del agente (`prev` → `next`, también un `travel` de su propio ⌘Z). Muta `rec`.
 * Solo se llama para firmas con punto abierto.
 */
export function recordCommit(rec: RevertRecord, prev: JavDocument, next: JavDocument): RevertRecord {
  if (rec.tooBig || prev === next) return rec;
  const delta = createDocumentDelta(prev, next);
  const touchedNodes = new Set<string>(delta.removed);
  /** Entraron, salieron o se reordenaron en alguna lista de hijos. */
  const movedNodes = new Set<string>();
  const movedPages = new Set<string>();
  const movedAxes = new Set<string>();
  let before: Map<string, Placed> | undefined;
  let after: Map<string, Placed> | undefined;
  const prevIdx = () => (before ??= placeIndex(prev));
  const nextIdx = () => (after ??= placeIndex(next));

  for (const { id, changes } of delta.nodes) {
    if (changes.some((c) => c.path[0] !== "children")) touchedNodes.add(id);
    if (changes.some((c) => c.path[0] === "children")) {
      listChanges(ids(prevIdx().get(id)?.node.children), ids(nextIdx().get(id)?.node.children), movedNodes);
    }
  }

  const touchedPages = new Set<string>();
  const touchedVars = new Set<string>();
  const touchedAxes = new Set<string>();
  for (const change of delta.root) {
    const [head, key] = change.path;
    if (head === "pages") {
      const prevPages = new Map(prev.pages.map((p) => [p.id, p]));
      const nextPages = new Map(next.pages.map((p) => [p.id, p]));
      listChanges(ids(prev.pages), ids(next.pages), movedPages);
      for (const [id, page] of nextPages) {
        const old = prevPages.get(id);
        if (!old) continue;
        const { children: a, ...pa } = old;
        const { children: b, ...pb } = page;
        if (!same(pa, pb)) touchedPages.add(id);
        listChanges(ids(a), ids(b), movedNodes);
      }
      // Raíces de páginas creadas o borradas.
      for (const [id, page] of nextPages) if (!prevPages.has(id)) for (const n of page.children) movedNodes.add(n.id);
      for (const [id, page] of prevPages) if (!nextPages.has(id)) for (const n of page.children) movedNodes.add(n.id);
    } else if (head === "variables") {
      if (key !== undefined) touchedVars.add(key);
      else {
        for (const name of new Set([...Object.keys(prev.variables ?? {}), ...Object.keys(next.variables ?? {})])) {
          if (!same(prev.variables?.[name], next.variables?.[name])) touchedVars.add(name);
        }
      }
    } else if (head === "themes") {
      const a = prev.themes ?? [];
      const b = next.themes ?? [];
      listChanges(ids(a), ids(b), movedAxes);
      for (const axis of b) {
        const old = a.find((x) => x.id === axis.id);
        if (old && !same(old, axis)) touchedAxes.add(axis.id);
      }
    }
  }

  for (const id of movedNodes) touchedNodes.add(id);
  for (const id of movedPages) touchedPages.add(id);
  for (const id of movedAxes) touchedAxes.add(id);
  for (const id of touchedNodes) touch(rec.nodes, id, () => nodeState(prevIdx().get(id)), nodeState(nextIdx().get(id)), movedNodes.has(id));
  if (rec.guardOrder) {
    rec.orders ??= new Map();
    for (const id of movedNodes) {
      const placed = nextIdx().get(id);
      if (!placed) continue;
      const key = placed.parent === null ? `page:${placed.page}` : `node:${placed.parent}`;
      const siblings = placed.parent === null ? next.pages.find(page => page.id === placed.page)?.children : nextIdx().get(placed.parent)?.node.children;
      rec.orders.set(key, ids(siblings));
    }
  }
  for (const id of touchedPages) touch(rec.pages, id, () => pageState(prev, id), pageState(next, id), movedPages.has(id));
  if ((rec.brand || hasBrandGuide(prev) || hasBrandGuide(next)) && ([...touchedVars].some(isBrandVariable) || touchedAxes.has("modo"))) {
    const interleaved = rec.brand
      ? rec.brand.interleaved || !same(rec.brand.last, brandState(prev))
      : [...rec.variables].some(([name, unit]) => isBrandVariable(name) && !same(unit.last, prev.variables[name] ?? null));
    rec.brand = { last: brandState(next), ...(interleaved ? { interleaved: true } : {}) };
  }
  for (const name of touchedVars) {
    const value = (doc: JavDocument) => (Object.hasOwn(doc.variables ?? {}, name) ? doc.variables[name]! : null);
    touch(rec.variables, name, () => value(prev), value(next), false);
  }
  for (const id of touchedAxes) touch(rec.themes, id, () => axisState(prev, id), axisState(next, id), movedAxes.has(id));
  const beforeComments = new Map((prev.comments ?? []).map(comment => [comment.id, comment]));
  const afterComments = new Map((next.comments ?? []).map(comment => [comment.id, comment]));
  for (const id of new Set([...beforeComments.keys(), ...afterComments.keys()])) {
    const beforeComment = beforeComments.get(id) ?? null, afterComment = afterComments.get(id) ?? null;
    if (!same(beforeComment, afterComment)) {
      const previous = rec.comments.get(id);
      if (previous && !same(previous.last, beforeComment)) previous.interleaved = true;
      touch(rec.comments, id, () => beforeComment, afterComment, false);
    }
  }

  if (recordSize(rec) > MAX_REVERT_UNITS) {
    rec.tooBig = true;
    rec.nodes.clear();
    rec.variables.clear();
    rec.themes.clear();
    rec.pages.clear();
    rec.comments.clear();
    rec.orders?.clear();
    delete rec.brand;
  }
  return rec;
}

interface Slot {
  props: NodeProps;
  children: string[] | null;
  parent: string | null;
  page: string;
}
interface PageSlot {
  props: PageProps;
  children: string[];
}

type NodePlan =
  | { kind: "delete" }
  | { kind: "reinsert"; base: NodeState }
  /** `move`: vuelve a su padre/índice de antes. */
  | { kind: "restore"; base: NodeState; move: boolean };
type PagePlan = { kind: "delete" } | { kind: "reinsert"; base: PageState } | { kind: "restore"; base: PageState; move: boolean };

/** Plan puro del deshacer: no muta `rec` ni `current`. Lanza JavValidationError si el resultado no vale. */
export function planRevert(rec: RevertRecord, current: JavDocument): RevertPlan {
  if (rec.tooBig) throw new JavValidationError("Este encargo cambió demasiadas capas para deshacerlo de golpe; usa ⌘Z");
  const conflicts: Conflict[] = [];
  const reverted: string[] = [];

  // Modelo mutable del documento actual (ids → ranuras).
  const slots = new Map<string, Slot>();
  const pageSlots = new Map<string, PageSlot>();
  const pageOrder: string[] = [];
  const fill = (list: JavNode[], page: string, parent: string | null): string[] =>
    list.map((node) => {
      const { children, ...props } = node;
      const slot: Slot = { props, children: null, parent, page };
      slots.set(node.id, slot);
      if (children) slot.children = fill(children, page, node.id);
      return node.id;
    });
  for (const page of current.pages) {
    const { children, ...props } = page;
    pageSlots.set(page.id, { props, children: fill(children, page.id, null) });
    pageOrder.push(page.id);
  }
  const currentNode = (id: string): NodeState | null => {
    const slot = slots.get(id);
    if (!slot) return null;
    const siblings = slot.parent === null ? pageSlots.get(slot.page)!.children : slots.get(slot.parent)!.children!;
    return { props: slot.props, hasChildren: slot.children !== null, page: slot.page, parent: slot.parent, index: siblings.indexOf(id) };
  };
  const nodeName = (id: string, s: NodeState | null) => (typeof s?.props.name === "string" && s.props.name) || id;
  const orderConflicts = new Map<string, boolean>();
  const orderChanged = (state: NodeState) => {
    const key = state.parent === null ? `page:${state.page}` : `node:${state.parent}`;
    if (orderConflicts.has(key)) return orderConflicts.get(key)!;
    const last = rec.orders?.get(key);
    const current = state.parent === null ? pageSlots.get(state.page)?.children : slots.get(state.parent)?.children;
    const known = new Set(last), present = new Set(current ?? []);
    const changed = !!last && !!current && !same(last.filter(id => present.has(id)), current.filter(id => known.has(id)));
    orderConflicts.set(key, changed);
    return changed;
  };

  // 1 · Decisión inicial por unidad.
  const nodePlans = new Map<string, NodePlan>();
  for (const [id, u] of rec.nodes) {
    if (unchanged(u, sameNode)) continue;
    const cur = currentNode(id);
    if (u.interleaved || !sameNode(cur, u.last) || (rec.guardOrder && u.moved && cur && u.last && (cur.index !== u.last.index || orderChanged(u.last)))) {
      conflicts.push({ kind: "node", id, name: nodeName(id, cur ?? u.last ?? u.base), reason: "changed" });
      continue;
    }
    if (!u.base) nodePlans.set(id, { kind: "delete" });
    else if (!u.last) nodePlans.set(id, { kind: "reinsert", base: u.base });
    else {
      nodePlans.set(id, { kind: "restore", base: u.base, move: relocated(u) });
    }
  }
  const pagePlans = new Map<string, PagePlan>();
  for (const [id, u] of rec.pages) {
    if (unchanged(u, samePage)) continue;
    const cur = pageState(current, id);
    if (u.interleaved || !samePage(cur, u.last)) {
      conflicts.push({ kind: "page", id, name: (cur ?? u.last ?? u.base)!.props.name, reason: "changed" });
      continue;
    }
    if (!u.base) pagePlans.set(id, { kind: "delete" });
    else if (!u.last) pagePlans.set(id, { kind: "reinsert", base: u.base });
    else pagePlans.set(id, { kind: "restore", base: u.base, move: relocated(u) });
  }

  // 2 · Punto fijo: lo que no puede deshacerse pasa a conflicto y puede arrastrar a otros.
  const conflict = (id: string, reason: ConflictReason) => {
    const u = rec.nodes.get(id)!;
    nodePlans.delete(id);
    conflicts.push({ kind: "node", id, name: nodeName(id, currentNode(id) ?? u.last ?? u.base), reason });
  };
  const target = (plan: NodePlan): { parent: string | null; page: string } | null =>
    plan.kind === "reinsert" || (plan.kind === "restore" && plan.move) ? { parent: plan.base.parent, page: plan.base.page } : null;
  for (let changed = true; changed; ) {
    changed = false;
    const pageExists = (id: string) => {
      const plan = pagePlans.get(id);
      return plan ? plan.kind !== "delete" : pageSlots.has(id);
    };
    const nodeExists = (id: string) => {
      const plan = nodePlans.get(id);
      return plan ? plan.kind !== "delete" : slots.has(id);
    };
    // Hijos finales de cada contenedor que se borraría: los actuales que no se van + los que llegan.
    const incoming = new Map<string, string[]>();
    for (const [id, plan] of nodePlans) {
      const to = target(plan);
      if (!to) continue;
      const key = to.parent ?? `page:${to.page}`;
      (incoming.get(key) ?? incoming.set(key, []).get(key)!).push(id);
    }
    const stays = (child: string, container: string | null, page: string) => {
      const plan = nodePlans.get(child);
      if (!plan) return true;
      if (plan.kind === "delete") return false;
      const to = target(plan);
      return !to || (to.parent === container && (container !== null || to.page === page));
    };
    // Instancias que quedan: sus componentes no se pueden borrar.
    const used = new Set<string>();
    for (const [id, slot] of slots) {
      if (nodePlans.get(id)?.kind === "delete") continue;
      if (slot.props.type === "instance" && typeof slot.props.ref === "string") used.add(slot.props.ref);
    }
    for (const plan of nodePlans.values()) {
      if (plan.kind === "reinsert" && plan.base.props.type === "instance" && typeof plan.base.props.ref === "string") used.add(plan.base.props.ref);
    }

    // Primero los borrados (hasta que no cambien); luego los contenedores que faltan.
    for (const [id, plan] of [...pagePlans]) {
      if (plan.kind !== "delete") continue;
      const kids = pageSlots.get(id)!.children;
      if (kids.some((c) => stays(c, null, id)) || incoming.get(`page:${id}`)?.length) {
        pagePlans.delete(id);
        conflicts.push({ kind: "page", id, name: pageSlots.get(id)!.props.name, reason: "foreign" });
        changed = true;
      }
    }
    for (const [id, plan] of [...nodePlans]) {
      if (plan.kind !== "delete") continue;
      const kids = slots.get(id)!.children ?? [];
      if (kids.some((c) => stays(c, id, "")) || incoming.get(id)?.length) {
        conflict(id, "foreign");
        changed = true;
      } else if (used.has(id)) {
        conflict(id, "in-use");
        changed = true;
      }
    }
    if (changed) continue;
    for (const [id, plan] of [...nodePlans]) {
      const to = target(plan);
      if (to && !(to.parent === null ? pageExists(to.page) : nodeExists(to.parent))) {
        conflict(id, "missing-parent");
        changed = true;
      }
    }
  }

  // 3 · Aplicar sobre el modelo. Borrar (hijos y padres a la vez: todos los de un subárbol se borran).
  const detach = (id: string) => {
    const slot = slots.get(id)!;
    const list = slot.parent === null ? pageSlots.get(slot.page)!.children : slots.get(slot.parent)!.children!;
    const at = list.indexOf(id);
    if (at >= 0) list.splice(at, 1);
  };
  for (const [id, plan] of nodePlans) if (plan.kind === "delete" || (plan.kind === "restore" && plan.move)) detach(id);
  for (const [id, plan] of nodePlans) if (plan.kind === "delete") slots.delete(id);
  for (const [id, plan] of pagePlans) {
    if (plan.kind !== "delete") continue;
    pageSlots.delete(id);
    pageOrder.splice(pageOrder.indexOf(id), 1);
  }
  // Páginas: reinsertar y recolocar en orden de índice base.
  const pageMoves = [...pagePlans].filter(([, p]) => p.kind === "reinsert" || (p.kind === "restore" && p.move));
  for (const [id, plan] of pagePlans) {
    if (plan.kind === "restore") {
      pageSlots.get(id)!.props = plan.base.props;
      if (plan.move) pageOrder.splice(pageOrder.indexOf(id), 1);
    } else if (plan.kind === "reinsert") pageSlots.set(id, { props: plan.base.props, children: [] });
  }
  pageMoves.sort((a, b) => baseIndex(a[1]) - baseIndex(b[1]));
  for (const [id, plan] of pageMoves) pageOrder.splice(Math.min(baseIndex(plan), pageOrder.length), 0, id);

  // Nodos: props, sacar los que se recolocan e insertar padres antes que hijos.
  const inserts: [string, NodeState][] = [];
  for (const [id, plan] of nodePlans) {
    if (plan.kind === "restore") {
      slots.get(id)!.props = plan.base.props;
      if (plan.move) inserts.push([id, plan.base]);
    } else if (plan.kind === "reinsert") inserts.push([id, plan.base]);
  }
  inserts.sort((a, b) => a[1].index - b[1].index);
  let pending = inserts;
  while (pending.length) {
    const later: typeof pending = [];
    for (const [id, base] of pending) {
      const list = base.parent === null ? pageSlots.get(base.page)?.children : slots.get(base.parent)?.children ?? undefined;
      const parentSlot = base.parent === null ? undefined : slots.get(base.parent);
      if (base.parent === null ? !list : !parentSlot) {
        later.push([id, base]);
        continue;
      }
      const into = list ?? (parentSlot!.children = []);
      const slot = slots.get(id);
      const page = parentSlot ? parentSlot.page : base.page;
      if (slot) {
        slot.parent = base.parent;
        slot.page = page;
      } else slots.set(id, { props: base.props, children: base.hasChildren ? [] : null, parent: base.parent, page });
      into.splice(Math.min(base.index, into.length), 0, id);
    }
    if (later.length === pending.length) throw new JavValidationError(REVERT_INVALID_MESSAGE);
    pending = later;
  }
  for (const [id] of nodePlans) reverted.push(id);
  for (const [id] of pagePlans) reverted.push(`page:${id}`);

  // Variables y ejes: por clave.
  const variables: Record<string, Variable> = { ...current.variables };
  const brandConflict = !!rec.brand && (rec.brand.interleaved === true || !same(rec.brand.last, brandState(current)));
  for (const [name, u] of rec.variables) {
    if (same(u.base, u.last)) continue;
    const cur = Object.hasOwn(variables, name) ? variables[name]! : null;
    if (u.interleaved || (brandConflict && isBrandVariable(name)) || !same(cur, u.last)) {
      conflicts.push({ kind: "variable", id: name, name, reason: "changed" });
      continue;
    }
    if (u.base) variables[name] = u.base;
    else delete variables[name];
    reverted.push(`$${name}`);
  }
  const axes = [...(current.themes ?? [])];
  const axisMoves: AxisState[] = [];
  for (const [id, u] of rec.themes) {
    if (unchanged(u, sameAxis)) continue;
    const cur = axisState(current, id);
    if (u.interleaved || (brandConflict && id === "modo") || !sameAxis(cur, u.last)) {
      conflicts.push({ kind: "theme", id, name: (cur ?? u.last ?? u.base)!.axis.name, reason: "changed" });
      continue;
    }
    const at = axes.findIndex((a) => a.id === id);
    if (u.base && u.last && !relocated(u)) axes[at] = u.base.axis;
    else {
      if (at >= 0) axes.splice(at, 1);
      if (u.base) axisMoves.push(u.base);
    }
    reverted.push(`theme:${id}`);
  }
  axisMoves.sort((a, b) => a.index - b.index);
  for (const s of axisMoves) axes.splice(Math.min(s.index, axes.length), 0, s.axis);

  const comments = new Map((current.comments ?? []).map(comment => [comment.id, comment]));
  const conflictingNodes = new Set(conflicts.filter(c => c.kind === "node").map(c => c.id));
  const conflictingPages = new Set(conflicts.filter(c => c.kind === "page").map(c => c.id));
  for (const [id, unit] of rec.comments) {
    if (same(unit.base, unit.last)) continue;
    const currentComment = comments.get(id) ?? null;
    const anchor = unit.base?.anchor;
    const lostAnchor = anchor && !anchor.orphaned && unit.last?.anchor.orphaned && (anchor.kind === "node" ? conflictingNodes.has(anchor.nodeId) : conflictingPages.has(anchor.pageId));
    if (unit.interleaved || lostAnchor || !same(currentComment, unit.last)) {
      conflicts.push({ kind: "comment", id, name: (currentComment ?? unit.last ?? unit.base)?.messages[0]?.body.slice(0, 64) ?? id, reason: "changed" });
      continue;
    }
    if (unit.base) comments.set(id, unit.base);
    else comments.delete(id);
    reverted.push(`comment:${id}`);
  }

  if (!reverted.length) return { doc: current, reverted, conflicts };

  // 4 · Reconstruir, normalizar grupos y validar: todo o nada.
  const build = (id: string): JavNode => {
    const slot = slots.get(id)!;
    return { ...slot.props, ...(slot.children ? { children: slot.children.map(build) } : {}) } as JavNode;
  };
  const doc: JavDocument = {
    ...current,
    variables,
    pages: pageOrder.map((id) => {
      const page = pageSlots.get(id)!;
      return { ...page.props, children: page.children.map(build) };
    }),
    meta: { ...current.meta, updatedAt: new Date().toISOString() },
  };
  if (axes.length || current.themes) doc.themes = axes;
  if (comments.size || current.comments) doc.comments = [...comments.values()].map(comment => ({ ...comment, anchor: { ...comment.anchor } }));
  try {
    normalizeGroups(doc, new Set(), []);
    detachLostComments(doc);
    validateDocument(doc);
  } catch (err) {
    if (err instanceof JavValidationError) throw new JavValidationError(REVERT_INVALID_MESSAGE);
    throw err;
  }
  // Instancias que vuelven o cambian: su componente tiene que existir.
  const reusable = new Set<string>();
  for (const [id, slot] of slots) if (slot.props.reusable) reusable.add(id);
  for (const [id, plan] of nodePlans) {
    if (plan.kind === "delete") continue;
    const props = slots.get(id)?.props;
    if (props?.type === "instance" && typeof props.ref === "string" && !reusable.has(props.ref)) {
      throw new JavValidationError(REVERT_INVALID_MESSAGE);
    }
  }
  return { doc, reverted, conflicts };
}

const baseIndex = (plan: PagePlan) => (plan.kind === "delete" ? 0 : plan.base.index);
