/** Entrada exclusiva del build privado de qa-selection-raster; no se importa desde el editor de producción. */
import { selectionRasterCanvas, SelectionRasterUnsupportedError } from "../../src/editor/services/selectionRaster.ts";
import { selectionRegion, selectionScale } from "../../src/editor/services/screenshot.ts";
import { rasterCanvas } from "../../src/editor/services/rasterize.ts";
import { useEditor } from "../../src/editor/state/store.ts";
import { worldEl } from "../../src/editor/lib/dom.ts";
import { withMaterialized, materialize } from "../../src/editor/lib/canvasMount.ts";
import { waitForFonts } from "../../src/editor/services/fonts.ts";
import { waitForIcons } from "../../src/editor/lib/canvasIcons.ts";
import { resolveColor } from "../../src/core/render/resolve.ts";

export interface RasterRegion { x: number; y: number; w: number; h: number }
export interface RasterShot { png: string; ms: number; width: number; height: number; elements: number; region: RasterRegion }
export interface PixelRegion extends RasterRegion { name: string }
export interface PixelDiff { differentPixels: number; totalPixels: number; meanAbs: number; max: number; alpha: number }
export interface Comparison { whole: PixelDiff; regions: Record<string, PixelDiff> }

export function select(ids: string[]) { useEditor.getState().setSelection(ids); }
export function changePage(index: number) { const s = useEditor.getState(); s.setPage(s.doc!.pages[index]!.id); }
export function ready() { return !!useEditor.getState().doc; }
export async function legacy() { return fast(true); }
export async function fast(canonical = false): Promise<RasterShot> {
  const start = performance.now();
  const state = useEditor.getState(), world = worldEl()!;
  const zoom = Math.hypot(...(new DOMMatrix(getComputedStyle(world).transform).toFloat64Array().slice(0, 2)));
  const origin = world.getBoundingClientRect();
  const logical = (r: DOMRect) => ({ x: (r.left - origin.left) / zoom, y: (r.top - origin.top) / zoom, w: r.width / zoom, h: r.height / zoom });
  const els = state.selection.map(id => world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`)!);
  const region = selectionRegion(els.map(el => logical(el.getBoundingClientRect())))!;
  return withMaterialized({ region }, async () => {
    const w = worldEl()!;
    await Promise.all([waitForFonts(w, 3000), waitForIcons(w)]);
    const background = resolveColor(state.doc!, state.doc!.pages.find(p => p.id === state.pageId)?.background) ?? (getComputedStyle(document.documentElement).getPropertyValue("--color-canvas").trim() || "#101014");
    const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none";
    const box = document.createElement("div"); box.style.cssText = `position:relative;overflow:hidden;width:${region.w}px;height:${region.h}px;background:${background}`; box.style.color = getComputedStyle(w).color;
    const layer = document.createElement("div"); layer.style.cssText = `position:absolute;left:0;top:0;transform:translate(${-region.x}px,${-region.y}px);transform-origin:0 0`;
    let elements = 0;
    for (const child of w.children) {
      if (!(child instanceof HTMLElement) || !child.getClientRects().length || !child.offsetWidth || !child.offsetHeight) continue;
      const r = logical(child.getBoundingClientRect());
      if (r.x >= region.x + region.w || r.x + r.w <= region.x || r.y >= region.y + region.h || r.y + r.h <= region.y) continue;
      const clone = child.cloneNode(true) as HTMLElement;
      clone.querySelectorAll("[data-jav-code-runtime]").forEach(el => el.remove());
      for (const el of [clone, ...clone.querySelectorAll<HTMLElement>("*")]) { el.classList.remove("jav-flash"); el.style.animation = "none"; el.style.transition = "none"; elements++; }
      layer.append(clone);
    }
    box.append(layer); host.append(box); document.body.append(host);
    try {
      const raster = canonical ? rasterCanvas : selectionRasterCanvas;
      const canvas = await raster(box, { width: region.w, height: region.h, pixelRatio: selectionScale(region, Math.min(2, Math.max(1, devicePixelRatio))), backgroundColor: background, cacheBust: true, selectionFonts: true });
      return { png: canvas.toDataURL(), ms: performance.now() - start, width: canvas.width, height: canvas.height, elements, region };
    } finally { host.remove(); }
  });
}
let releaseReference: (() => void) | null = null;
export async function reference(region: { x: number; y: number; w: number; h: number }, width: number, height: number) {
  const release = await materialize({ region });
  const world = worldEl()!, vp = world.parentElement!;
  // La contención del lienzo hace que el viewport fijo herede el origen de los paneles.
  // En la sonda aislada, colocar ese bloque en el origen del recorte de Chrome.
  const container = vp.closest("main");
  const original = container?.style.cssText;
  if (container) container.style.cssText = `position:fixed;inset:0;z-index:2147483647;width:${width}px;height:${height}px`;
  releaseReference = () => {
    if (container) container.style.cssText = original ?? "";
    release();
  };
  vp.style.cssText = `position:fixed!important;left:0!important;top:0!important;width:${width}px!important;height:${height}px!important;overflow:hidden!important;z-index:2147483647;background:${getComputedStyle(document.documentElement).getPropertyValue("--color-canvas")}`;
  for (const child of Array.from(vp.children)) if (child !== world) (child as HTMLElement).style.visibility = "hidden";
  const sx = width / region.w, sy = height / region.h;
  world.style.transform = `matrix(${sx},0,0,${sy},${-region.x * sx},${-region.y * sy})`;
  const rect = vp.getBoundingClientRect();
  if (rect.left !== 0 || rect.top !== 0 || rect.width !== width || rect.height !== height) throw Error("El recorte de referencia no coincide con la caja del lienzo");
}
export function endReference() { releaseReference?.(); releaseReference = null; }

/** Regiones en los píxeles de la referencia preparada; nombres de prueba, nunca nombres del documento. */
export function regions(entries: { id: string; name: string; padding?: number }[]): PixelRegion[] {
  const world = worldEl()!;
  return entries.map(({ id, name, padding = 0 }) => {
    const el = world.querySelector<HTMLElement>(`[data-jav-id="${CSS.escape(id)}"]`);
    if (!el) throw new Error(`Falta la región de prueba ${name}`);
    const r = el.getBoundingClientRect();
    return { name, x: r.left - padding, y: r.top - padding, w: r.width + padding * 2, h: r.height + padding * 2 };
  });
}

async function pixels(url: string) {
  const image = new Image();
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = reject; image.src = url; });
  const canvas = document.createElement("canvas"); canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext("2d")!; context.drawImage(image, 0, 0);
  return { width: image.width, height: image.height, data: context.getImageData(0, 0, image.width, image.height).data };
}

export async function compare(first: string, second: string, regions: PixelRegion[] = []): Promise<Comparison> {
  const [a, b] = await Promise.all([pixels(first), pixels(second)]);
  if (a.width !== b.width || a.height !== b.height) throw new Error("Las imágenes comparadas tienen dimensiones distintas");
  const diff = (region: RasterRegion): PixelDiff => {
    const x0 = Math.max(0, Math.floor(region.x)), y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(a.width, Math.ceil(region.x + region.w)), y1 = Math.min(a.height, Math.ceil(region.y + region.h));
    if (x1 <= x0 || y1 <= y0) throw new Error("La región comparada está vacía o fuera de la imagen");
    let differentPixels = 0, total = 0, max = 0, alpha = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * a.width + x) * 4;
      let changed = false;
      for (let channel = 0; channel < 4; channel++) {
        const delta = Math.abs(a.data[i + channel]! - b.data[i + channel]!);
        total += delta; max = Math.max(max, delta); changed ||= delta > 0;
        if (channel === 3 && delta) alpha++;
      }
      if (changed) differentPixels++;
    }
    const totalPixels = (x1 - x0) * (y1 - y0);
    return { differentPixels, totalPixels, meanAbs: total / (totalPixels * 4), max, alpha };
  };
  return { whole: diff({ x: 0, y: 0, w: a.width, h: a.height }), regions: Object.fromEntries(regions.map(region => [region.name, diff(region)])) };
}

export async function guardChecks() {
  const result: Record<string, boolean | number> = {};
  const host = document.createElement("div"); host.style.cssText = "position:fixed;left:-100000px;top:0";
  const node = document.createElement("div");
  node.style.cssText = "position:relative;width:10px;height:10px;background:#0000ff";
  host.append(node); document.body.append(host);
  const options = { width: 10, height: 10, pixelRatio: 1 };
  try {
    const before = new AbortController(), reason = new Error("abort-before"); before.abort(reason);
    try { await selectionRasterCanvas(node, { ...options, signal: before.signal }); result.abortBefore = false; }
    catch (error) { result.abortBefore = error === reason; }
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS(svg.namespaceURI, "use"); use.setAttribute("href", "#outside-probe"); svg.append(use); node.append(svg);
    try { await selectionRasterCanvas(node, options); result.externalUseFallback = false; }
    catch (error) { result.externalUseFallback = error instanceof SelectionRasterUnsupportedError; }
    svg.remove();
    const imported = document.createElement("style"); imported.textContent = '@import url("data:text/css,.probe-import%7Bcolor:red%7D") layer(qa);'; document.head.append(imported);
    try { await selectionRasterCanvas(node, options); result.layerImportFallback = false; }
    catch (error) { result.layerImportFallback = error instanceof SelectionRasterUnsupportedError; }
    finally { imported.remove(); }
    const hidden = document.createElement("style"); hidden.media = "not all"; hidden.textContent = "div{background:#ff0000!important}"; document.head.append(hidden);
    try { const canvas = await selectionRasterCanvas(node, options); const pixel = canvas.getContext("2d")!.getImageData(5, 5, 1, 1).data; result.inactiveSheetIgnored = pixel[0] === 0 && pixel[2] === 255; }
    finally { hidden.remove(); }
    const classes = document.createElement("style"); classes.textContent = '.qa-fast-class{background:#ff0000!important}.qa-fast-class::before{content:"";position:absolute;left:0;top:0;width:10px;height:5px;background:#00ff00}'; document.head.append(classes); node.className = "qa-fast-class";
    try {
      const canvas = await selectionRasterCanvas(node, options), context = canvas.getContext("2d")!;
      const top = context.getImageData(5, 2, 1, 1).data, bottom = context.getImageData(5, 8, 1, 1).data;
      result.classesAndPseudos = top[1] === 255 && top[0] === 0 && bottom[0] === 255 && bottom[1] === 0;
    } finally { classes.remove(); node.className = ""; }
    const nested = document.createElement("style");
    nested.textContent = `.qa-fast-nesting {
      background: #0000ff !important;
      &::before { content:""; position:absolute; left:0; top:0; width:10px; height:5px; background:#ff0000; }
      @media (min-width: 100px) { &::before { background:#00ff00; } }
      @media (max-width: 100px) { &::before { background:#0000ff; } }
      background: #ff0000 !important;
    }`;
    document.head.append(nested); node.className = "qa-fast-nesting";
    try {
      const rule = nested.sheet!.cssRules[0] as CSSStyleRule;
      result.nestedDeclarationsPresent = Array.from(rule.cssRules).some(child => child.constructor.name === "CSSNestedDeclarations");
      result.nestingSource = getComputedStyle(node).backgroundColor === "rgb(255, 0, 0)" && getComputedStyle(node, "::before").backgroundColor === "rgb(0, 255, 0)";
      const canvas = await selectionRasterCanvas(node, options), context = canvas.getContext("2d")!;
      const top = context.getImageData(5, 2, 1, 1).data, bottom = context.getImageData(5, 8, 1, 1).data;
      result.nestingAndLaterDeclarations = top[1] === 255 && top[0] === 0 && bottom[0] === 255 && bottom[1] === 0;
    } finally { nested.remove(); node.className = ""; }
    const source = document.createElement("canvas"); source.width = source.height = 10;
    const sourceContext = source.getContext("2d")!; sourceContext.fillStyle = "#ff0000"; sourceContext.fillRect(0, 0, 10, 10);
    const resource = await new Promise<Blob>((resolve, reject) => source.toBlob(blob => blob ? resolve(blob) : reject(new Error("No se pudo crear el recurso de prueba"))));
    const resourceUrl = URL.createObjectURL(resource);
    node.style.backgroundImage = `url("${resourceUrl}")`;
    const originalFetch = window.fetch;
    let releaseFetch: ((value: Response) => void) | undefined;
    let started = false;
    window.fetch = (input, init) => String(input) === resourceUrl ? new Promise<Response>(resolve => { started = true; releaseFetch = resolve; }) : originalFetch(input, init);
    const during = new AbortController(), duringReason = new Error("abort-during");
    const start = performance.now();
    const pending = selectionRasterCanvas(node, { ...options, signal: during.signal });
    const timer = setTimeout(() => during.abort(duringReason), 25);
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const bounded = new Promise<never>((_, reject) => { watchdog = setTimeout(() => reject(new Error("La captura no atendió el aborto")), 1500); });
    try { await Promise.race([pending, bounded]); result.abortDuring = false; }
    catch (error) { result.abortDuring = error === duringReason && started; result.abortMs = performance.now() - start; }
    finally {
      clearTimeout(timer); clearTimeout(watchdog); window.fetch = originalFetch; node.style.backgroundImage = "";
      releaseFetch?.(new Response(resource, { status: 200, headers: { "content-type": "image/png" } }));
      URL.revokeObjectURL(resourceUrl);
    }
  } finally { host.remove(); }
  return result;
}
