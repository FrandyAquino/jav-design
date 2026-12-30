import { cellRoot, classifyOverflow, COMPARE_LIMITS, evaluateContrast, thumbScale, type CompareCell, type ContrastFinding, type ContrastSample, type MeasuredBox, type OverflowFinding } from "../../../core/model/responsiveCompare.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { waitForIcons } from "../../lib/canvasIcons.ts";
import { waitForFonts } from "../../services/fonts.ts";
import { canvasPngBlob, rasterCanvas, releaseCanvas } from "../../services/rasterize.ts";
import { withStage } from "../../services/screenshot.ts";

export interface CellResult {
  url: string;
  /** Tamaño CSS rasterizado de la raíz y si se recortó en alto por el tope. */
  width: number;
  height: number;
  rootHeight: number;
  heightCapped: boolean;
  responsive: boolean;
  viewportClip: number;
  overflow: OverflowFinding[];
  contrast: ContrastFinding[];
  /** Textos evaluados con fondo sólido; los no evaluables se listan aparte en `contrast`. */
  contrastChecked: number;
  measuredTruncated: boolean;
  pinnedTheme: string[];
  warnings: string[];
  ms: number;
}

const nameOf = (el: HTMLElement, root: JavNode) => {
  const id = el.dataset.javId ?? "";
  return { id, name: lookupName(root, id) ?? id };
};
function lookupName(root: JavNode, id: string): string | undefined {
  const stack = [root];
  while (stack.length) {
    const n = stack.pop()!;
    if (n.id === id) return n.name ?? (n.type === "text" ? n.text?.slice(0, 40) : undefined);
    if (n.children) stack.push(...n.children);
  }
  return undefined;
}

/** Fondos computados del texto hacia la raíz; `null` si una capa pinta imagen o degradado. */
function backgroundsOf(el: HTMLElement, stop: HTMLElement): (string | null)[] {
  const out: (string | null)[] = [];
  for (let node: HTMLElement | null = el; node; node = node === stop ? null : node.parentElement) {
    const cs = getComputedStyle(node);
    if (cs.backgroundImage && cs.backgroundImage !== "none") out.push(null);
    else if (cs.backgroundColor) out.push(cs.backgroundColor);
    // Las capas de pintura (spec 012) son hermanas previas sin id: cuentan como fondo del padre.
    for (const paint of node.querySelectorAll<HTMLElement>(":scope > [data-jav-paint]")) {
      const ps = getComputedStyle(paint);
      out.push(ps.backgroundImage && ps.backgroundImage !== "none" ? null : ps.backgroundColor);
    }
  }
  return out.reverse();
}

function measure(rootEl: HTMLElement, root: JavNode) {
  const box = rootEl.getBoundingClientRect();
  const all = rootEl.querySelectorAll<HTMLElement>("[data-jav-id]");
  const truncated = all.length > COMPARE_LIMITS.maxMeasured;
  const boxes: MeasuredBox[] = [];
  const contrast: ContrastFinding[] = [];
  let checked = 0;
  for (let i = 0; i < Math.min(all.length, COMPARE_LIMITS.maxMeasured); i++) {
    const el = all[i]!;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    const who = nameOf(el, root);
    const isText = el.dataset.javType === "text";
    boxes.push({ ...who, left: r.left - box.left, right: r.right - box.left, textOverflow: isText && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) });
    if (!isText || contrast.length >= COMPARE_LIMITS.maxFindings) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || !el.textContent?.trim()) continue;
    const sample: ContrastSample = { ...who, color: cs.backgroundClip === "text" ? "" : cs.color, fontSize: parseFloat(cs.fontSize) || 16, fontWeight: Number(cs.fontWeight) || 400, backgrounds: backgroundsOf(el, rootEl) };
    const finding = evaluateContrast(sample);
    if (finding) contrast.push(finding);
    else checked++;
  }
  return { width: rootEl.offsetWidth, height: rootEl.offsetHeight, boxes, contrast, checked, truncated };
}

/**
 * Una vista: monta la raíz efímera en el escenario fuera de pantalla (cola serial compartida con las capturas), mide
 * desbordamiento y contraste en el DOM pintado y rasteriza una miniatura acotada. No toca el lienzo ni el documento.
 */
export async function captureCell(doc: JavDocument, pageId: string, pageName: string, source: JavNode, cell: CompareCell, signal: AbortSignal): Promise<CellResult> {
  const started = performance.now();
  const plan = cellRoot(doc, source, cell);
  return withStage(pageId, pageName, async (world) => {
    const el = world.querySelector<HTMLElement>(`:scope > [data-jav-id="${CSS.escape(plan.root.id)}"]`);
    if (!el) throw new Error("La raíz no llegó a montarse.");
    const warnings: string[] = [];
    // Solo esperar a lo ya pedido por el lienzo: no se cargan fuentes nuevas para comparar.
    const [fonts, icons] = await Promise.all([waitForFonts(el, 2000), waitForIcons(el, 2000)]);
    if (!fonts) warnings.push("Fuentes no confirmadas: el texto puede usar la reserva.");
    if (!icons) warnings.push("Algunos iconos no cargaron a tiempo.");
    signal.throwIfAborted();
    const m = measure(el, plan.root);
    const overflow = classifyOverflow(m.width, cell.width, m.boxes, plan.viewportClip);
    const height = Math.min(m.height, COMPARE_LIMITS.maxRasterHeight);
    const scale = thumbScale(m.width, m.height);
    const canvas = await rasterCanvas(el, { pixelRatio: scale, width: Math.max(1, m.width), height: Math.max(1, height), cacheBust: false }, signal);
    try {
      const blob = await canvasPngBlob(canvas, signal);
      return {
        url: URL.createObjectURL(blob), width: m.width, height, rootHeight: m.height, heightCapped: m.height > height, responsive: plan.responsive,
        viewportClip: plan.viewportClip, overflow, contrast: m.contrast, contrastChecked: m.checked, measuredTruncated: m.truncated,
        pinnedTheme: plan.pinnedTheme, warnings, ms: Math.round(performance.now() - started),
      };
    } finally {
      releaseCanvas(canvas);
    }
  }, signal, plan.root);
}
