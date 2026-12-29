// Prueba nativa del elemento elegido, el documento editable y la descarga que se abre sin el sitio original.
import assert from "node:assert/strict";
import { addAbortListener } from "node:events";
import { copyFile, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { paintsOf, stopsOf } from "../../src/core/model/paints.ts";
import { walk } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { parseCaptureReadiness } from "../../src/core/editorProtocol.ts";
import { createCdp } from "../../src/server/web/cdp.ts";
import { findChrome, launchChrome } from "../../src/server/web/chrome.ts";
import { fileEvidence, type RoundTripStage, type RegionWitnesses } from "./roundTripEvidence.ts";

interface Page {
  eval<T>(expression: string): Promise<T>;
  send<T>(method: string, params?: Record<string, unknown>): Promise<T>;
  close(): void;
}

async function waitFor<T>(label: string, probe: () => Promise<T | false | undefined>): Promise<T> {
  const deadline = Date.now() + 12_000;
  do {
    const value = await probe();
    if (value) return value;
    await delay(50);
  } while (Date.now() < deadline);
  throw new Error("Sin respuesta: " + label);
}

const button = (label: string) => `Array.from(document.querySelectorAll('button')).find(e => e.textContent.trim() === ${JSON.stringify(label)} || e.getAttribute('aria-label') === ${JSON.stringify(label)})`;

async function click(page: Page, element: string) {
  await waitFor(element, () => page.eval<boolean>(`(() => { const e = ${element}; if (!e || e.disabled || e.getAttribute('aria-disabled') === 'true') return false; e.click(); return true; })()`));
}

interface CardContext {
  editor: Page;
  fullPage?: boolean;
  fidelity?: boolean;
  openGuest(): Promise<Page>;
  navigate(): Promise<void>;
  origin: string;
  downloads: string;
  out: string;
  stage(stage: RoundTripStage, evidence?: unknown): void;
  fontSheet: string;
  fixtureRequests(): number;
  qualification: boolean;
}

export async function checkSelectedCard({ editor, openGuest, navigate, origin, downloads, out, stage, fontSheet, fixtureRequests, qualification, fullPage = false, fidelity = false }: CardContext) {
  async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const response = await fetch(origin + "/api/rpc", {
      method: "POST", signal: AbortSignal.timeout(30_000), headers: { "content-type": "application/json", "x-jav-client": "qa" }, body: JSON.stringify({ method, params }),
    });
    const result = await response.json() as { ok: boolean; result: T; error?: string };
    assert.ok(result.ok, result.error || method);
    return result.result;
  }

  stage("source");
  const state = await rpc<{ document: { id: string }; page: { id: string } }>("getState", { detail: "concise" });
  const { id: docId } = state.document;
  const roots = async () => (await rpc<{ nodes: JavNode[] }>("getNodes", { docId, depth: 0 })).nodes.map(n => n.id);
  const fonts = () => rpc<{ document: { family: string }[] }>("listFonts", { docId, query: "PruebaLocal" });
  const initialRoots = await roots();
  const initialFonts = (await fonts()).document;
  assert.deepEqual(initialFonts, []);
  const confirm = async () => {
    const ref = randomUUID();
    await editor.eval(`window.__f4.ws.send(${JSON.stringify(JSON.stringify({ type: "doc:confirm", docId, ref }))}); true`);
    const ack = await waitFor("revisión del documento", () => editor.eval<{ ok: boolean; revision: string }>(
      `window.__f4.msgs.find(({m}) => m.type === "doc:confirmed" && m.ref === ${JSON.stringify(ref)})?.m`,
    ));
    assert.ok(ack.ok && ack.revision, JSON.stringify(ack));
    return ack.revision;
  };
  await click(editor, button("Navegador web"));
  await waitFor("vista integrada", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.type === 'capture:state' && x.m.embedded && x.m.state === 'open')"));
  await navigate();
  const guest = await openGuest();
  let rootId: string;
  let box: { x: number; y: number; width: number; height: number };
  try {
    await waitFor("contenido del catálogo", () => guest.eval<boolean>("!!document.querySelector('article img') && document.readyState === 'complete'"));
    await waitFor("ancho de la vista integrada", () => guest.eval<boolean>("innerWidth >= 430"));
    if (fidelity) await waitFor("imagen local cargada", () => guest.eval<boolean>("document.querySelector('article img[alt=\"Muestra bicolor\"]')?.naturalWidth === 16"));
    box = await guest.eval<{ x: number; y: number; width: number; height: number }>(
      "(async () => { await document.fonts.ready; await document.images[0].decode(); return document.querySelector('article').getBoundingClientRect().toJSON(); })()",
    );
    if (fullPage) {
      const extent = await guest.eval<{width:number;height:number}>("({width:innerWidth,height:document.scrollingElement.scrollHeight})");
      Object.assign(box,extent,{x:0,y:0});
    }
    const geometry = await guest.eval<{ width: number; height: number; dpr: number; witnesses: RegionWitnesses }>(`(() => {
      const rect = el => el.getBoundingClientRect().toJSON();
      const heading = document.querySelector('article h2');
      const glyph = document.createRange(); glyph.selectNodeContents(heading);
      const card = document.querySelector('article');
      const label = el => { const range = document.createRange(); range.selectNodeContents(el); return range; };
      const origin = ${JSON.stringify({ x: box.x, y: box.y })};
      const relative = el => { const b = rect(el); return { x: b.x - origin.x, y: b.y - origin.y, width: b.width, height: b.height }; };
      const witnesses = {
        tarjeta: relative(card), título: relative(glyph), icono: relative(card.querySelector('button path')),
        imagen: relative(card.querySelector('img[alt="Muestra bicolor"]') ?? card.querySelector('img')),
        ...(${fullPage} ? { cabecera: relative(label(document.querySelector('header'))), pie: relative(label(document.querySelector('footer'))) } : {}),
      };
      return { witnesses, width: innerWidth, height: innerHeight, dpr: devicePixelRatio, scrollX, scrollY,
        extent: document.scrollingElement.scrollHeight, card: rect(card), heading: rect(heading), glyph: rect(glyph),
        font: { family: getComputedStyle(heading).fontFamily, color: getComputedStyle(heading).color,
          faces: [...document.fonts].map(f => ({ family: f.family, weight: f.weight, status: f.status })) },
        images: [...card.querySelectorAll('img')].map(i => ({ width: i.naturalWidth, height: i.naturalHeight, box: rect(i) })),
        header: document.querySelector('header').textContent, footer: document.querySelector('footer').textContent };
    })()`);
    const navigation = await waitFor("origen capturable", async () => {
      const readiness = parseCaptureReadiness(await editor.eval("window.__f4.msgs.filter(({m})=>m.type==='capture:state').at(-1)?.m.readiness"));
      return readiness?.usable && readiness.generation > 0 && ["ready", "partial"].includes(readiness.phase) ? readiness : undefined;
    });
    const source = await guest.send<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage, clip: { ...box, scale: 1 / geometry.dpr } });
    await writeFile(join(out, "source.png"), Buffer.from(source.data, "base64"));
    stage("source", { ...geometry, box, navigation, fixtureRequests: fixtureRequests(), png: await fileEvidence(out, "source.png"), colorProfile: "sRGB", scale: 1 });
    stage("capture");
    const marker = await editor.eval<number>("window.__f4.msgs.length");
    let selectedKey: string | undefined;
    let sourceOffset = 0;
    if (fullPage) {
      sourceOffset = await guest.eval<number>("(scrollTo(0,700),scrollY)");
      assert.ok(sourceOffset > 0);
      // Región «Página entera» en línea (iconos) y el botón principal, que dice qué importa.
      await click(editor, "document.querySelector('[data-capture-embedded] [role=\"radio\"][data-value=\"page\"]')");
      await click(editor, "document.querySelector('[data-capture-primary]')");
      await waitFor("aviso de la imagen 404", () => editor.eval<boolean>("document.querySelector('[data-capture-proposal]')?.textContent.includes('Imágenes faltantes')"));
      await click(editor, button("Importar contenido disponible"));
    } else {
      await click(editor, button("Elegir elemento"));
      const point = await guest.eval<{ x: number; y: number }>("(() => { const b = document.querySelector('button svg').getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) }; })()");
      // Repetir el movimiento permite que la instalación del inspector y la pintura del candidato acaben antes del clic.
      await delay(300);
      await guest.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
      await waitFor("resaltado del botón", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.hoverLabel?.startsWith('button'))"));
      await guest.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", clickCount: 1 });
      await guest.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount: 1 });
      const picked = await waitFor("botón elegido", () => editor.eval<string>("window.__f4.msgs.find(x => x.m.type === 'capture:picked')?.m.label"));
      assert.match(picked, /^button\b/);
      const hoverKey = await editor.eval<string>("window.__f4.msgs.find(x => x.m.hoverLabel?.startsWith('button'))?.m.hoverKey");
      assert.ok(hoverKey);
      assert.equal(await editor.eval("document.querySelector('nav [aria-current]')?.getAttribute('data-inspection-key')"), hoverKey);
      assert.equal(await guest.eval("document.title"), "Catálogo local");
      await click(editor, "document.querySelector('nav button[aria-label*=article]')");
      selectedKey = await waitFor("artículo seleccionado", () => editor.eval<string>(
        "window.__f4.msgs.find(x => x.m.label?.startsWith('article') && x.m.type === 'capture:picked')?.m.activeKey",
      ));
      assert.equal(await editor.eval("document.querySelector('nav [aria-current]')?.getAttribute('data-inspection-key')"), selectedKey);
      await click(editor, "document.querySelector('[data-capture-primary]')");
    }
    const done = await waitFor("importación", () => editor.eval<{ id: string; ok: boolean; width: number; height: number }>(`window.__f4.msgs.slice(${marker}).find(x => x.m.type === 'capture:done' && !x.m.proposal)?.m`));
    assert.ok(done.ok, JSON.stringify(done));
    assert.ok(Math.abs(done.width - box.width) <= 2 && Math.abs(done.height - box.height) <= 2, JSON.stringify({ done, box, trail: await editor.eval("window.__f4.msgs.filter(x => x.m.type === 'capture:picked').map(x=>x.m.label)") }));
    const ghost = await editor.eval<{ w: number; h: number; targetKey?: string } | undefined>(`window.__f4.msgs.slice(${marker}).find(x => x.m.type === 'capture:ghost')?.m`);
    if (!fullPage) assert.ok(ghost && Math.abs(ghost.w - box.width) <= 2 && Math.abs(ghost.h - box.height) <= 2, "La vista previa debe medir lo mismo que la tarjeta");
    if (fullPage) assert.equal(await guest.eval("scrollY"), sourceOffset);
    rootId = done.id;
    assert.ok(rootId);
    stage("capture", { rootId, selectedKey, width: done.width, height: done.height, sourceOffset,
      ghost: ghost && { width: ghost.w, height: ghost.h, targetKey: ghost.targetKey } });
  } finally {
    guest.close();
  }
  stage("canvas-before");
  await click(editor, button("Navegador web"));
  const result = await rpc<{ nodes: JavNode[] }>("getNodes", { ids: [rootId], depth: 24 });
  const [root] = result.nodes;
  assert.equal(root?.type, "frame");
  assert.equal(result.nodes.length, 1);
  assert.ok(Math.abs(Number(root.width) - box.width) <= 2 && Math.abs(Number(root.height) - box.height) <= 2);
  assert.deepEqual(await roots(), [...initialRoots, rootId]);
  const nodes: JavNode[] = [];
  walk(result.nodes, node => { nodes.push(node); });
  if (fidelity) {
    assert.ok(nodes.filter(n => n.type === "image").length >= 2, "faltan la imagen responsive o el recurso blob");
    const clipped = nodes.find(n => n.insetClip && n.children?.some(child => child.type === "image" && child.alt === "Muestra bicolor"));
    assert.ok(clipped, "la imagen debe seguir editable dentro del recorte de su contenedor");
    const gradient = nodes.flatMap(node => paintsOf(node.fill)).find(p => p.type === "linear");
    assert.ok(gradient?.type === "linear");
    assert.equal(gradient.angle,90);
    assert.deepEqual(stopsOf(gradient).map(s => s.position), [0,.35,1]);
    assert.ok(nodes.some(n => n.type === "text" && n.text?.includes("prioritario") && n.fontWeight === 700));
  }
  if (fullPage) {
    for (const label of ["Catálogo", "Planes", "Fin del catálogo"])
      assert.equal(nodes.filter(n => n.text === label).length, 1, label);
    const visibleText = nodes.filter(n => n.type === "text").map(n => n.text).join(" ").replace(/\s+/g," ");
    assert.ok(!nodes.some(n => n.text?.includes("Contenido oculto M5")));
    const stamp = nodes.find(n => n.alt === "Sello de catálogo");
    assert.ok(stamp, "falta el SVG externo");
    const vectors: JavNode[] = [];
    walk([stamp], n => { if (n.type === "path") vectors.push(n); });
    assert.ok(vectors.length > 0, "la imagen SVG externa debe conservar trazados editables");
    const missing = nodes.find(n => n.name === "Imagen no disponible" && n.alt === "Recurso ausente");
    assert.deepEqual([missing?.width,missing?.height], [40,24]);
    assert.ok(nodes.some(n => n.name?.includes("Lienzo no disponible")));
    assert.ok(nodes.some(n => n.flipX || n.flipY));
    await writeFile(join(out,"structure.json"), JSON.stringify({ externalSvgPaths:vectors.length, missingImage:[missing?.width,missing?.height], adjacentText:visibleText.includes("Texto contiguo editable") }));

  }
  const title = nodes.find(n => n.text === "Plan inicial");
  assert.ok(title);
  assert.equal(nodes.filter(n => n.text === "Plan inicial").length, 1);
  assert.match(title.fontFamily ?? "", /PruebaLocal/);
  assert.doesNotMatch(JSON.stringify(nodes), /fixture-private-|blob:https?:|CANARIO-066|data-capture-(?:proposal|inspector)/i);
  assert.ok(nodes.some(n => n.type === "image") && nodes.some(n => n.type === "path") && nodes.some(n => n.text?.includes("★")));
  const canvasImage = async (name: string) => {
    const image = await rpc<{ data: string; scale: number; width: number; height: number }>("exportImage", { docId, id: rootId, format: "png", scale: 1 });
    assert.equal(image.scale, 1);
    await writeFile(join(out, name), Buffer.from(image.data, "base64"));
    return { ...(await fileEvidence(out, name)), width: image.width, height: image.height, scale: image.scale };
  };
  const importedRevision = await confirm();
  const before = await canvasImage("canvas-before.png");
  assert.equal(await confirm(), importedRevision);
  const layers = nodes.map(({ id, type, name, x, y, width, height, text, rotation, insetClip, fontFamily, fontWeight }) =>
    ({ id, type, name, x, y, width, height, text, rotation, insetClip, fontFamily, fontWeight }));
  await writeFile(join(out, "canvas-layers.json"), JSON.stringify(layers, null, 2) + "\n");
  stage("canvas-before", { docId, pageId: state.page.id, rootId, revision: importedRevision, png: before,
    layers: await fileEvidence(out, "canvas-layers.json"), fonts: (await fonts()).document.map(f => f.family) });
  stage("download");
  await click(editor, `document.querySelector('[data-layer-id="${rootId}"]')`);
  await click(editor, "document.querySelector('[role=tab][data-value=code]')");
  const download = button("Descargar sitio estático");
  await waitFor("botón de descarga", () => editor.eval<boolean>(`!!(${download}) && !(${download}).disabled`));
  const downloadRequests = () => editor.eval<{ node: string; docId: string; status: number; requestedRevision: string; revision: string | null }[]>("window.__f4.downloads");
  let missingFont: unknown;
  if (qualification && !fullPage) {
    // La tarjeta usa la fuente propia. El control negativo solicita Inter en una edición reversible.
    await editor.eval(`window.__f4.ws.send(${JSON.stringify(JSON.stringify({
      type: "ops", docId, ops: [{ op: "update", id: title.id, props: { fontFamily: "Inter" } }],
    }))}); true`);
    await confirm();
    await rename(fontSheet, fontSheet + ".disabled");
    try {
      await click(editor, download);
      const failed = await waitFor("error de fuente sin caché", async () => (await downloadRequests()).at(-1));
      assert.equal(failed.status, 400);
      const message = await waitFor("error visible de Inter", () => editor.eval<string>(
        `Array.from(document.querySelectorAll('[role="status"]')).find(el => /fuente.*Inter/i.test(el.textContent))?.textContent`,
      ));
      assert.deepEqual(await readdir(downloads), [], "La falta de una fuente no debe crear un archivo");
      missingFont = { status: failed.status, message, fileCreated: false };
    } finally { await rename(fontSheet + ".disabled", fontSheet); }
    assert.ok((await rpc<{ undone: boolean }>("undo", { docId })).undone);
    await confirm();
  }
  const downloadMark = (await downloadRequests()).length;
  const edit = { type: "ops", docId, ops: [{ op: "update", id: title.id, props: { text: "Plan editado" } }, { op: "update", id: rootId, props: { width: 333 } }] };
  // Mismo socket y mismo turno: la barrera de descarga tiene que esperar estas ediciones.
  await editor.eval(`window.__f4.ws.send(${JSON.stringify(JSON.stringify(edit))}); (${download}).click(); true`);
  await waitFor("descarga de index.html", async () => {
    try { return (await readFile(join(downloads, "index.html"), "utf8")).includes("Plan editado"); } catch { return false; }
  });
  const downloadAck = (await downloadRequests()).slice(downloadMark);
  assert.equal(downloadAck.length, 1);
  const [ack] = downloadAck;
  assert.ok(ack?.revision && ack.status === 200);
  assert.equal(ack.node, rootId);
  assert.equal(ack.docId, docId);
  assert.equal(ack.requestedRevision, ack.revision);
  assert.notEqual(ack.revision, importedRevision);
  const html = await readFile(join(downloads, "index.html"), "utf8");
  assert.doesNotMatch(html, /fixture-private-|blob:https?:|attachment:|<script\b|\son[a-z]+=|CANARIO-066|data-capture-(?:proposal|inspector)/i);
  assert.match(html, /Plan editado/);
  assert.doesNotMatch(html, /Plan inicial/);
  await copyFile(join(downloads, "index.html"), join(out, "index.html"));
  stage("download", { ...ack, missingFont, artifact: await fileEvidence(out, "index.html") });
  stage("canvas-edited");
  const edited = await rpc<{ nodes: JavNode[] }>("getNodes", { docId, ids: [rootId], depth: 24 });
  const editedNodes: JavNode[] = [];
  walk(edited.nodes, node => { editedNodes.push(node); });
  assert.equal(edited.nodes[0]?.width, 333);
  assert.equal(editedNodes.find(node => node.id === title.id)?.text, "Plan editado");
  assert.equal(await confirm(), ack.revision);
  const editedPng = await canvasImage("canvas-edited.png");
  const titleParent = nodes.find(node => node.children?.some(child => child.id === title.id));
  const witnessIds = {
    tarjeta: fullPage ? titleParent?.id : rootId,
    título: title.id,
    icono: nodes.find(node => node.type === "path")?.id,
    imagen: nodes.find(node => node.alt === "Muestra bicolor")?.id,
    ...(fullPage ? { cabecera: nodes.find(node => node.text === "Catálogo")?.id, pie: nodes.find(node => node.text === "Fin del catálogo")?.id } : {}),
  };
  const witnesses = await editor.eval<RegionWitnesses>(`(() => {
    const node = id => document.querySelector('[data-jav-id="' + CSS.escape(id) + '"]');
    const root = node(${JSON.stringify(rootId)});
    if (!root) throw new Error("El frame editado no está montado en el canvas");
    const origin = root.getBoundingClientRect();
    const scale = origin.width / root.offsetWidth;
    return Object.fromEntries(Object.entries(${JSON.stringify(witnessIds)}).flatMap(([name, id]) => {
      const el = node(id); if (!el) return [];
      let target = el;
      if (["título", "cabecera", "pie"].includes(name)) {
        target = document.createRange(); target.selectNodeContents(el.querySelector('[data-jav-text]') ?? el);
      }
      const b = target.getBoundingClientRect();
      return [[name, { x: (b.x - origin.x) / scale, y: (b.y - origin.y) / scale, width: b.width / scale, height: b.height / scale }]];
    }));
  })()`);
  assert.equal(await confirm(), ack.revision);
  stage("canvas-edited", { docId, rootId, revision: ack.revision, width: 333, text: "Plan editado", png: editedPng, witnesses });
  stage("undo");
  // Primero se deshacen las dos propiedades editadas en lote y luego, con un solo deshacer, la importación.
  const editUndo = await rpc<{ undone: boolean }>("undo", { docId });
  assert.ok(editUndo.undone);
  assert.ok((await fonts()).document.length > 0);
  assert.deepEqual(await roots(), [...initialRoots, rootId]);
  const afterEditUndo = await confirm();
  assert.notEqual(afterEditUndo, ack.revision);
  const insertionUndo = await rpc<{ undone: boolean }>("undo", { docId });
  assert.ok(insertionUndo.undone);
  const rootsRestored = await roots();
  const fontsRestored = (await fonts()).document.map(f => f.family);
  assert.deepEqual(rootsRestored, initialRoots);
  assert.deepEqual(fontsRestored, initialFonts);
  const afterInsertionUndo = await confirm();
  assert.notEqual(afterInsertionUndo, afterEditUndo);
  stage("undo", { rootsRestored, fontsRestored, insertionUndoSteps: 1, afterEditUndo, afterInsertionUndo });
  return rootId;
}

