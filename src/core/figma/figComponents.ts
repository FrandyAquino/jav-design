/**
 * Componentes e instancias de Figma (spec 026 · D7, T3). Puro.
 *
 * - `SYMBOL` → componente de Jav (`frame` + `reusable: true`); lo monta `figConvert.ts`.
 * - `INSTANCE` → `instance` real **solo si** es fiel (`faithfulInstance`): el componente se importó, mide lo
 *   mismo (±0,5 px), no hay intercambios y todos los `symbolOverrides` son de campos que Jav expresa (texto,
 *   relleno, borde, visible, opacidad, nombre) sobre descendientes que existen. Las claves de `overrides` salen
 *   de `guidPath`: `[g1]` → id del descendiente; `[g1, g2]` → `"${id(g1)}/${id(g2)}"` (`g1` tiene que ser a
 *   su vez una instancia real).
 * - Si no, la instancia **se separa**: un `frame` con el subárbol del componente y los overrides aplicados
 *   (primero `symbolOverrides`, después `derivedSymbolData`, que trae tamaños y geometría ya calculados).
 *   Aquí está el ámbito (`DetachScope`) que dice qué parches tocan a cada descendiente; la conversión de
 *   nodos es de `figConvert.ts`. Profundidad máx. de instancias anidadas: 8 (como `expandInstance`).
 * - Al pegar, todas se separan (`figConvert.ts`).
 */
import { compactFill, compactStrokes } from "../model/paints.ts";
import type { NodeProps } from "../model/types.ts";
import { figFills, figStrokes, figTextColor, type PaintContext } from "./figPaints.ts";
import { MAX_TEXT_CHARS } from "./figText.ts";
import { figKey, type FigGuid, type FigNode, type FigNodeProps, type FigOverride } from "./figTypes.ts";
import type { FigTree } from "./figTree.ts";

/** Instancias anidadas como mucho (igual que `expandInstance`). */
export const MAX_INSTANCE_DEPTH = 8;
/** Tolerancia de «mide lo mismo que el componente». */
export const SIZE_TOLERANCE = 0.5;

const NAME_MAX = 60;

// ---------------------------------------------------------------------------
// Ámbito de una instancia separada

interface OverrideLayer {
  /** Ruta completa (claves `s:l` unidas por `/`) → parches de `symbolOverrides`. */
  overrides: Map<string, FigOverride[]>;
  /** Ídem de `derivedSymbolData`. */
  derived: Map<string, FigOverride[]>;
}

/**
 * Ámbito de una instancia separada. `prefix` = claves de las instancias anidadas que rodean al nodo, desde la
 * instancia separada de fuera (exclusiva). `layers` va de la instancia de fuera (gana) a la de dentro.
 */
export interface DetachScope {
  prefix: readonly string[];
  layers: readonly OverrideLayer[];
  depth: number;
}

const pathKey = (keys: readonly string[]) => keys.join("/");
const guidsKey = (prefix: readonly string[], guids: readonly FigGuid[]) => pathKey([...prefix, ...guids.map(figKey)]);

function layerOf(prefix: readonly string[], inst: FigNodeProps): OverrideLayer {
  const overrides = new Map<string, FigOverride[]>(), derived = new Map<string, FigOverride[]>();
  const put = (map: Map<string, FigOverride[]>, list: readonly FigOverride[] | undefined) => {
    for (const o of list ?? []) {
      if (o.guidPath.length === 0) continue;
      const k = guidsKey(prefix, o.guidPath);
      const cur = map.get(k);
      if (cur) cur.push(o);
      else map.set(k, [o]);
    }
  };
  put(overrides, inst.symbolData?.symbolOverrides);
  put(derived, inst.derivedSymbolData);
  return { overrides, derived };
}

/**
 * Ámbito para el contenido de la instancia `inst` (ya con sus parches aplicados, `effective`). `parent` es el
 * ámbito donde está `inst` (o `null` si es una instancia de primer nivel). Sus overrides propios valen menos
 * que los de las instancias de fuera.
 */
export function enterInstance(parent: DetachScope | null, inst: FigNode, effective: FigNodeProps): DetachScope {
  const prefix = parent ? [...parent.prefix, inst.key] : [];
  return { prefix, layers: [...(parent?.layers ?? []), layerOf(prefix, effective)], depth: (parent?.depth ?? 0) + 1 };
}

/** Parches del nodo en el ámbito, en orden de aplicación (de menos a más prioridad). */
export function patchesFor(scope: DetachScope, node: FigNode): FigOverride[] {
  const k = pathKey([...scope.prefix, node.key]);
  const out: FigOverride[] = [];
  // De dentro (menos prioridad) a fuera: primero todos los symbolOverrides, después derivedSymbolData.
  for (let i = scope.layers.length - 1; i >= 0; i--) out.push(...(scope.layers[i]!.overrides.get(k) ?? []));
  for (let i = scope.layers.length - 1; i >= 0; i--) out.push(...(scope.layers[i]!.derived.get(k) ?? []));
  return out;
}

