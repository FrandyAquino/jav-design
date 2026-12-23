import { PROPOSAL_PREVIEW_LIMITS as LIMITS } from "../../core/agents/toolLimits.ts";
import { locate } from "../../core/model/tree.ts";
import { cloneDocumentData } from "../../core/model/clone.ts";
import type { JavDocument, JavNode } from "../../core/model/types.ts";
import { expandInstance, resolveValue } from "../../core/render/resolve.ts";
import { modesAt } from "../../core/render/theme.ts";
import { exportHtmlCode } from "../../core/export/exportHtml.ts";
import { fontFaceCss, fontUsage } from "../../core/export/fonts.ts";
import { inlineLucide, SHARE_META_CSP, validateShareHtml } from "../../core/export/shareHtml.ts";
import { iconRefsIn } from "../../core/render/iconRefs.ts";
import { ensureIconCatalogs, preloadIconGlyphs } from "../../core/render/iconSets.ts";
import { parseChartData } from "../../core/model/chart.ts";
import { embeddedGoogleFonts } from "./embeddedFonts.ts";
import type { CacheOnlyFonts } from "../storage/fontCache.ts";
import { createCdp, type CdpClient, type CdpParams } from "../web/cdp.ts";
import { findChrome, launchChrome, CHROME_MISSING_MESSAGE, type ChromeProcess } from "../web/chrome.ts";
import type { ProposalImage } from "../api/proposalPreview.ts";

/** Se comprueba antes de clonar/aplicar y otra vez tras la propuesta. */
export function checkProposalSize(doc: JavDocument): void {
  if (Buffer.byteLength(JSON.stringify(doc)) > LIMITS.documentBytes) throw new Error("El documento supera el límite de bytes de la previsualización.");
  let count = 0;
  const visit = (node: JavNode, depth: number) => {
    if (++count > LIMITS.documentNodes || depth > LIMITS.depth) throw new Error("El documento supera el límite de nodos o profundidad de la previsualización.");
    for (const child of node.children ?? []) visit(child, depth + 1);
  };
  for (const page of doc.pages) for (const root of page.children) visit(root, 0);
}

