import { PPTX_LIMITS, parsePptxScene, pptxDocumentJson, type PptxObject, type PptxScene } from "../../core/export/pptxScene.ts";
import { slidesOf } from "../../core/model/slides.ts";
import { expandInstance } from "../../core/render/resolve.ts";
import type { JavNode } from "../../core/model/types.ts";
import { waitForIcons } from "../lib/canvasIcons.ts";
import { linearMatrixOf } from "../lib/dom.ts";
import { useEditor } from "../state/store.ts";
import { waitForFonts } from "./fonts.ts";
import { rasterPng } from "./rasterize.ts";
import { withStage } from "./screenshot.ts";

export interface PptxSceneRequest { docId: string; pageId: string; revision: string; documentHash: string }
const hash = async (value: unknown) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pptxDocumentJson(value))))].map((n) => n.toString(16).padStart(2, "0")).join("");
function color(css: string): string | undefined {
  const m = css.match(/^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)$/);
  if (!m) return undefined;
  return m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, "0")).join("");
}
const alpha = (css: string) => Number(css.match(/^rgba\(.*?,\s*([\d.]+)\)$/)?.[1] ?? 1);
const transparent = (s: string) => s === "transparent" || s === "rgba(0, 0, 0, 0)";
const directNodes = (el: HTMLElement): HTMLElement[] => [...el.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.hasAttribute("data-jav-id"));
function readsOutside(el: HTMLElement): boolean {
  const cs = getComputedStyle(el);
  if (cs.mixBlendMode !== "normal" || cs.backdropFilter !== "none") return true;
  // Estos contextos componen sus descendientes juntos: basta rasterizar ese subárbol al visitarlo.
  if (cs.isolation === "isolate" || cs.transform !== "none" || Number(cs.opacity) < 1) return false;
  return directNodes(el).some(readsOutside);
}

