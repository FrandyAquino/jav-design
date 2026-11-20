import type { RenderResources } from "./resources.ts";
/**
 * Render de máscaras (spec 023 · D8). Puro: lo usan `nodeStyle` (canvas y HTML) y `exportReact`.
 *
 * - El **hijo máscara** (primer hijo de un `group` con `mask: true`) se pinta con `visibility: hidden`: sigue
 *   ocupando su sitio y midiéndose, pero su relleno, borde y efectos no se ven.
 * - El **grupo** recorta a todos sus hijos:
 *   - forma (rect, ellipse, path, polygon, star): `clip-path: path(…)` con el contorno de la máscara en px del
 *     grupo (su `x`/`y` y su rotación/volteo desde el centro, como `transformCss`);
 *   - imagen: `mask-image: url(…)` estirada a la caja sin girar de la máscara (o a la imagen completa si tiene
 *     `crop`), en su `x`/`y`.
 * - Máscara oculta (`visible: false`): el grupo no recorta (como Figma).
 *
 * Contrato de seguridad: el `d` del `clip-path` sale de `pathD` y se comprueba con `PATH_D_SAFE`; la URL de
 * `mask-image`, de `safeSrc`, escapada igual que `backgroundImage`; el resto son números formateados con `fmt`.
 */
import { cropImgBox, isValidCrop } from "../model/crop.ts";
import { isMaskType, maskOf } from "../model/mask.ts";
import { fmt, pathD, PATH_D_SAFE, type Vec } from "../model/path.ts";
import { shapeOutline, type ShapeRadius } from "../model/shapes.ts";
import { nodeMatrix } from "../model/transform.ts";
import type { FillRule, JavNode, ParentLayout, SubPath, ThemeModes } from "../model/types.ts";
import { resolveNumber } from "./resolve.ts";
import { applyTheme, defaultModes } from "./theme.ts";
// Ciclo de módulos con style.ts (como paint.ts): solo se usan funciones en llamada, nunca al cargar.
import { safeSrc, type Css } from "./style.ts";
import { vectorClipPath } from "./vector.ts";

/** ¿El nodo es la máscara de su grupo? (`normalizeMasks` garantiza que solo el primer hijo la lleva.) */
export function isMaskChild(node: JavNode, parentLayout: ParentLayout): boolean {
  return parentLayout === "group" && node.mask === true && isMaskType(node.type);
}

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Tamaño por defecto de las formas e imágenes (el mismo que `defaultSize` de style.ts para estos tipos). */
const defaultAxis = (node: JavNode, axis: "width" | "height") => (node.type === "image" ? (axis === "width" ? 240 : 160) : 100);

/**
 * Tamaño numérico de un eje de la máscara; `null` si es `hug`/`fill` (dentro de un grupo no hay caja que llenar
 * y una forma sin contenido no tiene tamaño propio: sin un número no hay recorte fiable, así que no se recorta).
 */
function axisSize(node: JavNode, axis: "width" | "height"): number | null {
  const v = node[axis];
  if (v === undefined) return defaultAxis(node, axis);
  return finite(v) && v >= 0 ? v : null;
}

/** Radio del rect (número o uno por esquina) con sus `$variables` resueltas en los modos de la máscara. */
function radiusOf(doc: RenderResources, node: JavNode, m: ThemeModes | undefined): ShapeRadius {
  const r = node.radius;
  const one = (v: unknown) => Math.max(0, resolveNumber(doc, v, 0, m));
  if (Array.isArray(r) && r.length === 4) return [one(r[0]), one(r[1]), one(r[2]), one(r[3])];
  return one(Array.isArray(r) ? r[0] : r);
}

/** Subtrayectos con forma válida (un documento manipulado no debe romper el render). */
function sanePaths(paths: unknown): SubPath[] {
  if (!Array.isArray(paths)) return [];
  return paths.filter(
    (sp): sp is SubPath => !!sp && typeof sp === "object" && Array.isArray((sp as SubPath).points) && (sp as SubPath).points.every((p) => !!p && finite(p.x) && finite(p.y)),
  );
}