/** Conserva el árbol real. Rechaza trabajos excesivos y formatos no representables; nunca recorta capas. */
export async function proposalHtml(doc: JavDocument, id: string, signal: AbortSignal, fonts?: CacheOnlyFonts) {
  checkProposalSize(doc);
  signal.throwIfAborted();
  const found = locate(doc, id);
  if (!found) throw new Error("No existe el frame de la propuesta.");
  const source = found.node;
  let count = 0, points = 0, cells = 0;
  const limitations = new Set<string>(["Render HTML estático de la propuesta; no acredita el editor ni el documento aplicado.", "Captura de la caja fija: recorta desbordamiento exterior y no muestra interacciones, scroll activo ni animación."]);
  // Cuenta referencias antes de expandir: evita construir un árbol exponencial para descubrir el tope después.
  const estimate = (node: JavNode, chain: Set<string>, depth: number) => {
    signal.throwIfAborted();
    if (++count > LIMITS.renderedNodes || depth > LIMITS.depth) throw new Error("La propuesta supera el límite de nodos renderizados.");
    if (node.type === "instance") {
      if (!node.ref || chain.has(node.ref)) throw new Error("Instancia sin expansión segura en la propuesta.");
      const component = locate(doc, node.ref)?.node;
      if (!component) throw new Error("Componente ausente en la propuesta.");
      estimate(component, new Set([...chain, node.ref]), depth + 1);
    }
    for (const child of node.children ?? []) estimate(child, chain, depth + 1);
  };
  estimate(source, new Set(), 0);
  count = 0;
  const check = (node: JavNode, depth: number) => {
    signal.throwIfAborted();
    if (++count > LIMITS.renderedNodes || depth > LIMITS.depth) throw new Error("La propuesta supera el límite de nodos renderizados.");
    const actual = node.type === "instance" ? expandInstance(doc, node) : node;
    if (!actual) throw new Error("La instancia no puede representarse en esta vista previa.");
    if (actual.code) limitations.add("Las capas de código muestran sus hijos guardados; no se ejecuta el código de la propuesta.");
    if (actual.breakpoints || actual.responsive) limitations.add("Se usa la proyección HTML responsive al ancho capturado, no una matriz de dispositivos.");
    if (actual.type === "table" && actual.table) {
      for (const row of actual.table.rows) cells += row.length;
      if (cells > 1000) throw new Error("La vista previa admite hasta 1000 celdas de tabla.");
    }
    if (actual.chart) {
      if (actual.chart.source.length > 100_000) throw new Error("Datos de gráfico demasiado grandes para previsualizar.");
      points += parseChartData(actual.chart.format, actual.chart.source).rows.length * actual.chart.values.length;
    }
    if (actual.type === "path") for (const path of actual.paths ?? []) points += path.points.length;
    if (actual.type === "star" || actual.type === "polygon") points += (actual.pointCount ?? 5) * 2;
    if (points > 10_000) throw new Error("La propuesta supera el límite de puntos vectoriales o de gráficos.");
    for (const child of actual.children ?? []) check(child, depth + 1);
  };
  check(source, 0);
  const modes = modesAt(doc, id);
  const dimension = (value: unknown) => {
    const resolved = resolveValue(doc, value, modes);
    if (typeof resolved !== "number" || !Number.isFinite(resolved) || resolved < 1 || resolved > LIMITS.maxSide)
      throw new Error(`La vista previa requiere un frame de tamaño fijo entre 1 y ${LIMITS.maxSide} px por lado.`);
    return Math.ceil(resolved);
  };
  const width = dimension(source.width), height = dimension(source.height);
  if (width * height > LIMITS.pixels) throw new Error("La propuesta supera el límite de píxeles.");
  const copy = cloneDocumentData(doc);
  // Ningún enlace es necesario para inspeccionar píxeles; tampoco navegación local o de la página.
  const stripLinks = (value: unknown, depth = 0) => {
    if (depth > 128 || !value || typeof value !== "object") return;
    if (!Array.isArray(value)) delete (value as Record<string, unknown>).href;
    for (const v of Object.values(value)) stripLinks(v, depth + 1);
  };
  stripLinks(copy.pages); stripLinks(copy.variables);
  await ensureIconCatalogs();
  signal.throwIfAborted();
  const icons = await preloadIconGlyphs(iconRefsIn(copy, [source]));
  const roots = [{ node: source, modes }];
  const own = fontFaceCss(copy, fontUsage(copy, roots).keys());
  const body = inlineLucide(exportHtmlCode(copy, { ids: [id] }, false, "none", icons), icons);
  const chars = new Set([...body].map(c => c.codePointAt(0)!));
  let google: string[] = [];
  try { google = await embeddedGoogleFonts(copy, roots, chars, fonts, LIMITS.htmlBytes / 2); }
  catch { limitations.add("Alguna fuente de Google no está en la caché local: se usa la fuente de reserva; la tipografía y el ajuste de texto no quedan verificados."); }
  signal.throwIfAborted();
  const html = `<!doctype html>\n<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${SHARE_META_CSP}"><style>${[...own, ...google].join("\n")}\n*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{background:#f4f3ef}*{animation:none!important;transition:none!important}</style></head><body>${body}</body></html>`;
  if (Buffer.byteLength(html) > LIMITS.htmlBytes) throw new Error("El HTML de la propuesta supera el límite de bytes.");
  const validation = validateShareHtml(html, { responsive: true, tables: true });
  if (validation.remote || validation.problems.length) throw new Error("La vista previa no puede representar este contenido sin red o fuera del HTML seguro permitido: " + validation.problems.slice(0, 3).join("; "));
  return { html, width, height, limitations: [...limitations] };
}

/** Solo píxeles salen del navegador; proceso, perfil y sumidero se cierran incluso al cancelar. */
export async function renderProposal(doc: JavDocument, id: string, signal: AbortSignal, fonts?: CacheOnlyFonts): Promise<ProposalImage> {
  const prepared = await proposalHtml(doc, id, signal, fonts);
  return captureProposal(prepared, signal);
}

