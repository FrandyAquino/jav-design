import { overflowOf } from "../../../core/model/overflow.ts";
import { shadowsOf, strokesOf } from "../../../core/model/paints.ts";
import { rotatedAabb } from "../../../core/model/transform.ts";
import { treeIndex } from "../../../core/model/treeIndex.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import type { WorldBox } from "../../lib/canvasMount.ts";

/**
 * Culling del lienzo (Sprint 7 · requisito 8). Puro: qué raíces de la página se montan. Una raíz solo se desmonta
 * si se sabe dónde pinta (caja de pintura conservadora: medida en el DOM con sus descendientes y efectos, o del
 * modelo cuando la geometría es exacta) y esa caja queda fuera de la vista ampliada. Lo desconocido se monta.
 */

export type { WorldBox };

/** Caja de pintura de una raíz; `empty` = no pinta (oculta o sin tamaño ni efectos). */
export type PaintBounds = WorldBox | "empty";

/** Margen de la vista, en fracción del viewport: se monta dentro de INNER y se desmonta fuera de OUTER. */
export const INNER_MARGIN = 0.5;
export const OUTER_MARGIN = 1;
/** Holgura fija (px de canvas) sobre toda caja: antialias, subpíxeles y tinta de glifos. */
export const SAFETY = 4;

export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

/** Vista en unidades del mundo, ampliada `margin` veces el viewport por cada lado. */
export function viewBox(camera: Camera, width: number, height: number, margin: number): WorldBox {
  const z = camera.zoom > 0 && Number.isFinite(camera.zoom) ? camera.zoom : 1;
  const w = width / z;
  const h = height / z;
  // `+ 0` normaliza -0 (cámara en el origen).
  return { x: -camera.x / z - w * margin + 0, y: -camera.y / z - h * margin + 0, w: w * (1 + 2 * margin), h: h * (1 + 2 * margin) };
}

export const intersects = (a: WorldBox, b: WorldBox): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

export function union(a: WorldBox | null, b: WorldBox): WorldBox {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

export const grow = (b: WorldBox, m: number): WorldBox => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m });

const PX = /(-?\d*\.?\d+(?:e-?\d+)?)px/g;