/** px de la caja de la máscara → px del grupo: rotación/volteo desde el centro y luego su `x`/`y`. */
function toGroup(node: JavNode, w: number, h: number): (p: Vec) => Vec {
  const [a, b, c, d] = nodeMatrix(node);
  const cx = w / 2;
  const cy = h / 2;
  const tx = (finite(node.x) ? node.x : 0) + cx;
  const ty = (finite(node.y) ? node.y : 0) + cy;
  return (p) => {
    const x = p.x - cx;
    const y = p.y - cy;
    return { x: a * x + c * y + tx, y: b * x + d * y + ty };
  };
}

/** `clip-path` de una máscara de forma, o `null` si no hay geometría. */
function shapeClip(doc: RenderResources, mask: JavNode, m: ThemeModes | undefined, w: number, h: number): Css | null {
  const radius = mask.type === "rect" ? radiusOf(doc, mask, m) : Math.max(0, resolveNumber(doc, Array.isArray(mask.radius) ? mask.radius[0] : mask.radius, 0, m));
  const source = mask.type === "path" ? { ...mask, paths: sanePaths(mask.paths) } : mask;
  let paths: SubPath[] | null;
  try {
    paths = shapeOutline(source, w, h, radius);
  } catch {
    return null;
  }
  if (!paths) return null;
  // Una transformación afín lleva puntos y manejadores igual: `pathD` mapea cada punto de control absoluto.
  const d = pathD(paths, toGroup(mask, w, h));
  if (!d || !PATH_D_SAFE.test(d)) return null;
  const rule: FillRule = mask.type === "path" && mask.fillRule === "evenodd" ? "evenodd" : "nonzero";
  return { clipPath: vectorClipPath(rule, d) };
}

/** `mask-*` de una máscara de imagen (caja sin girar), o `null` sin imagen segura. */
function imageMask(doc: RenderResources, mask: JavNode, m: ThemeModes | undefined, w: number, h: number): Css | null {
  const src = safeSrc(doc, mask.src, m);
  if (!src) return null;
  let x = finite(mask.x) ? mask.x : 0;
  let y = finite(mask.y) ? mask.y : 0;
  let iw = w;
  let ih = h;
  if (isValidCrop(mask.crop)) {
    // La imagen completa, desplazada para que la parte recortada coincida con la caja (como en el `<img>` de React).
    const box = cropImgBox(mask.crop);
    x += (box.left / 100) * w;
    y += (box.top / 100) * h;
    iw = (box.width / 100) * w;
    ih = (box.height / 100) * h;
  }
  return {
    maskImage: `url("${src.replace(/"/g, "%22")}")`,
    maskSize: `${fmt(iw)}px ${fmt(ih)}px`,
    maskPosition: `${fmt(x)}px ${fmt(y)}px`,
    maskRepeat: "no-repeat",
    maskMode: "alpha",
  };
}

/**
 * CSS que recorta un grupo de máscara (`clipPath`, o `maskImage`/`maskSize`/`maskPosition`/`maskRepeat`/`maskMode`),
 * o `null` si el grupo no tiene máscara, está oculta o no tiene geometría. `modes` son los del propio grupo (con
 * su `theme` ya aplicado); el `theme` de la máscara se aplica aquí.
 */
export function maskGroupCss(doc: RenderResources, group: JavNode, modes?: ThemeModes): Css | null {
  const mask = maskOf(group);
  if (!mask || mask.visible === false) return null;
  const w = axisSize(mask, "width");
  const h = axisSize(mask, "height");
  if (w === null || h === null) return null;
  const m = mask.theme ? applyTheme(doc, modes ?? defaultModes(doc), mask.theme) : modes;
  return mask.type === "image" ? imageMask(doc, mask, m, w, h) : shapeClip(doc, mask, m, w, h);
}

/** Copia `-webkit-mask-*` de un CSS con `mask-*` (HTML exportado: navegadores sin la forma sin prefijo). */
export function webkitMaskCss(css: Css): Css {
  const out: Css = {};
  if (css.maskImage !== undefined) out.WebkitMaskImage = css.maskImage;
  if (css.maskSize !== undefined) out.WebkitMaskSize = css.maskSize;
  if (css.maskPosition !== undefined) out.WebkitMaskPosition = css.maskPosition;
  if (css.maskRepeat !== undefined) out.WebkitMaskRepeat = css.maskRepeat;
  return out;
}
