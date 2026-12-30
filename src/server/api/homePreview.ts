import { shaderCss } from "../../core/render/shader.ts";
import type { ShaderPaint, JavDocument, JavNode, ThemeModes } from "../../core/model/types.ts";
import { isDocumentId } from "../../core/model/documentName.ts";
import { expandInstance, resolveValue } from "../../core/render/resolve.ts";
import { applyTheme, defaultModes } from "../../core/render/theme.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../core/render/iconSets.ts";
import { escapeHtml, exportHtmlCode } from "../../core/export/exportHtml.ts";
import { inlineLucide, validateShareHtml, SHARE_META_CSP } from "../../core/export/shareHtml.ts";
import type { DocStore } from "../storage/documents.ts";
import { locate } from "../../core/model/tree.ts";
import { parseChartData } from "../../core/model/chart.ts";
import { EDITOR_SIGNATURE } from "../../core/agents/signature.ts";
import { homeCover } from "../storage/homeMetadata.ts";

/** Only the HTTP router can attach this identity; JSON input cannot forge it. */
export const HOME_PREVIEW_EDITOR = Symbol("home-preview-editor");
export const HOME_PREVIEW_ABORT = Symbol("home-preview-abort");
export const HOME_PREVIEW_CSP = SHARE_META_CSP;
const MAX_NODES = 700, MAX_HTML = 600_000, MAX_FILE = 50 * 1024 * 1024;
const DROP = new Set(["href", "code", "codeConnect", "prototype", "motion", "speakerNotes", "devAnnotation", "responsive", "breakpoints", "overrides", "propValues", "bind", "slot", "reusable"]);
export interface HomePreviewResult {
  html: string | null; width: number; height: number; name: string; frameName: string | null;
  pages: { id: string; name: string }[]; activePage?: string; layers: number | null;
  empty: boolean; limited: boolean; pageCount: number; componentCount: number | null; updatedAt: string;
}