/** Separa una lista CSS por comas de primer nivel (las de `rgba(…)` no cuentan). */
function splitTop(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of list) {
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    if (ch === "," && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const lengths = (s: string): number[] => [...s.replace(/\([^)]*\)/g, " ").matchAll(PX)].map((m) => Math.abs(Number(m[1])));

/**
 * Cuánto puede pintar `box-shadow` fuera de la caja, igual por todos los lados: |x| + |y| + blur + spread de la
 * mayor sombra exterior (girar la caja gira la sombra; la suma de desplazamientos lo cubre). Sin px legibles en una
 * sombra no inset, `Infinity`: no se sabe.
 */
export function shadowExtent(boxShadow: string): number {
  if (!boxShadow || boxShadow === "none") return 0;
  let max = 0;
  for (const part of splitTop(boxShadow)) {
    if (/\binset\b/.test(part)) continue;
    const v = lengths(part);
    if (!v.length && /\S/.test(part)) return Infinity;
    max = Math.max(max, (v[0] ?? 0) + (v[1] ?? 0) + (v[2] ?? 0) + (v[3] ?? 0));
  }
  return max;
}

/** Desenfoque de capa (3σ cubre lo visible) y `drop-shadow(...)` de `filter`. Algo que no se entiende: `Infinity`. */
export function filterExtent(filter: string): number {
  if (!filter || filter === "none") return 0;
  let total = 0;
  for (const m of filter.matchAll(/([a-z-]+)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g)) {
    const fn = m[1];
    const v = lengths(m[2] ?? "");
    if (fn === "blur") total += 3 * (v[0] ?? 0);
    else if (fn === "drop-shadow") total += (v[0] ?? 0) + (v[1] ?? 0) + 3 * (v[2] ?? 0);
    else if (fn === "url") return Infinity;
  }
  return total;
}

/** `outline` de bordes discontinuos: ancho + desplazamiento positivo. */
export function outlineExtent(outlineWidth: string, outlineOffset: string, outlineStyle: string): number {
  if (!outlineStyle || outlineStyle === "none") return 0;
  const w = Number.parseFloat(outlineWidth);
  const o = Number.parseFloat(outlineOffset);
  if (outlineWidth && !Number.isFinite(w)) return Infinity;
  return Math.max(0, Number.isFinite(w) ? w : 3) + Math.max(0, Number.isFinite(o) ? o : 0);
}

/** ¿El estilo recorta a sus descendientes? Cualquier eje no visible recorta los dos (CSS lo pasa a `auto`). */
export const clipsChildren = (overflow: string, overflowX: string, overflowY: string): boolean =>
  [overflow, overflowX, overflowY].some((v) => !!v && v !== "visible");

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Caja de pintura de una raíz SOLO cuando el modelo la da exacta: posición y tamaño numéricos, sin límites de
 * tamaño, de un tipo de caja simple, y sin hijos o recortándolos; con sombras, bordes y desenfoque numéricos.
 * Cualquier otra cosa (auto layout, hug/fill, texto, vectores, instancias, grupos, variables): `null`, se mide.
 */
export function modelPaintBounds(node: JavNode): PaintBounds | null {
  if (node.visible === false) return "empty";
  if (!["frame", "rect", "ellipse", "image"].includes(node.type)) return null;
  const x = node.x === undefined ? 0 : num(node.x);
  const y = node.y === undefined ? 0 : num(node.y);
  const w = num(node.width);
  const h = num(node.height);
  if (x === null || y === null || w === null || h === null) return null;
  if (node.minWidth !== undefined || node.maxWidth !== undefined || node.minHeight !== undefined || node.maxHeight !== undefined) return null;
  const overflow = overflowOf(node);
  if (node.children?.length && overflow === "visible") return null;
  // Con scroll, el desplazamiento vive en el DOM: se mide y se conserva montada.
  if (overflow !== "visible" && overflow !== "hidden") return null;
  if (node.mask) return null;
  let extent = 0;
  for (const s of shadowsOf(node.shadow)) {
    if (s.visible === false || s.inset) continue;
    const parts = [num(s.x), num(s.y), num(s.blur), s.spread === undefined ? 0 : num(s.spread)];
    if (parts.some((p) => p === null)) return null;
    extent = Math.max(extent, parts.reduce<number>((a, p) => a + Math.abs(p!), 0));
  }
  for (const s of strokesOf(node.stroke)) {
    if (s.visible === false) continue;
    const sw = num(s.width);
    if (sw === null) return null;
    if (s.align !== "inside" || s.style === "dashed" || s.style === "dotted") extent = Math.max(extent, sw);
  }
  if (node.blur !== undefined) {
    const b = num(node.blur);
    if (b === null) return null;
    extent += 3 * b;
  }
  const rotation = node.rotation === undefined ? 0 : num(node.rotation);
  if (rotation === null) return null;
  const aabb = rotation ? rotatedAabb(w, h, rotation) : { w, h };
  const box = { x: x + w / 2 - aabb.w / 2, y: y + h / 2 - aabb.h / 2, w: aabb.w, h: aabb.h };
  return grow(box, extent + SAFETY);
}

/**
 * Caja de layout (AABB visual, sin efectos) de una raíz cuando el modelo la da exacta: x/y/ancho/alto numéricos,
 * sin límites de tamaño. Lo que mide `getBoundingClientRect` del elemento raíz; para imanes de raíces desmontadas.
 */
export function modelBox(node: JavNode): WorldBox | null {
  const x = node.x === undefined ? 0 : num(node.x);
  const y = node.y === undefined ? 0 : num(node.y);
  const w = num(node.width);
  const h = num(node.height);
  const rotation = node.rotation === undefined ? 0 : num(node.rotation);
  if (x === null || y === null || w === null || h === null || rotation === null) return null;
  if (node.minWidth !== undefined || node.maxWidth !== undefined || node.minHeight !== undefined || node.maxHeight !== undefined) return null;
  if (node.type === "group" || node.type === "text" || node.type === "instance") return null;
  const aabb = rotation ? rotatedAabb(w, h, rotation) : { w, h };
  return { x: x + w / 2 - aabb.w / 2, y: y + h / 2 - aabb.h / 2, w: aabb.w, h: aabb.h };
}

/** Claves cuyo valor no cambia la geometría: un `$var` en ellas no invalida la caja medida. */
const PAINT_ONLY = new Set(["fill", "color", "background", "name", "text", "href", "src", "export", "variant", "componentProps", "propValues"]);

/** ¿Algún valor geométrico del subárbol (o de sus componentes) es una variable? Entonces depende de variables y temas. */
export function usesGeometryVariables(value: unknown, key = ""): boolean {
  if (PAINT_ONLY.has(key)) return false;
  if (typeof value === "string") return value.startsWith("$");
  if (Array.isArray(value)) return value.some((v) => usesGeometryVariables(v, key === "children" ? "" : key));
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      // En pinturas (sombra, borde) el color no mueve nada; el ancho o el blur sí.
      if (k === "color" && key !== "") continue;
      if (usesGeometryVariables(v, k)) return true;
    }
  }
  return false;
}

