import { cellRoot, classifyOverflow, COMPARE_LIMITS, evaluateContrast, thumbScale, type CompareCell, type ContrastFinding, type ContrastSample, type MeasuredBox, type OverflowFinding } from "../../../core/model/responsiveCompare.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { waitForIcons } from "../../lib/canvasIcons.ts";
import { toSvg } from "html-to-image";
import { canvasPngBlob, loadImage, releaseCanvas, releaseImage } from "../../services/rasterize.ts";
import { withStage } from "../../services/screenshot.ts";
import { SYSTEM_FONT_NOTE, systemFontRule } from "./systemFonts.ts";

export interface CellResult {
  url: string;
  /** Tamaño CSS rasterizado de la raíz y si se recortó en alto por el tope. */
  width: number;
  height: number;
  rootHeight: number;
  heightCapped: boolean;
  responsive: boolean;
  viewportClip: number;
  overflowFindings: OverflowFinding[];
  contrast: ContrastFinding[];
  /** Textos evaluados con fondo sólido; los no evaluables se listan aparte en `contrast`. */
  contrastChecked: number;
  measuredTruncated: boolean;
  pinnedTheme: string[];
  imagesOmitted: number;
  /** Tablas, gráficos o texto en trazado que no caben en la lista de no evaluables. */
  unevaluatedOmitted: number;
  /** Textos no evaluados por el tope de muestras. */
  contrastSkipped: number;
  warnings: string[];
  ms: number;
}

/** Nombre visible por id, indexado una vez por vista (la medición consulta miles de elementos). */
function namesOf(root: JavNode): Map<string, string> {
  const names = new Map<string, string>();
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    const name = n.name ?? (n.type === "text" ? n.text?.slice(0, 40) : undefined);
    if (name) names.set(n.id, name);
    if (n.children) stack.push(...n.children);
  }
  return names;
}

let token = 0;

/**
 * Miniatura de la franja superior sin relayout: el SVG se genera con el tamaño real de la raíz (el clon conserva su
 * alto y su contenido alineado abajo sigue abajo) y solo se dibuja en el lienzo la franja de `cropHeight` px CSS.
 */
