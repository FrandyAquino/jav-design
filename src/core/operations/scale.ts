/**
 * Herramienta Escala (spec 014 · D7): escala la caja y el contenido entero de unas capas (texto, bordes,
 * radios, sombras, espaciados y descendientes) con un factor uniforme desde un ancla.
 */
import type { Bounds } from "./edit.ts";
import { MAX_CREATED_PER_BATCH, MAX_OPS_EDITOR } from "./limits.ts";
import type { Op } from "./ops.ts";
import { countNodes } from "./batchReport.ts";
import { cloneDocumentData } from "../model/clone.ts";
import { compactFill, compactShadows, compactStrokes, MAX_BLUR, paintsOf, shadowsOf, strokesOf, maxTextureSize, TEXTURE_DEFAULTS } from "../model/paints.ts";
import { MAX_COORD } from "../model/vector.ts";
import { isFreeChild } from "../model/layout.ts";
import { layoutParentOf, slotHostId } from "../model/slots.ts";
import { locate, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, NodeProps, NumValue, Padding, PaintProps, Shadow, Stroke, ThemeModes } from "../model/types.ts";
import { expandInstance, resolveNumber } from "../render/resolve.ts";
import { applyTheme, defaultModes, modesAt } from "../render/theme.ts";

export const SCALE_MIN = 0.01;
export const SCALE_MAX = 100;

export interface ScaleResult {
  ops: Op[];
  /** Valores `$variable` sustituidos por su número escalado (la capa se desvincula de la variable). */
  detached: number;
}

/** Props escalables que se pueden escribir en la propia instancia (el resto de su raíz viene del componente). */
const INSTANCE_SCALABLE = new Set<keyof NodeProps>([
  "x",
  "y",
  "width",
  "height",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "radius",
  "fill",
  "stroke",
  "shadow",
  "gap",
  "padding",
  "blur",
  "backdropBlur",
]);

const round2 = (v: number): number => Math.round(v * 100) / 100 || 0;

const isVar = (v: unknown): v is string => typeof v === "string" && v.startsWith("$");

/** Escala un valor numérico o `$variable`. Devuelve `undefined` si no cambia (o no se puede resolver). */
function scaleValue(
  doc: JavDocument,
  value: NumValue | undefined,
  f: number,
  modes: ThemeModes,
  count: { detached: number },
  limit: (v: number) => number | null = (v) => v,
): number | undefined {
  if (value === undefined) return undefined;
  const base = typeof value === "number" ? value : isVar(value) ? resolveNumber(doc, value, Number.NaN, modes) : Number.NaN;
  if (!Number.isFinite(base)) return undefined;
  const next = limit(round2(base * f));
  // Sin cambio visible (p. ej. 0 × f) no se escribe: así tampoco se desvincula una variable sin motivo.
  if (next === null || next === base) return undefined;
  if (isVar(value)) count.detached++;
  return next;
}

/** Escala una lista de valores (radio de 4 esquinas, padding). `undefined` si ninguno cambia. */
function scaleList<T extends NumValue[]>(doc: JavDocument, values: T, f: number, modes: ThemeModes, count: { detached: number }): T | undefined {
  let changed = false;
  const out = values.map((v) => {
    const s = scaleValue(doc, v, f, modes, count);
    if (s === undefined) return v;
    changed = true;
    return s;
  }) as T;
  return changed ? out : undefined;
}

const positive = (v: number): number | null => (v > 0 ? v : null);
const minSize = (v: number): number => Math.max(SCALE_MIN, v);
const blurLimit = (v: number): number => Math.min(MAX_BLUR, Math.max(0, v));

/**
 * Props escaladas de un nodo (la tabla de D7), sin descendientes ni `x/y` de colocación desde el ancla:
 * `x/y` numéricos salen × f (la regla de los descendientes en frames libres). `modes` = modos efectivos del nodo.
 * Solo devuelve lo que cambia; `detached` cuenta los `$variable` sustituidos por números.
 */