/** Adaptadores sustituibles en pruebas: el contrato de cancelación se prueba sin abrir procesos reales. */
export async function captureProposal(prepared: Awaited<ReturnType<typeof proposalHtml>> & { fitRootHeight?: true }, signal: AbortSignal, adapters: {
  chromePath?: string;
  launch?: typeof launchChrome;
  cdp?: typeof createCdp;
} = {}): Promise<ProposalImage> {
  const chromePath = adapters.chromePath ?? findChrome(process.env, process.platform);
  if (!chromePath) throw new Error(CHROME_MISSING_MESSAGE);
  let chrome: ChromeProcess | undefined, client: CdpClient | undefined;
  const abort = () => { client?.close(); void chrome?.kill(); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    signal.throwIfAborted();
    chrome = await (adapters.launch ?? launchChrome)({ chromePath, size: prepared });
    signal.throwIfAborted();
    client = (adapters.cdp ?? createCdp)(chrome.input, chrome.output);
    const cdp = client;
    const context = await cdp.send("Target.createBrowserContext", { disposeOnDetach: true });
    await cdp.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId: context.browserContextId });
    const target = await cdp.send("Target.createTarget", { url: "about:blank", browserContextId: context.browserContextId });
    const attached = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    const session = String(attached.sessionId);
    const send = (method: string, params: CdpParams = {}) => cdp.send(method, params, session);
    cdp.on("Fetch.requestPaused", (p, s) => { void cdp.send("Fetch.failRequest", { requestId: p.requestId, errorReason: "BlockedByClient" }, s).catch(abort); });
    await send("Page.enable");
    await send("Fetch.enable", { patterns: [{ urlPattern: "*" }] });
    await send("Emulation.setScriptExecutionDisabled", { value: true });
    await send("Network.enable");
    await send("Network.setBlockedURLs", { urls: ["http://*", "https://*", "file://*", "ftp://*", "ws://*", "wss://*"] });
    await send("Emulation.setDeviceMetricsOverride", { width: prepared.width, height: prepared.height, deviceScaleFactor: 1, mobile: false });
    const tree = await send("Page.getFrameTree");
    const frameId = ((tree.frameTree as CdpParams)?.frame as CdpParams)?.id;
    if (typeof frameId !== "string") throw new Error("El navegador no creó el frame temporal.");
    await send("Page.setDocumentContent", { frameId, html: prepared.html });
    // Expresión fija del servidor; ningún texto del documento se evalúa como JavaScript.
    for (;;) {
      signal.throwIfAborted();
      const ready = await send("Runtime.evaluate", { expression: "document.body.offsetWidth > 0 && document.fonts.status === 'loaded' && document.readyState === 'complete'", returnByValue: true });
      if (ready.exceptionDetails) throw new Error("No se pudo comprobar la carga del render temporal.");
      if ((ready.result as CdpParams)?.value === true) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    signal.throwIfAborted();
    let height = prepared.height;
    if (prepared.fitRootHeight) {
      // El editor captura offsetHeight a 1×. Redondear siempre hacia arriba añadía una fila a los altos fraccionarios.
      const measured = await send("Runtime.evaluate", { expression: "document.body.firstElementChild.offsetHeight", returnByValue: true });
      const h = (measured.result as CdpParams)?.value;
      if (typeof h !== "number" || !Number.isSafeInteger(h) || h < 1 || h > height)
        throw new Error("La altura medida no cabe en la vista de referencia.");
      height = h;
    }
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, fromSurface: true,
      ...(prepared.fitRootHeight ? { clip: { x: 0, y: 0, width: prepared.width, height, scale: 1 } } : {}),
    });
    if (typeof shot.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(shot.data) || Buffer.byteLength(shot.data, "base64") > LIMITS.imageBytes)
      throw new Error("La imagen temporal supera el límite o es inválida.");
    signal.throwIfAborted();
    return { data: shot.data, width: prepared.width, height, limitations: prepared.limitations };
  } finally { signal.removeEventListener("abort", abort); client?.close(); await chrome?.kill(); }
}