/** Projection of a real frame, with bounded expansion and no executable/private metadata. */
export async function renderHomePreview(input: JavDocument, preferred?: string, signal?: AbortSignal): Promise<HomePreviewResult> {
  signal?.throwIfAborted();
  let seen = 0, componentCount = 0, metadataLimited = false;
  const stack: JavNode[] = [];
  for (const page of input.pages) for (const node of page.children) {
    if (stack.length >= 50_000) { metadataLimited = true; break; }
    stack.push(node);
  }
  while (stack.length && seen <= 50_000) {
    const node = stack.pop()!; seen++; if (node.reusable) componentCount++;
    for (const child of node.children ?? []) { if (stack.length + seen > 50_000) { metadataLimited = true; break; } stack.push(child); }
  }
  const pages = input.pages.filter(page => !page.library);
  const source = homeCover(input, preferred);
  const incomplete = stack.length > 0 || metadataLimited || seen > 50_000;
  const base = {
    name: input.name, frameName: source?.name ?? source?.id ?? null, updatedAt: input.meta?.updatedAt ?? "",
    pageCount: pages.length, pages: pages.slice(0, 64).map(({ id, name }) => ({ id, name })),
    componentCount: incomplete ? null : componentCount, layers: incomplete ? null : seen,
  };
  if (!source) return { ...base, html: null, width: 1200, height: 750, empty: !pages.some(page => page.children.some(node => node.visible !== false)), limited: pages.some(page => page.children.some(node => node.visible !== false)) };
  let left = MAX_NODES, expansions = 0, limited = false, stringBytes = 0;
  let tableCellsLeft = 200, chartPointsLeft = 400, vectorPointsLeft = 2000;
  const componentSizes = new Map<string, number>();
  const estimate = (node: JavNode, chain = new Set<string>(), depth = 0): number => {
    if (depth > 32) return MAX_NODES + 1;
    if (node.type === "instance" && node.ref) {
      if (chain.has(node.ref)) return MAX_NODES + 1;
      const cached = componentSizes.get(node.ref); if (cached !== undefined) return cached;
      const component = locate(input, node.ref)?.node; if (!component) return 1;
      const count = estimate(component, new Set([...chain, node.ref]), depth + 1);
      componentSizes.set(node.ref, count); return count;
    }
    let count = 1;
    for (const child of node.children ?? []) { count += estimate(child, chain, depth + 1); if (count > MAX_NODES) break; }
    return count;
  };
  const clean = (value: unknown, modes: ThemeModes, depth = 0, key = ""): unknown => {
    if (depth > 32) { limited = true; return undefined; }
    if (typeof value === "string") {
      if (value.startsWith("$")) return clean(resolveValue(input, value, modes), modes, depth + 1, key);
      if (/^data:/i.test(value)) {
        if (!/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z\d+/=\s]+$/i.test(value) || value.length > 256_000) { limited = true; return undefined; }
      } else if (key === "src") { limited = true; return undefined; }
      const text = value.length > 16_000 && !value.startsWith("data:") ? value.slice(0, 16_000) : value;
      stringBytes += text.length;
      if (stringBytes > 420_000) { limited = true; return undefined; }
      if (text !== value) limited = true;
      return text;
    }
    if (Array.isArray(value)) return value.slice(0, 1000).map(item => clean(item, modes, depth + 1, key)).filter(item => item !== undefined);
    if (value && typeof value === "object") {
      const out = Object.fromEntries(Object.entries(value).filter(([name]) => name !== "href").map(([name, item]) => [name, clean(item, modes, depth + 1, name)]).filter(([, item]) => item !== undefined));
      if (out.type === "image" && out.src === undefined && key !== "") return undefined;
      // Un sombreador ocupa poco en el documento y mucho en el HTML: se cobra lo que va a generar.
      // El oculto no se pinta y el que no cabe se omite sin gastar lo que queda para el resto del contenido.
      if (out.type === "shader" && key === "fill" && out.visible !== false) {
        const cost = shaderCss(out as unknown as ShaderPaint)?.length ?? 0;
        if (stringBytes + cost > 420_000) { limited = true; return undefined; }
        stringBytes += cost;
      }
      return out;
    }
    return value;
  };
  const project = (node: JavNode, depth: number, inherited: ThemeModes): JavNode | null => {
    if (left-- <= 0 || depth > 32) { limited = true; return null; }
    let actual = node;
    if (node.type === "instance") {
      if (expansions++ >= 24 || estimate(node) > MAX_NODES) { limited = true; return null; }
      const expanded = expandInstance(input, node);
      if (!expanded) { limited = true; return null; }
      actual = expanded;
    }
    const modes = applyTheme(input, inherited, actual.theme);
    // A single data/vector node can emit thousands of DOM/SVG elements; charge its output work
    // before projection/export rather than relying on the final HTML byte check.
    if (actual.type === "table" && actual.table) {
      let cells = 0;
      for (const row of actual.table.rows) { cells += row.length; if (cells > tableCellsLeft) break; }
      if (cells > tableCellsLeft) { limited = true; return null; }
      tableCellsLeft -= cells;
    }
    if (actual.chart) {
      if (chartPointsLeft <= 0 || actual.chart.source.length > 16_000) { limited = true; return null; }
      try {
        const cost = parseChartData(actual.chart.format, actual.chart.source).rows.length * actual.chart.values.length;
        if (cost > chartPointsLeft) { limited = true; return null; }
        chartPointsLeft -= cost;
      } catch { limited = true; return null; }
    }
    if (actual.type === "path" || actual.type === "polygon" || actual.type === "star") {
      let points = actual.type === "path" ? 0 : (actual.pointCount ?? (actual.type === "star" ? 5 : 3)) * (actual.type === "star" ? 2 : 1);
      if (actual.type === "path") for (const path of actual.paths ?? []) { points += path.points.length; if (points > vectorPointsLeft) break; }
      if (points > vectorPointsLeft) { limited = true; return null; }
      vectorPointsLeft -= points;
    }
    // Resolve property variables before removing unused document variables and private brand metadata.
    const props = Object.fromEntries(Object.entries(actual).filter(([key]) => key !== "children" && !DROP.has(key)).map(([key, value]) => [key, resolveValue(input, value, modes)]));
    const copy = clean(props, modes) as JavNode;
    if (copy.type === "image" && !copy.src) copy.type = "rect";
    if (actual.children) {
      copy.children = [];
      for (const child of actual.children) {
        if (left <= 0) { limited = true; break; }
        const next = project(child, depth + 1, modes);
        if (next) copy.children.push(next);
      }
    }
    return copy;
  };
  const root = project(source, 0, defaultModes(input));
  if (!root) return { ...base, html: null, width: 1200, height: 750, empty: false, limited: true };
  const dimension = (value: unknown, fallback: number) => typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.min(4096, value) : fallback;
  const width = dimension(root.width, 1200), height = dimension(root.height, 800);
  const doc: JavDocument = { format: "jav", version: 2, name: input.name, variables: {}, pages: [{ id: "preview", name: "Vista previa", children: [root] }], meta: input.meta };
  await ensureIconCatalogs();
  signal?.throwIfAborted();
  const icons = await preloadIconGlyphs(iconRefsIn(doc, [root]));
  signal?.throwIfAborted();
  const body = inlineLucide(exportHtmlCode(doc, { ids: [root.id] }, false, "none", icons), icons);
  const html = `<!doctype html>\n<html lang="es"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${HOME_PREVIEW_CSP}"><meta name="referrer" content="no-referrer"><title>${escapeHtml(input.name)}</title><style>/*JAV_PREVIEW_FONT*/*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{font-family:Inter,Arial,sans-serif;background:#f4f3ef}a{pointer-events:none}</style></head><body>${body}</body></html>`;
  if (Buffer.byteLength(html) > MAX_HTML) return { ...base, html: null, width, height, empty: false, limited: true };
  const check = validateShareHtml(html, { responsive: true, tables: true });
  if (check.remote || check.problems.length) return { ...base, html: null, width, height, empty: false, limited: true };
  return { ...base, html, width, height, empty: false, limited };
}