export function scaleNodeProps(doc: JavDocument, node: JavNode, f: number, modes: ThemeModes): { props: Partial<NodeProps>; detached: number } {
  const count = { detached: 0 };
  const props: Partial<NodeProps> = {};
  const raw = node as NodeProps & { stroke?: unknown; shadow?: unknown };

  // Un grupo no tiene width/height (spec 016 · D6): su tamaño sale de escalar su contenido.
  for (const key of node.type === "group" ? [] : (["width", "height"] as const)) {
    const v = node[key];
    if (typeof v === "number") {
      const s = scaleValue(doc, v, f, modes, count, minSize);
      if (s !== undefined) props[key] = s;
    }
  }
  // Límites de tamaño (spec 015 · D7): se escalan como los tamaños; las constraints no se tocan.
  for (const key of ["minWidth", "maxWidth", "minHeight", "maxHeight"] as const) {
    const v = node[key];
    if (typeof v === "number") {
      const s = scaleValue(doc, v, f, modes, count, (n) => Math.max(0, n));
      if (s !== undefined) props[key] = s;
    }
  }
  for (const key of ["x", "y"] as const) {
    const v = node[key];
    if (typeof v === "number") {
      const s = scaleValue(doc, v, f, modes, count);
      if (s !== undefined) props[key] = s;
    }
  }

  if (node.pathText) props.pathText = { ...node.pathText, size: Math.max(0.01, node.pathText.size * f), offset: Math.max(0, node.pathText.offset * f) };
  const fontSize = scaleValue(doc, node.fontSize, f, modes, count, positive);
  if (fontSize !== undefined) props.fontSize = fontSize;
  const letterSpacing = scaleValue(doc, node.letterSpacing, f, modes, count);
  if (letterSpacing !== undefined) props.letterSpacing = letterSpacing;

  if (Array.isArray(node.radius)) {
    const r = scaleList(doc, node.radius, f, modes, count);
    if (r) props.radius = r;
  } else {
    const r = scaleValue(doc, node.radius, f, modes, count, (v) => Math.max(0, v));
    if (r !== undefined) props.radius = r;
  }

  const paints = paintsOf(node.fill);
  const scaledPaints = paints.map(paint => {
    // Las medidas de los rayos son grados: no dependen del tamaño.
    if (paint.type === "texture" && paint.texture !== "rays") {
      const base = TEXTURE_DEFAULTS[paint.texture];
      const measure = (n: number, min: number, max = 400) => Math.min(max, Math.max(min, round2(n * f)));
      const size = measure(paint.size ?? base.size, 1, maxTextureSize(paint.texture));
      if (paint.texture === "grain" || paint.texture === "checker") return { ...paint, size };
      return { ...paint, size, weight: measure(paint.weight ?? base.weight, 0.5) };
    }
    if (!("tile" in paint) || !paint.tile) return paint;
    const dimension = (n: number) => Math.min(MAX_COORD, Math.max(1, round2(n * f)));
    const [w, h] = paint.tile;
    const tile: [number, number] = [dimension(w), dimension(h)];
    return tile[0] === w && tile[1] === h ? paint : { ...paint, tile };
  });
  if (scaledPaints.some((paint, i) => paint !== paints[i])) (props as PaintProps).fill = compactFill(scaledPaints)!;

  const strokes = strokesOf(raw.stroke as NodeProps["stroke"]);
  if (strokes.length) {
    let changed = false;
    const next = strokes.map((s): Stroke => {
      const w = scaleValue(doc, s.width, f, modes, count, (v) => Math.max(0, v));
      if (w === undefined) return s;
      changed = true;
      return { ...s, width: w };
    });
    // El tipo heredado de NodeProps es un solo borde; en ejecución puede ser una lista (paints.ts).
    if (changed) props.stroke = compactStrokes(next) as Stroke;
  }

  const shadows = shadowsOf(raw.shadow as NodeProps["shadow"]);
  if (shadows.length) {
    let changed = false;
    const next = shadows.map((s): Shadow => {
      const out: Shadow = { ...s };
      const x = scaleValue(doc, s.x, f, modes, count);
      const y = scaleValue(doc, s.y, f, modes, count);
      const blur = scaleValue(doc, s.blur, f, modes, count, (v) => Math.max(0, v));
      const spread = scaleValue(doc, s.spread, f, modes, count);
      if (x !== undefined) out.x = x;
      if (y !== undefined) out.y = y;
      if (blur !== undefined) out.blur = blur;
      if (spread !== undefined) out.spread = spread;
      if (x !== undefined || y !== undefined || blur !== undefined || spread !== undefined) changed = true;
      return out;
    });
    if (changed) props.shadow = compactShadows(next) as Shadow;
  }

  for (const key of ["blur", "backdropBlur"] as const) {
    const s = scaleValue(doc, node[key], f, modes, count, blurLimit);
    if (s !== undefined) props[key] = s;
  }

  const gap = scaleValue(doc, node.gap, f, modes, count);
  if (gap !== undefined) props.gap = gap;
  if (Array.isArray(node.padding)) {
    const p = scaleList(doc, node.padding, f, modes, count);
    if (p) props.padding = p as Padding;
  } else {
    const p = scaleValue(doc, node.padding, f, modes, count, (v) => Math.max(0, v));
    if (p !== undefined) props.padding = p;
  }

  return { props, detached: count.detached };
}