/** Búsqueda por id: un `Map`, como el índice plano de `nodesById`. */
export interface NodeLookup {
  get(id: string): JavNode | undefined;
}

/**
 * Ids de un subárbol en orden de recorrido. Los nodos son inmutables y un commit conserva la identidad de lo que no
 * cambia: tras editar una capa solo se reindexa su raíz, no el documento (plan de rendimiento 2026-11-28 · C5).
 */
const subtrees = new WeakMap<JavNode, Map<string, JavNode>>();
function subtreeIds(root: JavNode): Map<string, JavNode> {
  let out = subtrees.get(root);
  if (out) return out;
  const map = new Map<string, JavNode>();
  const walk = (n: JavNode) => {
    map.set(n.id, n);
    if (n.children) for (const c of n.children) walk(c);
  };
  walk(root);
  subtrees.set(root, (out = map));
  return out;
}

/** Busca en los subárboles del último al primero: con ids repetidos gana el último, como un `Map` recorrido en orden. */
function lookupIn<T>(maps: readonly Map<string, JavNode>[], id: string, pick: (n: JavNode, i: number) => T): T | undefined {
  for (let i = maps.length - 1; i >= 0; i--) {
    const n = maps[i]!.get(id);
    if (n) return pick(n, i);
  }
  return undefined;
}

/**
 * Nodos por id de todo el documento (los `ref` de instancias apuntan a cualquier página). Antes se buscaba en los
 * subárboles uno a uno: un id ausente recorría todas las raíces y, con 50 000 nodos, cada frame costaba ~200 ms
 * (docs/perf/ULTRAREVIEW.md · F1). Luego se copiaba en un índice plano por snapshot, que tras cada delta seguía
 * costando O(documento). Ahora es el índice compartido del snapshot (`core/model/treeIndex.ts`), que un delta deja
 * derivado del anterior (docs/perf/HISTORY.md). Con ids repetidos (fixtures sin validar), el índice plano de siempre,
 * donde gana el último.
 */
const flatIndexes = new WeakMap<JavDocument, NodeLookup>();
export function nodesById(doc: JavDocument): NodeLookup {
  let out = flatIndexes.get(doc);
  if (out) return out;
  try {
    const tree = treeIndex(doc);
    out = { get: (id) => tree.node(id) };
  } catch {
    const map = new Map<string, JavNode>();
    for (const page of doc.pages) for (const root of page.children) for (const [id, n] of subtreeIds(root)) map.set(id, n);
    out = map;
  }
  flatIndexes.set(doc, out);
  return out;
}

/** Componentes de los que depende el subárbol (también anidados): id → nodo actual. */
export function componentDeps(root: JavNode, byId: NodeLookup): Map<string, JavNode | undefined> {
  const out = new Map<string, JavNode | undefined>();
  const stack: JavNode[] = [root];
  while (stack.length) {
    const n = stack.pop()!;
    for (const ref of [n.ref, ...swapRefs(n)]) {
      if (typeof ref !== "string" || out.has(ref)) continue;
      const target = byId.get(ref);
      out.set(ref, target);
      if (target) stack.push(target);
    }
    if (n.children) stack.push(...n.children);
  }
  return out;
}

/** Intercambios de instancia (`propValues` y `overrides` pueden traer otros `ref`): cualquier cadena cuenta. */
function swapRefs(n: JavNode): string[] {
  const out: string[] = [];
  const scan = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === "object") Object.values(v).forEach(scan);
  };
  if (n.type === "instance") {
    scan((n as { propValues?: unknown }).propValues);
    scan((n as { overrides?: unknown }).overrides);
  }
  return out;
}

/** Lo que fija la validez de una caja medida. */
export interface MeasureDeps {
  node: JavNode;
  /** Ids reales de los que depende (componentes, también anidados) → nodo al medir. */
  components: Map<string, JavNode>;
  /** `ref` y cadenas de intercambio sin nodo al medir: si aparece uno con ese id (deshacer un borrado), caduca. */
  missing: readonly string[];
  /** Solo si el subárbol usa variables en la geometría. */
  variables: unknown;
  themes: unknown;
  fonts: unknown;
}

