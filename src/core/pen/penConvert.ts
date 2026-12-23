/**
 * Capas copiadas en Pen → un `NodeInput` de Jav listo para un `insert` (con avisos de lo que no se traduce). Spec 064.
 *
 * Orquestador fino: recorre el árbol con topes de profundidad y de capas, decide el tipo y delega cada aspecto en
 * su módulo (`penLayout` tamaños/posición/auto layout, `penPaints` pintura, `penGeometry` formas/iconos/giro,
 * `penText` textos). Los módulos devuelven props y aquí se fusionan; ninguno recorre hijos.
 * Todo es dato hostil: se lee con los lectores de `penShared.ts`.
 */
import type { NodeInput } from "../model/schema.ts";
import type { Size } from "../model/types.ts";
import { oneLine } from "../model/text.ts";
import { penCornerRadius, penEllipse, penIcon, penPath, penPolygon, penTransform } from "./penGeometry.ts";
import { childLayoutOf, isFlow, penBoxSize, penFrameLayout, penHugMeasure, penPlacement, vectorExtent, type PenParentLayout } from "./penLayout.ts";
import { penPaintProps } from "./penPaints.ts";
import { penEffects } from "./penStroke.ts";
import { createPenCtx, isObj, penEnabled, penNum, str, warnUnsupported, withTheme, type PenCtx, type PenImages, type PenObj, type PenVarTable } from "./penShared.ts";
import { penNote, penTextProps } from "./penText.ts";
import { checkPenTree } from "./penLimits.ts";
import { penStaticAsset } from "./penStaticAsset.ts";
export { PEN_CONVERT_ERRORS, PEN_CONVERT_LIMITS } from "./penLimits.ts";

export const PEN_CONVERT_WARN = {
  rotateFlow: "Capas giradas dentro de un auto layout: Jav las gira desde su centro y quedan algo desplazadas respecto a Pen.",
  rotateAuto: "Capas giradas con tamaño automático (texto o contenido): su posición es aproximada.",
  groupEffects: "Los efectos (sombras, desenfoques) de los grupos de Pen no se traducen: en Jav un grupo no pinta.",
  vectorSize: "Un vector con tamaño automático usa medidas fijas en Jav. Revisa su tamaño.",
} as const;

/** Props comunes a todos los tipos: nombre, visibilidad, opacidad y posición. */
function common(raw: PenObj, parent: PenParentLayout, ctx: PenCtx): NodeInput {
  const out: NodeInput = { type: "frame" };
  const name = oneLine(str(raw.name) ?? "", 120);
  if (name) out.name = name;
  if (!penEnabled(raw, ctx)) out.visible = false;
  const opacity = penNum(raw.opacity, ctx);
  if (opacity !== undefined && opacity < 1) out.opacity = Math.max(0, opacity);
  return Object.assign(out, penPlacement(raw, parent, ctx));
}

/**
 * Caja numérica para `penTransform` (null si el tamaño depende del contenido). Un frame que abraza a hijos de
 * tamaño numérico se mide (`penHugMeasure`) aunque siga siendo `hug`.
 */
function numericBox(out: NodeInput, raw: PenObj, ctx: PenCtx): { x: number; y: number; w: number; h: number } | null {
  let w = out.width, h = out.height;
  if (out.type === "frame" && (w === "hug" || h === "hug")) {
    const m = penHugMeasure(raw, out, ctx);
    if (w === "hug") w = m.w;
    if (h === "hug") h = m.h;
  }
  return typeof w === "number" && typeof h === "number" ? { x: out.x ?? 0, y: out.y ?? 0, w, h } : null;
}

const fixedOr = (s: Size | undefined, fallback: Size): Size => s ?? fallback;

/**
 * Giro y volteo de un nodo ya dimensionado. Pen gira desde la esquina superior izquierda y Jav desde el centro:
 * la posición solo se puede corregir con caja numérica y fuera de un flujo (en un auto layout Jav ignora x/y).
 */
function transform(out: NodeInput, raw: PenObj, parent: PenParentLayout, ctx: PenCtx): void {
  const inFlow = isFlow(parent) && out.absolute !== true;
  if (raw.rotation === undefined && raw.flipX === undefined && raw.flipY === undefined) return;
  const box = inFlow ? null : numericBox(out, raw, ctx);
  const t = penTransform(raw, box, ctx);
  if (t.rotation !== undefined || t.flipX || t.flipY) {
    if (inFlow) ctx.warn(PEN_CONVERT_WARN.rotateFlow);
    else if (!box) ctx.warn(PEN_CONVERT_WARN.rotateAuto);
  }
  Object.assign(out, t);
}