/** Usa el escenario y NodeView existentes: flex, hug/fill, instancias y temas los resuelve Chromium. */
export async function capturePptxScene(request: PptxSceneRequest, signal: AbortSignal): Promise<PptxScene> {
  const initial = useEditor.getState();
  const doc = initial.doc;
  if (!doc || initial.docId !== request.docId || Object.keys(initial.patches).length || initial.editingText) throw new Error("Termina la edición actual antes de exportar PPTX");
  if (await hash(doc) !== request.documentHash) throw new Error("La revisión del editor no coincide con el documento solicitado");
  const controller = new AbortController();
  const abort = () => controller.abort(new Error("Exportación PPTX cancelada o documento cambiado"));
  const check = () => { signal.throwIfAborted(); controller.signal.throwIfAborted(); if (useEditor.getState().doc !== doc || useEditor.getState().docId !== request.docId || Object.keys(useEditor.getState().patches).length) { abort(); controller.signal.throwIfAborted(); } };
  const unsubscribe = useEditor.subscribe((s) => { if (s.doc !== doc || s.docId !== request.docId || Object.keys(s.patches).length || s.editingText) abort(); });
  signal.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, PPTX_LIMITS.timeoutMs);
  const page = doc.pages.find((p) => p.id === request.pageId);
  if (!page) { clearTimeout(timer); unsubscribe(); signal.removeEventListener("abort", abort); throw new Error("Página de PPTX inexistente"); }
  let objects = 0, bytes = 0;
  const warnings = new Set<string>(["Las fuentes deben estar instaladas en PowerPoint; puede variar el ajuste del texto."]);
  const names = new Map<string, string>();
  const collect = (nodes: readonly JavNode[], depth = 0) => {
    if (depth > 100 || names.size > PPTX_LIMITS.objects) throw new Error("Demasiadas capas o instancias para PPTX");
    for (const n of nodes) {
      names.set(n.id, n.name || n.id);
      if (names.size > PPTX_LIMITS.objects) throw new Error("Demasiadas capas o instancias para PPTX");
      const expanded = n.type === "instance" ? expandInstance(doc, n) : n;
      if (expanded?.children) collect(expanded.children, depth + 1);
    }
  };
  try {
    collect(page.children);
    return await withStage(page.id, page.name, async (world) => {
      check();
      if (world.querySelectorAll("[data-jav-id]").length > PPTX_LIMITS.objects) throw new Error("Demasiados nodos renderizados para PPTX");
      await waitForFonts(world);
      if (!await waitForIcons(world)) throw new Error("Los iconos no terminaron de cargar para PPTX");
      check();
      // La petición del puente también lleva type/reqId; no forman parte de la escena estricta.
      const scene: PptxScene = { docId: request.docId, pageId: request.pageId, revision: request.revision, documentHash: request.documentHash, slides: [], warnings: [] };
      for (const slide of slidesOf(doc, page.id)) {
        const root = [...world.children].find((c): c is HTMLElement => c instanceof HTMLElement && c.dataset.javId === slide.id);
        if (!root) throw new Error(`No se pudo medir «${slide.name}»`);
        const origin = root.getBoundingClientRect();
        const output: PptxScene["slides"][number] = { id: slide.id, name: slide.name, width: origin.width, height: origin.height, objects: [] };
        const add = (o: PptxObject) => {
          if (++objects > PPTX_LIMITS.objects) throw new Error("Demasiados objetos para PPTX");
          bytes += o.kind === "image" ? o.data.length : o.kind === "text" ? o.text.length * 4 : 200;
          if (bytes > PPTX_LIMITS.totalBytes) throw new Error("La captura PPTX supera el tamaño máximo");
          output.objects.push(o);
        };
        const raster = async (el: HTMLElement, name: string) => {
          check();
          const rect = el.getBoundingClientRect();
          let left = rect.left, top = rect.top, right = rect.right, bottom = rect.bottom;
          let pad = 0;
          for (const child of [el, ...el.querySelectorAll<HTMLElement>("*")]) {
            // defs no pinta: su caja (0,0) no pertenece a la escena montada fuera de pantalla.
            if (child.closest("defs")) continue;
            const box = child.getBoundingClientRect();
            const cs = getComputedStyle(child);
            if (cs.display === "none" || cs.visibility === "hidden") continue;
            left = Math.min(left, box.left); top = Math.min(top, box.top); right = Math.max(right, box.right); bottom = Math.max(bottom, box.bottom);
            // Cota conservadora para sombras/filtros: incluye desplazamiento, dispersión y 3 radios de desenfoque.
            const lengths = `${cs.boxShadow} ${cs.filter} ${cs.outlineWidth} ${cs.outlineOffset}`.match(/-?[\d.]+px/g) ?? [];
            pad = Math.max(pad, lengths.reduce((sum, n) => sum + Math.abs(parseFloat(n)) * 3, 0));
          }
          left -= pad; top -= pad; right += pad; bottom += pad;
          const width = Math.ceil(right - left), height = Math.ceil(bottom - top);
          if (width > PPTX_LIMITS.side || height > PPTX_LIMITS.side || width * height > 32000000) throw new Error(`«${name}»: captura demasiado grande para PPTX`);
          const host = document.createElement("div");
          host.style.cssText = `position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;pointer-events:none;`;
          // El nodo serializado necesita origen local: clonar el host conservaría left:-100000 y produciría un PNG vacío.
          const box = document.createElement("div");
          box.style.cssText = `position:relative;width:${width}px;height:${height}px;`;
          const clone = el.cloneNode(true) as HTMLElement;
          const m = linearMatrixOf(el);
          Object.assign(clone.style, { position: "absolute", margin: "0", flex: "none", width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px`, left: `${rect.left + rect.width / 2 - left - el.offsetWidth / 2}px`, top: `${rect.top + rect.height / 2 - top - el.offsetHeight / 2}px`, transformOrigin: "50% 50%", transform: `matrix(${m[0]},${m[1]},${m[2]},${m[3]},0,0)` });
          box.append(clone); host.append(box); document.body.append(host);
          const remove = () => host.remove();
          controller.signal.addEventListener("abort", remove, { once: true });
          try {
            const data = await rasterPng(box, { pixelRatio: 1, width, height });
            check();
            add({ kind: "image", name, x: left - origin.left, y: top - origin.top, width, height, rotation: 0, opacity: 1, data });
            const layers = [el, ...el.querySelectorAll<HTMLElement>("[data-jav-id]")].map((n) => names.get(n.dataset.javId!) ?? n.dataset.javId).filter(Boolean).join(", ").slice(0, 700);
            warnings.add(`«${name}»: subárbol rasterizado por efectos, recorte o contenido no representable. Capas: ${layers}`);
          } finally { controller.signal.removeEventListener("abort", remove); remove(); }
        };
        const visit = async (el: HTMLElement, inheritedOpacity = 1): Promise<void> => {
          check();
          const cs = getComputedStyle(el);
          if (cs.display === "none" || cs.visibility === "hidden") return;
          const id = el.dataset.javId!;
          const name = names.get(id) ?? id;
          const kind = el.dataset.javType;
          const children = directNodes(el);
          const rect = el.getBoundingClientRect();
          if (!rect.width || !rect.height) return;
          const m = linearMatrixOf(el);
          const simpleMatrix = Math.abs(Math.hypot(m[0], m[1]) - 1) < 0.001 && Math.abs(Math.hypot(m[2], m[3]) - 1) < 0.001 && m[0] * m[3] - m[1] * m[2] > 0.999;
          const border = parseFloat(cs.borderTopWidth);
          const fill = color(cs.backgroundColor);
          const stroke = color(cs.borderTopColor);
          const clips = cs.overflowX !== "visible" || cs.overflowY !== "visible";
          const radius = parseFloat(cs.borderTopLeftRadius) || 0;
          const overflowing = clips && [...el.querySelectorAll<HTMLElement>("[data-jav-id]")].some((c) => {
            const r = c.getBoundingClientRect();
            if (r.left < rect.left - 0.1 || r.top < rect.top - 0.1 || r.right > rect.right + 0.1 || r.bottom > rect.bottom + 0.1) return true;
            // El PPTX no recorta hijos a esquinas redondas: conservar juntos los que alcanzan una esquina.
            return radius > 0 && (r.left < rect.left + radius || r.right > rect.right - radius) && (r.top < rect.top + radius || r.bottom > rect.bottom - radius);
          });
          const unevenRadius = kind !== "ellipse" && [cs.borderTopRightRadius, cs.borderBottomLeftRadius, cs.borderBottomRightRadius].some((v) => v !== cs.borderTopLeftRadius);
          const dependent = children.some(readsOutside);
          const unsupported = el.hasAttribute("data-jav-data") || !simpleMatrix || !["text", "frame", "group", "rect", "ellipse"].includes(kind ?? "") || cs.filter !== "none" || cs.backdropFilter !== "none" || cs.mixBlendMode !== "normal" || cs.clipPath !== "none" || cs.maskImage !== "none" || cs.boxShadow !== "none" || cs.outlineStyle !== "none" || cs.backgroundImage !== "none" || el.querySelector(":scope > [data-jav-paint]") || overflowing || unevenRadius || dependent || (!fill && !transparent(cs.backgroundColor)) || (children.length > 0 && Number(cs.opacity) < 1) || (border > 0 && (!stroke || [cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].some((v) => parseFloat(v) !== border)));
          if (unsupported) { await raster(el, name); return; }
          const opacity = inheritedOpacity * Number(cs.opacity);
          const width = parseFloat(cs.width) + (cs.boxSizing === "border-box" ? 0 : parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + border * 2);
          const height = parseFloat(cs.height) + (cs.boxSizing === "border-box" ? 0 : parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + border * 2);
          const box = { name, x: rect.left + rect.width / 2 - width / 2 - origin.left, y: rect.top + rect.height / 2 - height / 2 - origin.top, width, height, rotation: Math.atan2(m[1], m[0]) * 180 / Math.PI, opacity };
          if (kind === "text") {
            // U9: los trozos de `RunsText` (un nivel de `span[data-jav-run]`) van como trozos de texto editables.
            // Con recorte (p. ej. `maxLines`, que mete el texto en otro span) sigue el raster: el PPTX no recorta y
            // mostraría el texto oculto.
            const parts = clips ? null : richParts(el);
            if (!color(cs.color) || (el.querySelector("span") && !parts) || cs.textTransform !== "none") { await raster(el, name); return; }
            add({ ...box, ...(parts ? { parts } : {}), opacity: opacity * alpha(cs.color), kind: "text", text: el.textContent ?? "", margin: [parseFloat(cs.paddingTop), parseFloat(cs.paddingRight), parseFloat(cs.paddingBottom), parseFloat(cs.paddingLeft)], fontFace: cs.fontFamily.split(",")[0]!.replace(/["']/g, "").trim(), fontSize: parseFloat(cs.fontSize), color: color(cs.color)!, bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle === "italic", underline: cs.textDecorationLine.includes("underline"), strike: cs.textDecorationLine.includes("line-through"), valign: cs.justifyContent === "center" ? "middle" : cs.justifyContent === "flex-end" ? "bottom" : "top", align: ["left", "center", "right", "justify"].includes(cs.textAlign) ? cs.textAlign as "left" | "center" | "right" | "justify" : "left", lineSpacing: parseFloat(cs.lineHeight) || undefined, charSpacing: parseFloat(cs.letterSpacing) || undefined });
          } else if (fill || border > 0) {
            add({ ...box, kind: "shape", shape: kind === "ellipse" ? "ellipse" : radius ? "roundRect" : "rect", fill, fillOpacity: alpha(cs.backgroundColor), strokeOpacity: alpha(cs.borderTopColor), ...(border > 0 ? { stroke, strokeWidth: border } : {}), radius });
          }
          for (const child of children) await visit(child, opacity);
        };
        await visit(root);
        const source = page.children.find((n) => n.id === slide.id);
        if (source?.slideTransition) warnings.add(`«${slide.name}»: las transiciones y Smart Animate no se exportan a PowerPoint`);
        scene.slides.push(output);
      }
      check();
      scene.warnings = [...warnings];
      return parsePptxScene(scene);
    }, controller.signal);
  } finally { clearTimeout(timer); unsubscribe(); signal.removeEventListener("abort", abort); }
}

/** Trozos de un texto con tramos (U9) con su formato calculado; null si el contenido no es solo texto y trozos. */
function richParts(outer: Element): { text: string; bold: boolean; italic: boolean; underline: boolean }[] | null {
  if (!outer.querySelector("span[data-jav-run]")) return null;
  // Solo el contenedor directo de `RunsText`: dentro del span de `maxLines` (texto truncado) se rasteriza.
  const el = outer.querySelector(":scope > span[data-jav-runs]");
  if (!el) return null;
  const parts: { text: string; bold: boolean; italic: boolean; underline: boolean }[] = [];
  // `text-decoration` no se hereda en el estilo calculado: el subrayado del nodo vale para todos sus trozos.
  const nodeUnderline = getComputedStyle(outer).textDecorationLine.includes("underline");
  for (const child of el.childNodes) {
    const isRun = child instanceof HTMLElement && child.tagName === "SPAN" && child.hasAttribute("data-jav-run") && child.children.length === 0;
    if (!isRun && child.nodeType !== Node.TEXT_NODE) return null;
    const host = isRun ? child : el;
    const cs = getComputedStyle(host);
    const text = child.textContent ?? "";
    if (text) parts.push({ text, bold: Number(cs.fontWeight) >= 600, italic: cs.fontStyle === "italic", underline: nodeUnderline || cs.textDecorationLine.includes("underline") });
  }
  return parts.length && parts.length <= 256 ? parts : null;
}