const hasKeys = (o: object): boolean => Object.keys(o).length > 0;

/** Props escaladas por nodo del documento (vista previa) y las capas de arriba que se escalan. */
export interface ScalePlan {
  /** Id de nodo del documento → props escaladas (una instancia lleva su contenido en `overrides`). */
  patches: Record<string, Partial<NodeProps>>;
  /** Capas elegidas que se escalan, sin bloqueadas, internos ni descendientes de otra elegida. */
  roots: string[];
  detached: number;
}

/**
 * Plan de «Escalar»: las props escaladas de las capas elegidas y de todos sus descendientes (una instancia
 * lleva el contenido escalado en `overrides`, fusionado con los que ya tenía). `bounds` = cajas visuales en
 * coordenadas del MUNDO, igual que `anchor`, con `inner` = caja sin girar (solo se usa su tamaño);
 * `toLocal` lleva un desplazamiento del mundo al padre de la capa. Se saltan las elegidas bloqueadas, los
 * internos de instancias (`inst/hijo`) y las que ya son descendientes de otra elegida. f = 1 → vacío.
 */
export function scalePatches(
  doc: JavDocument,
  ids: string[],
  bounds: Record<string, Bounds & { inner?: Bounds }>,
  anchor: { x: number; y: number },
  f: number,
  toLocal: (id: string, worldDelta: { x: number; y: number }) => { x: number; y: number },
): ScalePlan {
  const patches: Record<string, Partial<NodeProps>> = {};
  const roots: string[] = [];
  let detached = 0;
  if (!Number.isFinite(f) || f === 1) return { patches, roots, detached };
  const factor = Math.min(SCALE_MAX, Math.max(SCALE_MIN, f));

  const chosen: { node: JavNode; parent: JavNode | null }[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id) || id.includes("/")) continue;
    seen.add(id);
    const found = locate(doc, id);
    if (!found || found.node.locked) continue;
    chosen.push({ node: found.node, parent: found.parent });
  }
  // Una elegida dentro de otra elegida ya se escala como su contenido.
  const inside = new Set<string>();
  for (const { node } of chosen) {
    walk(node.children ?? [], (n) => {
      inside.add(n.id);
    });
  }

  const emit = (id: string, props: Partial<NodeProps>) => {
    if (hasKeys(props)) patches[id] = props;
  };

  /** Props de una instancia: las de su raíz expandida que admite la instancia + su contenido en overrides. */
  const instanceProps = (inst: JavNode, modes: ThemeModes): Partial<NodeProps> => {
    const expanded = expandInstance(doc, inst);
    if (!expanded) {
      const own = scaleNodeProps(doc, inst, factor, modes);
      detached += own.detached;
      return own.props;
    }
    const rootModes = applyTheme(doc, modes, expanded.theme);
    const root = scaleNodeProps(doc, expanded, factor, rootModes);
    detached += root.detached;
    const props: Partial<NodeProps> = {};
    for (const [k, v] of Object.entries(root.props) as [keyof NodeProps, unknown][]) {
      if (INSTANCE_SCALABLE.has(k)) (props as Record<string, unknown>)[k] = v;
    }
    const overrides: Record<string, Partial<NodeProps>> = { ...(inst.overrides ?? {}) };
    let touched = false;
    const prefix = `${inst.id}/`;
    const visit = (nodes: JavNode[] | undefined, parentModes: ThemeModes) => {
      for (const n of nodes ?? []) {
        // El contenido de un slot (spec 030) ya colocado en la expansión son nodos reales: va por `visitContent`.
        if (!n.id.startsWith(prefix)) continue;
        const m = applyTheme(doc, parentModes, n.theme);
        const s = scaleNodeProps(doc, n, factor, m);
        detached += s.detached;
        if (hasKeys(s.props) && n.id.startsWith(prefix)) {
          const key = n.id.slice(prefix.length);
          overrides[key] = { ...(Object.hasOwn(overrides, key) ? overrides[key] : {}), ...s.props };
          touched = true;
        }
        visit(n.children, m);
      }
    };
    visit(expanded.children, rootModes);
    if (touched) props.overrides = overrides;
    return props;
  };

  /**
   * Contenido de los slots de una instancia (spec 030 · D3): nodos reales, con las reglas de siempre y los
   * modos de su frame slot (un huérfano, los de la instancia).
   */
  const visitContent = (inst: JavNode, instModes: ThemeModes) => {
    for (const c of inst.children ?? []) {
      const host = slotHostId(doc, c.id);
      visitChildren([c], host ? modesAt(doc, host) : instModes);
    }
  };

  /** Descendientes de un nodo del documento: `x/y` × f y el resto de la tabla. */
  const visitChildren = (nodes: JavNode[] | undefined, parentModes: ThemeModes) => {
    for (const n of nodes ?? []) {
      if (n.type === "instance") {
        emit(n.id, instanceProps(n, parentModes));
        visitContent(n, applyTheme(doc, parentModes, n.theme));
        continue;
      }
      const m = applyTheme(doc, parentModes, n.theme);
      const s = scaleNodeProps(doc, n, factor, m);
      detached += s.detached;
      emit(n.id, s.props);
      visitChildren(n.children, m);
    }
  };

  for (const { node, parent } of chosen) {
    if (inside.has(node.id)) continue;
    roots.push(node.id);
    // modesAt ya incluye el `theme` del propio nodo; instanceProps lo vuelve a aplicar sobre los del padre.
    const own = modesAt(doc, node.id);
    let props: Partial<NodeProps>;
    if (node.type === "instance") {
      const parentModes = parent ? modesAt(doc, parent.id) : defaultModes(doc);
      props = instanceProps(node, parentModes);
    } else {
      const s = scaleNodeProps(doc, node, factor, own);
      detached += s.detached;
      props = s.props;
    }
    // Colocación desde el ancla: el centro visual se mapea y se lleva al padre (como D6).
    delete props.x;
    delete props.y;
    const layoutParent = parent?.type === "instance" ? layoutParentOf(doc, node.id) : parent;
    if (isFreeChild(node, layoutParent) && typeof node.x === "number" && typeof node.y === "number") {
      const b = bounds[node.id];
      const w = b ? (b.inner ?? b).w : typeof node.width === "number" ? node.width : 0;
      const h = b ? (b.inner ?? b).h : typeof node.height === "number" ? node.height : 0;
      const cx = b ? b.x + b.w / 2 : node.x + w / 2;
      const cy = b ? b.y + b.h / 2 : node.y + h / 2;
      const d = toLocal(node.id, { x: anchor.x + (cx - anchor.x) * factor - cx, y: anchor.y + (cy - anchor.y) * factor - cy });
      const x = round2(node.x + d.x + (w - w * factor) / 2);
      const y = round2(node.y + d.y + (h - h * factor) / 2);
      if (x !== node.x) props.x = x;
      if (y !== node.y) props.y = y;
    }
    emit(node.id, props);
    if (node.type !== "instance") visitChildren(node.children, own);
    else visitContent(node, own);
  }
  return { patches, roots, detached };
}