export interface CacheEntry {
  deps: MeasureDeps;
  bounds: PaintBounds;
  /** Caja de layout del elemento raíz (sin efectos), la que daría `getBoundingClientRect`: imanes y minimapa. */
  box: WorldBox | null;
  /** Familias de letra del subárbol (minúsculas): si carga una, la caja caduca. */
  families: ReadonlySet<string>;
  /** Tiene frames con scroll: su desplazamiento vive en el DOM, no se desmonta. */
  keep: boolean;
}

export function depsFor(doc: JavDocument, root: JavNode, byId: NodeLookup): MeasureDeps {
  const components = new Map<string, JavNode>();
  const missing: string[] = [];
  for (const [id, n] of componentDeps(root, byId)) {
    if (n) components.set(id, n);
    else missing.push(id);
  }
  const geometryVars = usesGeometryVariables(root) || [...components.values()].some((c) => usesGeometryVariables(c));
  return { node: root, components, missing, variables: geometryVars ? doc.variables : null, themes: geometryVars ? doc.themes : null, fonts: doc.fonts ?? null };
}

const geometryPairs = new WeakMap<JavNode, WeakMap<JavNode, boolean>>();

/**
 * Solo snapshots inmutables: un cambio de `color` en texto ordinario no altera ninguna caja ni efecto medido.
 * Todo otro campo debe conservar su valor/identidad; no extendemos la excepción a pinturas, instancias ni datos.
 * Las ramas intactas terminan por identidad y cada pareja se compara una vez, también entre render y medida.
 */
function sameMeasuredGeometry(a: JavNode, b: JavNode): boolean {
  if (a === b) return true;
  const cached = geometryPairs.get(a)?.get(b);
  if (cached !== undefined) return cached;
  const compare = () => {
    if (a.type !== b.type || !["frame", "group", "text"].includes(a.type) || a.chart || b.chart) return false;
    const ignored = (key: string) => key === "children" || (key === "color" && a.type === "text");
    for (const key of Object.keys(a) as (keyof JavNode)[]) {
      if (!ignored(key) && (!Object.hasOwn(b, key) || a[key] !== b[key])) return false;
    }
    for (const key of Object.keys(b)) if (!ignored(key) && !Object.hasOwn(a, key)) return false;
    if (a.children === b.children) return true;
    if (!a.children || !b.children || a.children.length !== b.children.length) return false;
    return a.children.every((child, i) => sameMeasuredGeometry(child, b.children![i]!));
  };
  const same = compare();
  let pairs = geometryPairs.get(a);
  if (!pairs) geometryPairs.set(a, (pairs = new WeakMap()));
  pairs.set(b, same);
  return same;
}

export function depsValid(prev: MeasureDeps, doc: JavDocument, root: JavNode, byId: NodeLookup): boolean {
  if (prev.fonts !== (doc.fonts ?? null) || !sameMeasuredGeometry(prev.node, root)) return false;
  for (const [id, n] of prev.components) if (byId.get(id) !== n) return false;
  for (const id of prev.missing) if (byId.get(id) !== undefined) return false;
  if (prev.variables !== null && (prev.variables !== doc.variables || prev.themes !== doc.themes)) return false;
  return true;
}

/**
 * Raíces sin medida vigente, calculadas una vez por (documento, raíces, índice, versión de la caché). El efecto que
 * decide si hay que medir corre en cada render (hover, cámara, selección): repetir `depsValid` por raíz ahí costaba
 * O(raíces) por frame aunque nada hubiera cambiado (F1). Quien muta la caché sube `version`.
 */
export function createValidity() {
  let last: { doc: JavDocument; roots: readonly JavNode[]; byId: NodeLookup; cache: ReadonlyMap<string, CacheEntry>; version: number; invalid: ReadonlySet<string> } | null = null;
  return (doc: JavDocument, roots: readonly JavNode[], byId: NodeLookup, cache: ReadonlyMap<string, CacheEntry>, version: number): ReadonlySet<string> => {
    if (last && last.doc === doc && last.roots === roots && last.byId === byId && last.cache === cache && last.version === version) return last.invalid;
    const invalid = new Set<string>();
    for (const r of roots) {
      const entry = cache.get(r.id);
      if (!entry || !depsValid(entry.deps, doc, r, byId)) invalid.add(r.id);
    }
    last = { doc, roots, byId, cache, version, invalid };
    return invalid;
  };
}