/** Nodo con los parches del ámbito encima (copia; el original no cambia). Sin ámbito, el mismo nodo. */
export function effectiveNode(node: FigNode, scope: DetachScope | null): FigNode {
  if (!scope) return node;
  const patches = patchesFor(scope, node);
  if (patches.length === 0) return node;
  const out: FigNode = { ...node };
  for (const p of patches) {
    for (const [k, v] of Object.entries(p)) {
      if (k === "guidPath" || k === "raw" || v === undefined) continue;
      (out as unknown as Record<string, unknown>)[k] = v;
    }
  }
  return out;
}

/** Componente al que apunta una instancia (con su intercambio, si lo hay) o `null`. */
export function symbolOf(tree: FigTree, inst: FigNodeProps): FigNode | null {
  const guid = inst.overriddenSymbolID ?? inst.symbolData?.symbolID;
  const sym = guid ? tree.byKey.get(figKey(guid)) : undefined;
  return sym && sym.type === "SYMBOL" ? sym : null;
}

/**
 * Fuente del `frame` de una instancia separada: el componente con las props propias de la instancia encima
 * (tamaño, transformación, nombre, pinturas…) y el tipo `FRAME`.
 */
export function detachedFrameSource(sym: FigNode, inst: FigNode): FigNode {
  const out: FigNode = { ...sym, key: inst.key, guid: inst.guid, type: "FRAME" };
  if (inst.parentIndex) out.parentIndex = inst.parentIndex;
  else delete out.parentIndex;
  for (const [k, v] of Object.entries(inst)) {
    if (k === "type" || k === "key" || k === "guid" || k === "raw" || k === "symbolData" || k === "derivedSymbolData" || k === "overriddenSymbolID" || v === undefined) continue;
    (out as unknown as Record<string, unknown>)[k] = v;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Instancia fiel

/** Lo que `faithfulInstance` necesita saber de la conversión (solo documento; al pegar no hay instancias). */
export interface FaithfulHost {
  tree: FigTree;
  /** Nodo convertido (el de fuera) de una clave de Figma de una página importada, con su id y tipo. */
  converted(key: string): { id: string; type: string; reusable?: boolean } | undefined;
  /** ¿La instancia `key` (convertida) acabó siendo una `instance` real? Resuelve en cascada. */
  isRealInstance(key: string): { symbolKey: string } | null;
  /** Contexto de pinturas para un descendiente de `w × h`. */
  paintCtx(w: number, h: number): PaintContext;
}

const SUPPORTED_OVERRIDE_KEYS = new Set(["guidPath", "raw", "textData", "fillPaints", "strokePaints", "visible", "opacity", "name"]);

/** Override de un campo que Jav no sabe expresar (o un intercambio). */
function unsupportedOverride(o: FigOverride): boolean {
  if (o.overriddenSymbolID) return true;
  for (const [k, v] of Object.entries(o)) if (v !== undefined && !SUPPORTED_OVERRIDE_KEYS.has(k)) return true;
  const td = o.textData;
  if (td && ((td.styleOverrideTable?.length ?? 0) > 0 || (td.characterStyleIDs ?? []).some((id) => id !== 0))) return true;
  return false;
}

function isInside(tree: FigTree, key: string, ancestor: string): boolean {
  let cur = tree.byKey.get(key);
  for (let i = 0; cur && i < 256; i++) {
    const p = cur.parentIndex ? figKey(cur.parentIndex.guid) : null;
    if (!p) return false;
    if (p === ancestor) return true;
    cur = tree.byKey.get(p);
  }
  return false;
}

// ---------------------------------------------------------------------------
// Ciclos de componentes

/**
 * Componente fuertemente conexo de cada `SYMBOL` en el grafo «el componente A contiene una instancia de B»
 * (Tarjan iterativo, una vez por árbol). Dos componentes en el mismo grupo se contienen mutuamente.
 */
const SCC_CACHE = new WeakMap<FigTree, Map<string, number>>();

function symbolTargets(tree: FigTree, inst: FigNodeProps): string[] {
  const out: string[] = [];
  for (const g of [inst.overriddenSymbolID, inst.symbolData?.symbolID]) {
    if (!g) continue;
    const k = figKey(g);
    if (tree.byKey.get(k)?.type === "SYMBOL" && !out.includes(k)) out.push(k);
  }
  return out;
}

function symbolComponents(tree: FigTree): Map<string, number> {
  const cached = SCC_CACHE.get(tree);
  if (cached) return cached;
  const edges = new Map<string, string[]>();
  for (const sym of tree.byKey.values()) {
    if (sym.type !== "SYMBOL") continue;
    const out = new Set<string>();
    const seen = new Set<string>([sym.key]);
    const stack = [...(tree.children.get(sym.key) ?? [])];
    while (stack.length > 0) {
      const n = stack.pop()!;
      if (seen.has(n.key)) continue;
      seen.add(n.key);
      if (n.type === "INSTANCE") for (const t of symbolTargets(tree, n)) out.add(t);
      for (const c of tree.children.get(n.key) ?? []) if (!seen.has(c.key)) stack.push(c);
    }
    edges.set(sym.key, [...out]);
  }
  const index = new Map<string, number>(), low = new Map<string, number>(), comp = new Map<string, number>();
  const onStack = new Set<string>(), sccStack: string[] = [];
  let counter = 0, comps = 0;
  for (const start of edges.keys()) {
    if (index.has(start)) continue;
    const work: { key: string; i: number }[] = [{ key: start, i: 0 }];
    index.set(start, counter);
    low.set(start, counter++);
    sccStack.push(start);
    onStack.add(start);
    while (work.length > 0) {
      const top = work[work.length - 1]!;
      const list = edges.get(top.key)!;
      if (top.i < list.length) {
        const next = list[top.i++]!;
        if (!index.has(next)) {
          index.set(next, counter);
          low.set(next, counter++);
          sccStack.push(next);
          onStack.add(next);
          work.push({ key: next, i: 0 });
        } else if (onStack.has(next)) low.set(top.key, Math.min(low.get(top.key)!, index.get(next)!));
        continue;
      }
      work.pop();
      if (work.length > 0) {
        const parent = work[work.length - 1]!.key;
        low.set(parent, Math.min(low.get(parent)!, low.get(top.key)!));
      }
      if (low.get(top.key) === index.get(top.key)) {
        for (;;) {
          const k = sccStack.pop()!;
          onStack.delete(k);
          comp.set(k, comps);
          if (k === top.key) break;
        }
        comps++;
      }
    }
  }
  SCC_CACHE.set(tree, comp);
  return comp;
}

/**
 * ¿La instancia mete a `sym` dentro de sí mismo? Sí si `sym` es un ancestro suyo o si, siguiendo las
 * instancias de los componentes, `sym` vuelve a un componente que la contiene (mismo grupo conexo). Como
 * `instance` real, expandirla no acabaría: se separa (y la separación está acotada en profundidad y nodos).
 */
export function cyclicInstance(tree: FigTree, inst: FigNode, sym: FigNode): boolean {
  const comps = symbolComponents(tree);
  const target = comps.get(sym.key);
  const seen = new Set<string>();
  let cur: FigNode | undefined = inst;
  while (cur?.parentIndex) {
    const p = figKey(cur.parentIndex.guid);
    if (seen.has(p)) return true; // padres en ciclo: dato hostil, mejor separar
    seen.add(p);
    cur = tree.byKey.get(p);
    if (cur?.type === "SYMBOL" && (cur.key === sym.key || (target !== undefined && comps.get(cur.key) === target))) return true;
  }
  return false;
}

/** Clave de override de Jav para `guidPath` dentro del componente `symKey`, y el nodo de Figma de destino. */
function resolvePath(host: FaithfulHost, symKey: string, path: readonly FigGuid[]): { key: string; target: FigNode; type: string } | null {
  const segs: string[] = [];
  let sym = symKey;
  for (let i = 0; i < path.length; i++) {
    const k = figKey(path[i]!);
    const conv = host.converted(k);
    const fig = host.tree.byKey.get(k);
    if (!conv || !fig || !isInside(host.tree, k, sym)) return null;
    segs.push(conv.id);
    if (i === path.length - 1) return { key: segs.join("/"), target: fig, type: conv.type };
    const real = host.isRealInstance(k);
    if (!real) return null;
    sym = real.symbolKey;
  }
  return null;
}

/** Firma comparable de un valor de Kiwi (los `Uint8Array` como listas). */
const signature = (v: unknown) => JSON.stringify(v ?? null, (_k, x) => (x instanceof Uint8Array ? Array.from(x) : x));

/**
 * Pinturas propias de la instancia iguales a las del componente (o ausentes = heredadas). Si difieren, Jav no
 * las puede poner en la instancia sin perder fidelidad (borrar un relleno no se expresa): se separa.
 */
function sameVisuals(inst: FigNodeProps, sym: FigNodeProps): boolean {
  for (const k of ["fillPaints", "strokePaints", "effects", "cornerRadius", "strokeWeight"] as const) {
    if (inst[k] !== undefined && signature(inst[k]) !== signature(sym[k])) return false;
  }
  return true;
}

const round2 = (v: number) => Math.round(v * 100) / 100 || 0;

/** Un override → parche de Jav para el tipo de destino, o `null` si no se puede expresar. */
function overridePatch(o: FigOverride, target: FigNode, type: string, host: FaithfulHost, warn: PaintContext["warn"]): Partial<NodeProps> | null {
  const out: Partial<NodeProps> = {};
  if (o.name !== undefined) {
    const name = figName(o.name);
    if (name) out.name = name;
  }
  if (o.visible !== undefined) out.visible = o.visible;
  if (o.opacity !== undefined) out.opacity = round2(Math.min(1, Math.max(0, o.opacity)));
  if (o.textData) {
    if (type !== "text") return null;
    let text = o.textData.characters;
    if (text.length > MAX_TEXT_CHARS) {
      text = text.slice(0, MAX_TEXT_CHARS);
      warn("textTrimmed");
    }
    out.text = text;
  }
  const w = target.size?.x ?? 0, h = target.size?.y ?? 0;
  if (o.fillPaints) {
    if (type === "text") {
      const color = figTextColor(o.fillPaints, warn);
      if (!color) return null;
      out.color = color;
    } else if (type === "frame" || type === "rect" || type === "ellipse" || type === "path" || type === "polygon" || type === "star") {
      const fill = compactFill(figFills(o.fillPaints, host.paintCtx(w, h)));
      if (fill === null) return null;
      (out as Record<string, unknown>).fill = fill;
    } else return null;
  }
  if (o.strokePaints) {
    if (type === "text" || type === "group" || type === "instance" || type === "image") return null;
    const stroke = compactStrokes(figStrokes({ ...target, ...o, raw: target.raw }, host.paintCtx(w, h)));
    if (stroke === null) return null;
    (out as Record<string, unknown>).stroke = stroke;
  }
  return out;
}

/**
 * Nombre de capa o de página en una línea (≤ 60): sin control, marcas de dirección ni «» (mismas reglas que
 * `oneLine` de core/agents, sin importar ese módulo, que arrastra los estilos de la librería al worker).
 */
export function figName(raw: string, max = NAME_MAX): string {
  return raw
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ")
    .replace(/[«»]/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max)
    .trim();
}

export interface FaithfulResult {
  ref: string;
  symbolKey: string;
  overrides?: Record<string, Partial<NodeProps>>;
}

/**
 * ¿Se puede importar la instancia como `instance` real? Devuelve `ref` y `overrides`, o `null` (se separa).
 * Comprueba las cuatro condiciones de D7 en orden barato → caro; los avisos de pinturas solo salen si se
 * llega a construir un parche.
 */
export function faithfulInstance(host: FaithfulHost, inst: FigNode, warn: PaintContext["warn"]): FaithfulResult | null {
  if (inst.overriddenSymbolID) return null;
  const sym = symbolOf(host.tree, inst);
  if (!sym) return null;
  const comp = host.converted(sym.key);
  if (!comp || comp.reusable !== true) return null;
  if (cyclicInstance(host.tree, inst, sym)) return null;
  const a = inst.size, b = sym.size;
  if (!a || !b || Math.abs(a.x - b.x) > SIZE_TOLERANCE || Math.abs(a.y - b.y) > SIZE_TOLERANCE) return null;
  if (!sameVisuals(inst, sym)) return null;
  const list = inst.symbolData?.symbolOverrides ?? [];
  if (list.some(unsupportedOverride)) return null;
  const resolved: { key: string; target: FigNode; type: string; o: FigOverride }[] = [];
  for (const o of list) {
    if (o.guidPath.length === 0) return null;
    const r = resolvePath(host, sym.key, o.guidPath);
    if (!r || r.type === "group" || r.type === "instance") return null;
    resolved.push({ ...r, o });
  }
  const overrides: Record<string, Partial<NodeProps>> = Object.create(null);
  for (const r of resolved) {
    const patch = overridePatch(r.o, r.target, r.type, host, warn);
    if (!patch) return null;
    if (Object.keys(patch).length === 0) continue;
    overrides[r.key] = { ...(overrides[r.key] ?? {}), ...patch };
  }
  const keys = Object.keys(overrides);
  if (keys.length === 0) return { ref: comp.id, symbolKey: sym.key };
  // Objeto normal (con prototipo) y claves en orden: es lo que serializa el documento.
  const plain: Record<string, Partial<NodeProps>> = {};
  for (const k of keys) plain[k] = overrides[k]!;
  return { ref: comp.id, symbolKey: sym.key, overrides: plain };
}
