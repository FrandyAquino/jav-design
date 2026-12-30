import { cellRoot, classifyOverflow, COMPARE_LIMITS, FALLBACK_FONT, evaluateContrast, thumbScale, type CompareCell, type FontUsable, type ContrastFinding, type ContrastSample, type MeasuredBox, type OverflowFinding } from "../../../core/model/responsiveCompare.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { waitForIcons } from "../../lib/canvasIcons.ts";
import { googleFont } from "../../../core/render/googleFonts.ts";
import { chainIsLocal, parseUnicodeRange, type CoverageProbes } from "./fontCoverage.ts";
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
  fontFallbacks: string[];
  imagesOmitted: number;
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

const unquote = (family: string) => family.replace(/^["']|["']$/g, "");

/**
 * ¿El navegador pinta ya este texto con la fuente CSS completa sin pedir ningún archivo? Recorre la cadena por glifo
 * (`chainIsLocal`). Una familia del catálogo o del documento sin caras declaradas todavía no ha llegado: se trata como
 * una cara sin cargar que lo cubre todo.
 */
export function fontUsableIn(doc: JavDocument, fonts: FontFaceSet = document.fonts): FontUsable {
  const noLocal = (window as { __javCompareNoLocalFallback?: boolean }).__javCompareNoLocalFallback === true;
  const faces = [...fonts];
  const ctx = document.createElement("canvas").getContext("2d");
  const pending = (family: string) => !!googleFont(family) || Object.values(doc.fonts ?? {}).some((f) => f.family === family);
  return (font, text) => {
    const m = /^(italic\s+)?(\d+)\s+\d+px\s+(.+)$/.exec(font);
    if (!m || !ctx) return false;
    const style = m[1] ? "italic " : "", weight = m[2]!, chain = m[3]!;
    if (noLocal && chain.includes(`"${FALLBACK_FONT}"`)) return false;
    const width = (families: string, char: string) => { ctx.font = `${style}${weight} 72px ${families}`; return ctx.measureText(char).width; };
    const probes: CoverageProbes = {
      declaredRanges: (family) => {
        const own = faces.filter((face) => unquote(face.family) === family);
        if (!own.length) return pending(family) ? [[0, 0x10ffff]] : null;
        return own.flatMap((face) => parseUnicodeRange(face.unicodeRange));
      },
      loaded: (family, char) => faces.some((face) => unquote(face.family) === family) && fonts.check(`${style}${weight} 16px "${family}"`, char),
      // Si la familia tiene el glifo, el ancho no depende de la genérica de detrás; si coincide con las genéricas
      // solas, no lo tiene. Solo se mide con caras locales o ya cargadas: no dispara descargas.
      localHas: (family, char) => {
        const a = width(`"${family}", monospace`, char), b = width(`"${family}", serif`, char);
        return a === b && !(a === width("monospace", char) && b === width("serif", char));
      },
    };
    try {
      return chainIsLocal(chain, text, probes);
    } catch {
      return false;
    }
  };
}

let fallbackFace: Promise<boolean> | null = null;
/**
 * La reserva es una cara solo `local()`, registrada una vez. Sin ella (o con `window.__javCompareNoLocalFallback` en las
 * pruebas del navegador) la cadena de reserva no cuenta como pintable y la vista que la necesite se rechaza.
 */
export function ensureFallbackFace(): Promise<boolean> {
  fallbackFace ??= (async () => {
    const face = new FontFace(FALLBACK_FONT, "local('Arial'), local('Helvetica Neue'), local('Helvetica'), local('Liberation Sans'), local('DejaVu Sans'), local('Noto Sans'), local('Segoe UI')");
    try {
      await face.load();
      document.fonts.add(face);
      return true;
    } catch {
      return false;
    }
  })();
  return fallbackFace;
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
  await ensureFallbackFace();
  signal.throwIfAborted();
  const plan = cellRoot(doc, source, cell, fontUsableIn(doc));
  return withStage(pageId, pageName, async (world) => {
    const el = world.querySelector<HTMLElement>(`:scope > [data-jav-id="${CSS.escape(plan.root.id)}"]`);
    if (!el) throw new Error("La raíz no llegó a montarse.");
    const warnings: string[] = ["Miniatura con fuentes del sistema: no se incrustan ni descargan fuentes. La medición usa las ya cargadas."];
    if (!(await waitForIcons(el, 2000))) warnings.push("Algunos iconos no cargaron a tiempo.");
    signal.throwIfAborted();
    const m = measure(el, plan.root, new Set(plan.imageBacked));
    const overflow = classifyOverflow(m.width, cell.width, m.boxes, plan.viewportClip);
    const height = Math.min(m.height, COMPARE_LIMITS.maxRasterHeight);
    const scale = thumbScale(m.width, m.height);
    const canvas = await rasterCanvas(el, { pixelRatio: scale, width: Math.max(1, m.width), height: Math.max(1, height), skipFonts: true }, signal);
    let url: string | null = null;
    try {
      url = URL.createObjectURL(await canvasPngBlob(canvas, signal));
      // `withStage` puede haber rechazado ya por plazo o cancelación mientras esto seguía: nadie recogería la URL.
      signal.throwIfAborted();
      const result: CellResult = {
        url, width: m.width, height, rootHeight: m.height, heightCapped: m.height > height, responsive: plan.responsive,
        viewportClip: plan.viewportClip, overflow, contrast: [...m.contrast, ...plan.unevaluated.map((u) => ({ kind: "unknown" as const, id: u.id, name: u.name, reason: `${u.kind}: contraste no medido` }))], contrastChecked: m.checked, contrastSkipped: m.skipped, measuredTruncated: m.truncated,
        pinnedTheme: plan.pinnedTheme, fontFallbacks: plan.fontFallbacks, imagesOmitted: plan.imagesOmitted, warnings, ms: Math.round(performance.now() - started),
      };
      url = null;
      return result;
    } finally {
      if (url) URL.revokeObjectURL(url);
      releaseCanvas(canvas);
    }
  }, signal, plan.root);
}