export function createHomePreviewRpc(store: Pick<DocStore, "readRegular"> & Partial<Pick<DocStore, "activePage">>, refuseReadOnly: (params: object) => void) {
  let active = 0;
  type Waiter = { resolve: (release: () => void) => void; reject: (error: unknown) => void; signal?: AbortSignal; cancel: () => void };
  const waiting: Waiter[] = [];
  const releaseSlot = () => {
    let released = false;
    return () => {
      if (released) return; released = true;
      const next = waiting.shift();
      if (next) { next.signal?.removeEventListener("abort", next.cancel); next.resolve(releaseSlot()); }
      else active--;
    };
  };
  const acquire = async (signal?: AbortSignal): Promise<() => void> => {
    signal?.throwIfAborted();
    if (active < 2) { active++; return releaseSlot(); }
    if (waiting.length >= 8) throw new Error("El generador de vistas previas está ocupado.");
    return new Promise((resolve, reject) => {
      const waiter: Waiter = { resolve, reject, signal, cancel: () => {
        const index = waiting.indexOf(waiter); if (index >= 0) waiting.splice(index, 1);
        reject(signal?.reason ?? new DOMException("Cancelado", "AbortError"));
      } };
      signal?.addEventListener("abort", waiter.cancel, { once: true });
      waiting.push(waiter);
    });
  };
  return { async getHomePreview(p: Record<string, unknown> & { [HOME_PREVIEW_EDITOR]?: boolean; [HOME_PREVIEW_ABORT]?: AbortSignal }) {
    if (p[HOME_PREVIEW_EDITOR] !== true) throw new Error("Las vistas previas de Inicio solo están disponibles en el editor.");
    if (p.chat === true || p.agent !== undefined && p.agent !== EDITOR_SIGNATURE) throw new Error("Las vistas previas de Inicio solo están disponibles para la persona en el editor.");
    refuseReadOnly(p);
    const doc = p.docId !== undefined, kit = p.kitId !== undefined;
    if (doc === kit) throw new Error("Indica un documento o un kit.");
    if (doc && !isDocumentId(p.docId)) throw new Error("Documento inválido.");
    if (kit && (typeof p.kitId !== "string" || p.kitId.length > 80 || !/^[a-z0-9-]+$/.test(p.kitId))) throw new Error("Kit desconocido.");
    const signal = p[HOME_PREVIEW_ABORT];
    const release = await acquire(signal);
    try {
      signal?.throwIfAborted();
      if (kit) { const { kitById, kitDocument } = await import("../../core/library/kits.ts"); signal?.throwIfAborted(); const source = kitById(p.kitId as string); if (!source) throw new Error("Kit desconocido."); return { ...await renderHomePreview(kitDocument(source.id, source.name), source.demo.id, signal), updatedAt: "" }; }
      // readRegular prefers the current in-memory version, including pending saves, without activating it.
      // Noncached files may normalize/repair the parsed copy (and report a warning), but this path
      // does not persist that normalization, restore history, activate it or schedule a save.
      const source = await store.readRegular(p.docId as string, MAX_FILE);
      signal?.throwIfAborted();
      if (!source) throw new Error("El proyecto no está disponible para vista previa.");
      const result = await renderHomePreview(source, undefined, signal);
      const active = store.activePage?.(p.docId as string);
      return { ...result, activePage: result.pages.find(page => page.id === active)?.id ?? result.pages[0]?.id };
    } finally { release(); }
  } };
}