/** Un nodo de Pen y su subárbol. `parent`: layout del padre (null = raíz o grupo, se coloca con x/y). */
function convert(raw: unknown, parent: PenParentLayout, parentCtx: PenCtx, container?: NodeInput): NodeInput | null {
  if (!isObj(raw)) return null;
  const ctx = withTheme(parentCtx, raw.theme);
  const type = str(raw.type);
  const out = common(raw, parent, ctx);
  const { w, h } = penBoxSize(raw, parent, ctx);
  const asset = penStaticAsset(raw);

  switch (type) {
    case "frame":
    case "variants": // La especificación: un `variants` tiene los defaults de un frame.
      Object.assign(out, { type: "frame" }, penFrameLayout(raw, w, h, ctx));
      if (raw.reusable === true) out.reusable = true;
      break;
    case "group":
      // Un grupo de Jav no tiene caja ni pinta: sus efectos se pierden (con aviso).
      out.type = "group";
      if (Object.keys(penEffects(raw, ctx)).length > 0) ctx.warn(PEN_CONVERT_WARN.groupEffects);
      break;
    case "script":
      if (!asset) return warnUnsupported(type, ctx);
      out.type = "rect";
      if (!ctx.images?.get(asset)) ctx.warn(`Script de Pen sin ejecutar. Exporta la capa como ${asset} y elige la carpeta de imágenes.`);
      break;
    case "rectangle":
      out.type = "rect";
      break;
    case "ellipse":
      Object.assign(out, penEllipse(raw, ctx));
      break;
    case "polygon": {
      const g = penPolygon(raw, ctx);
      if (!g) return null;
      Object.assign(out, g);
      break;
    }
    case "path": {
      const g = penPath(raw, ctx);
      if (!g) return null;
      Object.assign(out, g);
      break;
    }
    case "text":
      // El texto no lleva relleno de caja, trazo ni efectos en Jav (`penText` avisa). Con `fixed-width-height` su
      // caja es numérica y el giro se coloca exacto.
      Object.assign(out, penTextProps(raw, w, h, ctx));
      transform(out, raw, parent, ctx);
      return out;
    case "icon":
    case "icon_font":
      // Los iconos de Jav admiten sombras y desenfoques como cualquier capa.
      Object.assign(out, penIcon(raw, ctx), { width: fixedOr(w, 24), height: fixedOr(h, 24) }, penEffects(raw, ctx));
      transform(out, raw, parent, ctx);
      return out;
    case "note": {
      // La nota es un frame libre con su texto: se coloca como cualquier capa y no lleva pintura de Pen.
      const note = penNote(raw, ctx);
      if (!note) return null;
      Object.assign(out, note);
      transform(out, raw, parent, ctx);
      return out;
    }
    default:
      // PEN-TODO(penConvert): `ref` (Pen suele expandir las instancias al copiar), `browser`.
      return warnUnsupported(type, ctx);
  }

  if (out.type !== "frame" && out.type !== "group") {
    out.width = fixedOr(w, 0);
    out.height = fixedOr(h, 0);
    if (out.type === "path" || out.type === "polygon") {
      for (const axis of ["width", "height"] as const) {
        if (typeof out[axis] === "number") continue;
        const extent = out[axis] === "fill" ? vectorExtent(container, axis) : undefined;
        const natural = out.viewBox?.[axis === "width" ? 2 : 3];
        out[axis] = extent ?? natural ?? (typeof w === "number" ? w : typeof h === "number" ? h : 100);
        ctx.warn(PEN_CONVERT_WARN.vectorSize);
      }
    }
  }
  if (out.type !== "group") {
    // Los degradados viven en la caja normalizada: se les da la caja resuelta (también la medida de un `hug`).
    const box = numericBox(out, raw, ctx);
    const useRaster = asset && (type === "script" || ctx.images?.get(asset));
    const painted = useRaster ? { ...raw, fill: { type: "image", url: asset, mode: "stretch" } } : raw;
    if (asset && !useRaster) ctx.warn(`Para conservar el fondo de Pen, incluye ${asset} sin las capas de encima en la carpeta de imágenes.`);
    Object.assign(out, penPaintProps(painted, ctx, box ? { w: box.w, h: box.h } : { w: out.width, h: out.height }));
  }
  if (out.type === "frame" || out.type === "rect") {
    const r = penCornerRadius(raw, ctx);
    if (r !== undefined) out.radius = r;
  }
  transform(out, raw, parent, ctx);
  if ((out.type === "frame" || out.type === "group") && Array.isArray(raw.children)) {
    const layout = childLayoutOf(out);
    const kids = raw.children.map((c) => convert(c, layout, ctx, out)).filter((c): c is NodeInput => !!c);
    if (kids.length) out.children = kids;
    else if (out.type === "group") return null;
  }
  return out;
}

export interface PenConvertOptions {
  /** Variables del documento de Pen cuando el portapapeles las incluye. */
  vars?: PenVarTable | null;
  /** Imágenes de la carpeta elegida por la persona (spec 064 · imágenes). */
  images?: PenImages | null;
}

/**
 * Raíces copiadas en Pen → un nodo en `at` (varias van dentro de un grupo «Pegado de Pen» que conserva sus
 * posiciones relativas). Los ids de Pen se descartan: el editor asigna ids nuevos al pegar.
 */
export function penToPasteNode(roots: readonly unknown[], at: { x: number; y: number }, opts: PenConvertOptions = {}): { node: NodeInput; warnings: string[] } {
  const seen = new Map<string, number>();
  const ctx = createPenCtx((m) => seen.set(m, (seen.get(m) ?? 0) + 1), opts);
  checkPenTree(roots);
  const nodes = roots.map((r) => convert(r, null, ctx)).filter((n): n is NodeInput => !!n);
  if (nodes.length === 0) throw new Error("lo copiado no tiene capas que Jav pueda pegar");
  let node: NodeInput;
  if (nodes.length === 1) node = nodes[0]!;
  else {
    const minX = Math.min(...nodes.map((n) => n.x ?? 0)), minY = Math.min(...nodes.map((n) => n.y ?? 0));
    for (const n of nodes) {
      n.x = (n.x ?? 0) - minX;
      n.y = (n.y ?? 0) - minY;
    }
    node = { type: "group", name: "Pegado de Pen", children: nodes };
  }
  node.x = at.x;
  node.y = at.y;
  checkPenTree([node]);
  const warnings = [...seen].map(([m, n]) => (n > 1 ? `${m} (×${n})` : m));
  return { node, warnings };
}