async function rasterTop(el: HTMLElement, width: number, height: number, cropHeight: number, scale: number, signal: AbortSignal): Promise<HTMLCanvasElement> {
  signal.throwIfAborted();
  const svg = await toSvg(el, { width, height, skipFonts: true });
  signal.throwIfAborted();
  const img = await loadImage(svg);
  const canvas = document.createElement("canvas");
  try {
    signal.throwIfAborted();
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(cropHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("el navegador no pudo crear el lienzo de la miniatura");
    // Origen en px CSS de la imagen del SVG (su tamaño intrínseco es width × height).
    ctx.drawImage(img, 0, 0, width, cropHeight, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch (error) {
    releaseCanvas(canvas);
    throw error;
  } finally {
    releaseImage(img);
  }
}

const painted = (cs: CSSStyleDeclaration) => (cs.backgroundImage && cs.backgroundImage !== "none" ? null : cs.backgroundColor);
const composited = (cs: CSSStyleDeclaration) =>
  Number(cs.opacity) < 1 || (cs.mixBlendMode && cs.mixBlendMode !== "normal") || (cs.filter && cs.filter !== "none") || (cs.backdropFilter && cs.backdropFilter !== "none");
const overlaps = (a: DOMRect, b: DOMRect) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

/**
 * Fondos de la capa hacia la raíz y, si algo compone de una forma que la cuenta no modela (opacidad, fusión, filtro,
 * capa de pintura no sólida o una hermana que se solapa con el texto en algún nivel), el motivo para no evaluar.
 */
function backgroundsOf(el: HTMLElement, stop: HTMLElement, imageBacked: ReadonlySet<string>): { backgrounds: (string | null)[]; unsupported?: string } {
  const out: (string | null)[] = [];
  const box = el.getBoundingClientRect();
  for (let node: HTMLElement | null = el; node; node = node === stop ? null : node.parentElement) {
    if (node.dataset.javId && imageBacked.has(node.dataset.javId)) return { backgrounds: out, unsupported: "fondo de imagen omitido en la comparación" };
    const cs = getComputedStyle(node);
    if (composited(cs)) return { backgrounds: out, unsupported: "opacidad, fusión o filtro en la capa o un antepasado" };
    for (const paint of node.querySelectorAll<HTMLElement>(":scope > [data-jav-paint]")) {
      const ps = getComputedStyle(paint);
      if (composited(ps)) return { backgrounds: out, unsupported: "capa de relleno con opacidad o fusión" };
      out.push(painted(ps));
    }
    out.push(painted(cs));
    if (node !== stop && node.parentElement) {
      for (const sibling of node.parentElement.children) {
        if (sibling === node || !(sibling instanceof HTMLElement) || sibling.hasAttribute("data-jav-paint")) continue;
        if (overlaps(box, sibling.getBoundingClientRect())) return { backgrounds: out, unsupported: "otra capa se superpone al texto" };
      }
    }
  }
  return { backgrounds: out.reverse() };
}

function measure(rootEl: HTMLElement, root: JavNode, imageBacked: ReadonlySet<string>) {
  const names = namesOf(root);
  const box = rootEl.getBoundingClientRect();
  const all = rootEl.querySelectorAll<HTMLElement>("[data-jav-id]");
  const truncated = all.length > COMPARE_LIMITS.maxMeasured;
  const boxes: MeasuredBox[] = [];
  const contrast: ContrastFinding[] = [];
  let checked = 0, samples = 0, skipped = 0;
  for (let i = 0; i < Math.min(all.length, COMPARE_LIMITS.maxMeasured); i++) {
    const el = all[i]!;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const id = el.dataset.javId ?? "";
    const who = { id, name: names.get(id) ?? id };
    const isText = el.dataset.javType === "text";
    boxes.push({ ...who, left: r.left - box.left, right: r.right - box.left, textOverflow: isText && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) });
    if (!isText) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || !el.textContent?.trim()) continue;
    if (samples >= COMPARE_LIMITS.maxContrastSamples || contrast.length >= COMPARE_LIMITS.maxFindings) { skipped++; continue; }
    samples++;
    const sample: ContrastSample = { ...who, color: cs.backgroundClip === "text" ? "" : cs.color, fontSize: parseFloat(cs.fontSize) || 16, fontWeight: Number(cs.fontWeight) || 400, ...backgroundsOf(el, rootEl, imageBacked) };
    const finding = evaluateContrast(sample);
    if (finding) contrast.push(finding);
    else checked++;
  }
  return { width: rootEl.offsetWidth, height: rootEl.offsetHeight, boxes, contrast, checked, skipped, truncated };
}

/**
 * Una vista: monta la raíz efímera en el escenario fuera de pantalla (cola serial compartida con las capturas), mide
 * desbordamiento y contraste en el DOM pintado y rasteriza una miniatura acotada. No toca el lienzo ni el documento.
 */
export async function captureCell(doc: JavDocument, pageId: string, pageName: string, source: JavNode, cell: CompareCell, signal: AbortSignal): Promise<CellResult> {
  const started = performance.now();
  const plan = cellRoot(doc, source, cell);
  // Id propio de la copia: la regla de fuentes no alcanza a otras capturas del escenario ni al lienzo.
  const rootToken = `jav-compare-${++token}`;
  const root = { ...plan.root, id: rootToken };
  const imageBacked = new Set(plan.imageBacked.map((id) => (id === plan.root.id ? rootToken : id)));
  const style = document.createElement("style");
  style.dataset.javCompareFonts = "";
  style.textContent = systemFontRule(rootToken);
  document.head.appendChild(style);
  // `withStage` puede rechazar por plazo o cancelación mientras el raster sigue: la regla se quita cuando acaba de verdad.
  let inner: Promise<unknown> = Promise.resolve();
  try {
  return await withStage(pageId, pageName, (world) => (inner = shoot(world)) as Promise<CellResult>, signal, root);
  } finally {
    void inner.catch(() => undefined).finally(() => style.remove());
  }
  async function shoot(world: HTMLElement): Promise<CellResult> {
    const el = world.querySelector<HTMLElement>(`:scope > [data-jav-id="${CSS.escape(rootToken)}"]`);
    if (!el) throw new Error("La raíz no llegó a montarse.");
    const warnings: string[] = [SYSTEM_FONT_NOTE];
    if (!(await waitForIcons(el, 2000))) warnings.push("Algunos iconos no cargaron a tiempo.");
    signal.throwIfAborted();
    const m = measure(el, { ...root, name: plan.root.name ?? plan.root.id }, imageBacked);
    const overflowFindings = classifyOverflow(m.width, cell.width, m.boxes, plan.viewportClip);
    const height = Math.min(m.height, COMPARE_LIMITS.maxRasterHeight);
    const scale = thumbScale(m.width, m.height);
    const canvas = await rasterTop(el, Math.max(1, m.width), Math.max(1, m.height), Math.max(1, height), scale, signal);
    let url: string | null = null;
    try {
      url = URL.createObjectURL(await canvasPngBlob(canvas, signal));
      // `withStage` puede haber rechazado ya por plazo o cancelación mientras esto seguía: nadie recogería la URL.
      signal.throwIfAborted();
      const result: CellResult = {
        url, width: m.width, height, rootHeight: m.height, heightCapped: m.height > height, responsive: plan.responsive,
        viewportClip: plan.viewportClip, overflowFindings, contrast: [...m.contrast, ...plan.unevaluated.map((u) => ({ kind: "unknown" as const, id: u.id, name: u.name, reason: `${u.kind}: contraste no medido` }))], contrastChecked: m.checked, contrastSkipped: m.skipped, measuredTruncated: m.truncated,
        unevaluatedOmitted: plan.unevaluatedTotal - plan.unevaluated.length,
        pinnedTheme: plan.pinnedTheme, imagesOmitted: plan.imagesOmitted, warnings, ms: Math.round(performance.now() - started),
      };
      url = null;
      return result;
    } finally {
      if (url) URL.revokeObjectURL(url);
      releaseCanvas(canvas);
    }
  }
}