export async function reopenSelectedCard(out: string, fidelity: boolean, fullPage: boolean, viewport: { width: number; height: number }, signal: AbortSignal) {
  const chromePath = findChrome(process.env, process.platform);
  assert.ok(chromePath, "Se necesita Chrome para reabrir la descarga");
  const tmp = await mkdtemp(join(tmpdir(), "jav-static-site-"));
  // El lanzador de producción conserva sus opciones; el de QA fija sRGB para las comparaciones del catálogo.
  const shim = join(tmp, "chrome");
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  try {
    await writeFile(shim, `#!/bin/sh\nexec ${quote(chromePath)} --enable-automation --force-color-profile=srgb "$@"\n`, { mode: 0o700 });
    return await openFile(shim, tmp);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }

  async function openFile(executable: string, tmpRoot: string) {
    signal.throwIfAborted();
    const chrome = await launchChrome({ chromePath: executable, size: viewport, tmpRoot });
    const cdp = createCdp(chrome.input, chrome.output);
    const abort = addAbortListener(signal, () => cdp.close());
    const profile = createHash("sha256").update(chrome.profile).digest("hex");
    let result: Awaited<ReturnType<typeof collect>>;
    try {
      signal.throwIfAborted();
      result = await collect();
    } finally {
      abort[Symbol.dispose]();
      cdp.close();
      await chrome.kill();
    }
    assert.ok(!existsSync(chrome.profile), "Chrome debe borrar el perfil temporal");
    return { ...result, profileRemoved: true };

    async function collect() {
        const browser = await cdp.send("Browser.getVersion");
        const commandLine = await cdp.send("Browser.getBrowserCommandLine");
        assert.ok(Array.isArray(commandLine.arguments) && commandLine.arguments.includes("--force-color-profile=srgb") &&
          commandLine.arguments.includes(`--user-data-dir=${chrome.profile}`), "Chrome debe ejecutar el perfil aislado y sRGB");
        const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
        const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
        const sid = String(sessionId);
        const remote: string[] = [];
        cdp.on("Network.requestWillBeSent", (event, session) => {
          const url = (event.request as { url?: string })?.url ?? "";
          if (session === sid && /^https?:/.test(url)) remote.push(url);
        });
        await cdp.send("Network.enable", {}, sid);
        await cdp.send("Emulation.setDeviceMetricsOverride", { ...viewport, deviceScaleFactor: 1, mobile: false }, sid);
        await cdp.send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] }, sid);
        const file = pathToFileURL(join(out, "index.html")).href;
        const navigation = await cdp.send("Page.navigate", { url: file }, sid);
        assert.equal(navigation.errorText, undefined);
        const result = await waitFor("sitio editado", async () => {
          const r = await cdp.send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
            const root = document.body?.firstElementChild;
            if (location.href !== ${JSON.stringify(file)} || document.readyState !== 'complete' || !root?.textContent.includes('Plan editado')) return false;
            await document.fonts.ready;
            const sources = [...root.querySelectorAll('*')].map(e => getComputedStyle(e).backgroundImage).filter(s => s.startsWith('url("data:image/'));
            const imageWidths = await Promise.all(sources.map(async s => {
              const image = new Image(); image.src = s.slice(5, -2); await image.decode(); return image.naturalWidth;
            }));
            const fontWeights = [...document.fonts].filter(f => f.status === 'loaded' && f.family.includes('PruebaLocal')).map(f => f.weight);
            const heading = root.querySelector('h2')?.textContent;
            const imageLabel = !!root.querySelector('[role=img][aria-label=\"Muestra bicolor\"]');
            const clippedImage = root.querySelector('[role=img][aria-label="Muestra bicolor"]');
            let clipped = false;
            for (let el = clippedImage?.parentElement; el; el = el.parentElement) {
              if (/inset.*round.*6px/.test(getComputedStyle(el).clipPath)) clipped = true;
            }
            const box = root.getBoundingClientRect();
            return { clipped, width: box.width, height: box.height, dpr: devicePixelRatio, viewport: [innerWidth, innerHeight],
              image: imageWidths[0], imageWidths, fontWeights, heading, imageLabel, vector: !!root.querySelector('[style*="clip-path:path"]'), fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family) };
          })()` }, sid);
          const exception = r.exceptionDetails as { exception?: { description?: string }; text: string } | undefined;
          if (exception) throw new Error(exception.exception?.description ?? exception.text);
          return (r.result as { value?: { width: number; height: number; dpr: number; viewport: number[]; image: number; imageWidths: number[]; fontWeights: string[]; heading?:string; imageLabel:boolean; clipped:boolean; vector: boolean; fonts: string[] } }).value;
        });
        assert.equal(result.width, 333);
        assert.ok(result.image && result.vector && result.fonts.some(f => f.includes("PruebaLocal")), JSON.stringify(result));
        if (fidelity) {
          assert.ok(result.imageWidths.includes(16), "El HTML debe decodificar la imagen blob sin la sesión");
          assert.ok(result.fontWeights.includes("100 900"), JSON.stringify(result.fontWeights));
          assert.equal(result.heading, "Plan editado");
          assert.ok(result.clipped, "El sitio reabierto conserva el recorte redondeado de la imagen");
          assert.ok(result.imageLabel, "La imagen exportada conserva su nombre accesible");
        }
        if (fullPage) {
          const structure = JSON.parse(await readFile(join(out,"structure.json"),"utf8")) as {adjacentText:boolean};
          const seal = await cdp.send("Runtime.evaluate", {
            returnByValue: true,
            expression: `!!document.querySelector('[aria-label="Sello de catálogo"] [style*="clip-path:path"]')`,
          }, sid);
          assert.equal((seal.result as {value?:boolean}).value,true,"El sello externo debe reabrirse como vector");
          assert.ok(structure.adjacentText, "Se perdió el párrafo editable al importar");
          const repaired = await cdp.send("Runtime.evaluate", {returnByValue:true,expression:"document.body.innerText.replace(/\\s+/g,' ').includes('Texto contiguo editable')"},sid);
          assert.equal((repaired.result as {value?:boolean}).value,true);
        }
        assert.equal(result.dpr, 1);
        assert.deepEqual(result.viewport, [viewport.width, viewport.height]);
        const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport:true, clip: { x: 0, y: 0, width: result.width, height: result.height, scale: 1 } }, sid);
        await writeFile(join(out, "offline.png"), Buffer.from(String(shot.data), "base64"));
        assert.deepEqual(remote, []);
        return { ...result, remote, browser, chromePath, colorProfile: "sRGB", profile, artifact: await fileEvidence(out, "index.html"), png: await fileEvidence(out, "offline.png") };
    }

  }
}