/** Normaliza una pila `font-family` de estilo en línea a familias en minúsculas sin comillas. */
export function fontFamilies(stack: string): string[] {
  return splitTop(stack)
    .map((f) => f.trim().replace(/^["']|["']$/g, "").toLowerCase())
    .filter(Boolean);
}

export interface GeometryInput {
  roots: readonly JavNode[];
  doc: JavDocument;
  byId: NodeLookup;
  cache: ReadonlyMap<string, CacheEntry>;
  /** Fuentes asentadas: sin ellas, lo medido se conoce pero no basta para desmontar. */
  settled: boolean;
  /** Caja exacta del modelo (cacheada por quien llama). */
  modelBounds: (n: JavNode) => PaintBounds | null;
  /** Raíces cuyo DOM no es el del documento (vista previa responsive): ni se desmontan ni publican caja. */
  live?: ReadonlySet<string>;
}

export interface Geometry {
  bounds: Map<string, PaintBounds>;
  keep: Set<string>;
  /** Caja de layout medida y vigente por raíz (solo las sin caja de modelo exacta). */
  boxes: Map<string, { node: JavNode; box: WorldBox }>;
}

/**
 * Qué se sabe de cada raíz para decidir si se desmonta (plan de rendimiento 2026-11-28 · fase 2). Una raíz sin caja
 * de modelo (hug, auto layout, texto, grupo, instancia) solo se puede desmontar con una medida vigente (`depsValid`)
 * y las fuentes asentadas; sin ella queda en `keep` y se monta, como antes. Con scroll en el DOM nunca se desmonta.
 */
export function cullGeometry(input: GeometryInput): Geometry {
  const { roots, doc, byId, cache, settled, modelBounds, live } = input;
  const bounds = new Map<string, PaintBounds>();
  const keep = new Set<string>();
  const boxes = new Map<string, { node: JavNode; box: WorldBox }>();
  for (const r of roots) {
    const entry = cache.get(r.id);
    // La invalidez geométrica no debe desmontar el scroll antes de volver a medirlo.
    if (entry?.keep) keep.add(r.id);
    if (live?.has(r.id)) {
      keep.add(r.id);
      continue;
    }
    if (entry && depsValid(entry.deps, doc, r, byId)) {
      // Medidas con fuentes aún cargando: se conocen, pero no se desmontan todavía.
      if (settled) {
        bounds.set(r.id, entry.bounds);
        if (entry.box && modelBox(r) === null) boxes.set(r.id, { node: r, box: entry.box });
      } else if (modelBox(r) === null) keep.add(r.id);
      continue;
    }
    // Sin medida vigente, lo que no tiene caja exacta en el modelo se queda montado hasta medirlo.
    if (modelBox(r) === null) keep.add(r.id);
    const model = modelBounds(r);
    if (model !== null) bounds.set(r.id, model);
  }
  return { bounds, keep, boxes };
}

export interface CullInput {
  roots: readonly JavNode[];
  /** Caja conocida por id (medida válida o del modelo); ausente = desconocida → se monta. */
  bounds: ReadonlyMap<string, PaintBounds>;
  /** Raíces que no se pueden desmontar (selección, edición, presencia, peticiones de captura…). */
  pinned: ReadonlySet<string>;
  /** No desmontar nunca (scroll en el DOM). */
  keep: ReadonlySet<string>;
  inner: WorldBox;
  outer: WorldBox;
  /** Regiones del mundo pedidas por capturas: se monta lo que las corta. */
  regions: readonly WorldBox[];
  /** Montadas en el render anterior (histéresis entre INNER y OUTER). */
  previous: ReadonlySet<string>;
}

/** La lista de raíces de la página fija el orden de dibujo. null significa montar todo. */
export function sameMountedRoots(a: ReadonlySet<string> | null, b: ReadonlySet<string> | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.size !== b.size) return false;
  for (const id of a) if (!b.has(id)) return false;
  return true;
}

/** Ids de las raíces a montar, en el orden de la página. */
export function mountedRoots(input: CullInput): Set<string> {
  const out = new Set<string>();
  for (const r of input.roots) {
    const b = input.bounds.get(r.id);
    if (input.pinned.has(r.id) || input.keep.has(r.id) || b === undefined) {
      out.add(r.id);
      continue;
    }
    if (b === "empty") continue;
    if (intersects(b, input.inner) || (input.previous.has(r.id) && intersects(b, input.outer)) ||
        (input.regions.length && input.regions.some((g) => intersects(b, g)))) out.add(r.id);
  }
  return out;
}

/** Solo se conserva la preselección espacial. El recorte exacto y la histéresis se deciden en cada movimiento.
 * Las cajas, las raíces y los conjuntos publicados por el hook son inmutables por revisión. */
export function createMountCandidates() {
  let cached: Pick<CullInput, "roots" | "bounds" | "keep" | "pinned"> & { area: WorldBox; candidates: JavNode[] } | undefined;
  return (input: CullInput) => {
    const { roots, bounds, keep, pinned, regions, outer, inner } = input;
    if (roots.length < 256 || regions.length) {
      cached = undefined;
      return roots;
    }
    if (!cached || cached.roots !== roots || cached.bounds !== bounds || cached.keep !== keep || cached.pinned !== pinned ||
        cached.area.w > 3 * outer.w || cached.area.h > 3 * outer.h ||
        !containsBox(cached.area, outer) || !containsBox(cached.area, inner)) {
      const area = grow(union(outer, inner), Math.min(outer.w, outer.h) / 3);
      const candidates = roots.filter(({ id }) => {
        const box = bounds.get(id);
        return box === undefined || keep.has(id) || pinned.has(id) || (box !== "empty" && intersects(box, area));
      });
      cached = { roots, bounds, keep, pinned, area, candidates };
    }
    return cached.candidates;
  };
}

function containsBox(area: WorldBox, box: WorldBox) {
  return area.x <= box.x && area.y <= box.y && area.x + area.w >= box.x + box.w && area.y + area.h >= box.y + box.h;
}

/** Raíz de cada id de la página. */
export interface RootLookup {
  get(id: string): string | undefined;
}

/** Raíz de un id de nodo («inst/hijo» y «inst/slot» incluidos) en la página, por el índice `rootOf`. */
export function rootIdOf(rootOf: RootLookup, id: string): string | undefined {
  return rootOf.get(id) ?? rootOf.get(id.split("/")[0]!);
}

export function rootIndex(roots: readonly JavNode[]): RootLookup {
  const maps = roots.map(subtreeIds);
  return { get: (id) => lookupIn(maps, id, (_, i) => roots[i]!.id) };
}

/**
 * Raíces de la selección y del hover cuya fijación cambia lo que se monta, como clave estable (`""` = ninguna).
 * Una raíz con caja desconocida, con `keep` o que corta INNER se monta igual, fijada o no (`mountedRoots`): fijarla no
 * cambia nada. Seleccionar o pasar por encima de lo que se ve no tiene por qué volver a pintar el lienzo entero (F6).
 * Memoizada por identidad de las entradas: el store la llama en cada cambio y buscar raíces recorre los subárboles.
 */
export function createInteractionPins(includeVisible = false) {
  let last: { selection: readonly string[]; hover: string | null; rootOf: RootLookup; bounds: ReadonlyMap<string, PaintBounds>; keep: ReadonlySet<string>; inner: WorldBox } | null = null;
  let targets = new Map<string, boolean>();
  let key = "";
  return (selection: readonly string[], hover: string | null, rootOf: RootLookup, bounds: ReadonlyMap<string, PaintBounds>, keep: ReadonlySet<string>, inner: WorldBox): string => {
    // El destino de cada hijo no cambia al mover la cámara. Solo se vuelve a comprobar su caja.
    if (!last || last.selection !== selection || last.hover !== hover || last.rootOf !== rootOf) {
      targets = new Map();
      for (const id of selection) {
        const root = rootIdOf(rootOf, id);
        if (root) targets.set(root, true);
      }
      const hovered = hover && rootIdOf(rootOf, hover);
      if (hovered && !targets.has(hovered)) targets.set(hovered, false);
    } else if (last.bounds === bounds && last.keep === keep && last.inner === inner) return key;
    last = { selection, hover, rootOf, bounds, keep, inner };
    const out = new Set<string>();
    for (const [r, selected] of targets) {
      // En vista lejana también hay que restituir las hojas de una raíz ya visible.
      if (includeVisible && selected) { out.add(r); continue; }
      if (keep.has(r)) continue;
      const b = bounds.get(r);
      if (b === undefined || (b !== "empty" && intersects(b, inner))) continue;
      out.add(r);
    }
    key = out.size ? JSON.stringify([...out].sort()) : "";
    return key;
  };
}

/** Ids de una clave de `createInteractionPins`. */
export const interactionPinIds = (key: string): string[] => (key ? (JSON.parse(key) as string[]) : []);