/**
 * Lote «Escalar»: UNA op por capa elegida, para que un frame grande quepa en un lote (`MAX_OPS_EDITOR`)
 * y ⌘Z lo deshaga de una vez. Si solo cambia la propia capa, `update`; si cambia algún descendiente,
 * `replace` con el subárbol ya escalado y los MISMOS ids (la op libera los del subárbol anterior y
 * materializa el nuevo; cuenta para `MAX_CREATED_PER_BATCH`). Mismas reglas que `scalePatches`.
 * Más de `MAX_OPS_EDITOR` capas elegidas no caben en un lote: `chunkScaleOps` los reparte.
 */
export function scaleOps(
  doc: JavDocument,
  ids: string[],
  bounds: Record<string, Bounds & { inner?: Bounds }>,
  anchor: { x: number; y: number },
  f: number,
  toLocal: (id: string, worldDelta: { x: number; y: number }) => { x: number; y: number },
): ScaleResult {
  const plan = scalePatches(doc, ids, bounds, anchor, f, toLocal);
  return { ops: opsFromPlan(doc, plan), detached: plan.detached };
}

/** Convierte un plan en ops (una por capa elegida con cambios). */
export function opsFromPlan(doc: JavDocument, plan: ScalePlan): Op[] {
  const ops: Op[] = [];
  for (const id of plan.roots) {
    const node = locate(doc, id)?.node;
    if (!node) continue;
    let deep = false;
    walk(node.children ?? [], (n) => {
      if (Object.hasOwn(plan.patches, n.id)) deep = true;
      return deep ? false : undefined;
    });
    if (!deep) {
      if (Object.hasOwn(plan.patches, id)) ops.push({ op: "update", id, props: plan.patches[id] });
      continue;
    }
    const copy = cloneDocumentData(node);
    walk([copy], (n) => {
      if (!Object.hasOwn(plan.patches, n.id)) return;
      // Como en `update`, un `null` borra la clave (en un `replace` no puede quedar copiado).
      for (const [k, v] of Object.entries(cloneDocumentData(plan.patches[n.id]))) {
        if (v === null) delete (n as unknown as Record<string, unknown>)[k];
        else (n as unknown as Record<string, unknown>)[k] = v;
      }
    });
    ops.push({ op: "replace", id, node: copy });
  }
  return ops;
}

/** Nodos que crea una op en `applyOps` (un `replace` materializa su subárbol entero). */
const createdBy = (op: Op): number => (op.op === "replace" ? countNodes(op.node as JavNode) : 0);

/**
 * Reparte las ops de «Escalar» en lotes de ≤ `MAX_OPS_EDITOR` ops y ≤ `MAX_CREATED_PER_BATCH` nodos
 * creados, en orden. Lo normal es un lote; con más capas elegidas que el tope (o subárboles enormes) salen
 * varios y ⌘Z deshace uno cada vez. Una sola capa de más de `MAX_CREATED_PER_BATCH` nodos queda sola
 * en su lote y el servidor la rechaza (el editor muestra el error): no se puede escalar de una vez.
 */
export function chunkScaleOps(ops: Op[]): Op[][] {
  const out: Op[][] = [];
  let lot: Op[] = [];
  let created = 0;
  for (const op of ops) {
    const n = createdBy(op);
    if (lot.length && (lot.length >= MAX_OPS_EDITOR || created + n > MAX_CREATED_PER_BATCH)) {
      out.push(lot);
      lot = [];
      created = 0;
    }
    lot.push(op);
    created += n;
  }
  if (lot.length) out.push(lot);
  return out;
}
