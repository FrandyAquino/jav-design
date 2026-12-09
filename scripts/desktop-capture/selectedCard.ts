// Prueba nativa del elemento elegido, el documento editable y la descarga que se abre sin el sitio original.
import assert from "node:assert/strict";
import { copyFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { paintsOf, stopsOf } from "../../src/core/model/paints.ts";
import { walk } from "../../src/core/model/tree.ts";
import type { JavNode } from "../../src/core/model/types.ts";
import { createCdp } from "../../src/server/web/cdp.ts";
import { findChrome, launchChrome } from "../../src/server/web/chrome.ts";
import { diffImages, type Region } from "../web-capture/pixelDiff.ts";
import { decodePng } from "../web-capture/png.ts";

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
}

export async function checkSelectedCard({ editor, openGuest, navigate, origin, downloads, out, fullPage = false, fidelity = false }: CardContext) {
  async function rpc<T>(method: string, params: Record<string, unknown>): Promise<T> {
    const response = await fetch(origin + "/api/rpc", {
      method: "POST", headers: { "content-type": "application/json", "x-jav-client": "qa" }, body: JSON.stringify({ method, params }),
    });
    const result = await response.json() as { ok: boolean; result: T; error?: string };
    assert.ok(result.ok, result.error || method);
    return result.result;
  }

  await click(editor, button("Navegador web"));
  await waitFor("vista integrada", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.type === 'capture:state' && x.m.embedded && x.m.state === 'open')"));
  await navigate();
  const guest = await openGuest();
  let rootId: string;
  try {
    await waitFor("contenido del catálogo", () => guest.eval<boolean>("!!document.querySelector('article img') && document.readyState === 'complete'"));
    await waitFor("ancho de la vista integrada", () => guest.eval<boolean>("innerWidth >= 430"));
    if (fidelity) await waitFor("imagen local cargada", () => guest.eval<boolean>("document.querySelector('article img[alt=\"Muestra bicolor\"]')?.naturalWidth === 16"));
    const box = await guest.eval<{ x: number; y: number; width: number; height: number }>(
      "(async () => { await document.fonts.ready; await document.images[0].decode(); return document.querySelector('article').getBoundingClientRect().toJSON(); })()",
    );
    if (fullPage) {
      const regions: Region[] = [{ name: "tarjeta", box: { ...box } }];
      await writeFile(join(out, "source-regions.json"), JSON.stringify(regions));
      const extent = await guest.eval<{width:number;height:number}>("({width:innerWidth,height:document.scrollingElement.scrollHeight})");
      Object.assign(box,extent,{x:0,y:0});
    }
    const source = await guest.send<{ data: string }>("Page.captureScreenshot", { format: "png", captureBeyondViewport: fullPage, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 / await guest.eval<number>("devicePixelRatio") } });
    await writeFile(join(out, "source.png"), Buffer.from(source.data, "base64"));
    if (fullPage) {
      assert.ok(await guest.eval<number>("(scrollTo(0,700),scrollY)") > 0);
      await click(editor, button("Importar página entera"));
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
      await waitFor("artículo seleccionado", () => editor.eval<boolean>("window.__f4.msgs.some(x => x.m.label?.startsWith('article'))"));
      await click(editor, button("Capturar"));
    }
    const done = await waitFor("importación", () => editor.eval<{ id: string; ok: boolean; width: number; height: number }>("window.__f4.msgs.find(x => x.m.type === 'capture:done' && !x.m.proposal)?.m"));
    assert.ok(done.ok, JSON.stringify(done));
    assert.ok(Math.abs(done.width - box.width) <= 2 && Math.abs(done.height - box.height) <= 2, JSON.stringify({ done, box, trail: await editor.eval("window.__f4.msgs.filter(x => x.m.type === 'capture:picked').map(x=>x.m.label)") }));
    const ghost = await editor.eval<{ w: number; h: number }>("window.__f4.msgs.find(x => x.m.type === 'capture:ghost')?.m");
    if (!fullPage) assert.ok(ghost && Math.abs(ghost.w - box.width) <= 2 && Math.abs(ghost.h - box.height) <= 2, "La vista previa debe medir lo mismo que la tarjeta");
    rootId = done.id;
  } finally {
    guest.close();
  }
  await click(editor, button("Navegador web"));
  const result = await rpc<{ nodes: JavNode[] }>("getNodes", { ids: [rootId], depth: 24 });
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
    assert.ok(nodes.some(n => n.text === "Fin del catálogo"));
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
  assert.ok(nodes.some(n => n.type === "image") && nodes.some(n => n.type === "path") && nodes.some(n => n.text?.includes("★")));
  const canvasImage = async (name: string) => {
    const image = await rpc<{ data: string }>("exportImage", { id: rootId, format: "png", scale: 1 });
    await writeFile(join(out, name), Buffer.from(image.data, "base64"));
  };
  await canvasImage("canvas-before.png");
  await click(editor, `document.querySelector('[data-layer-id="${rootId}"]')`);
  await click(editor, "document.querySelector('[role=tab][data-value=code]')");
  const download = button("Descargar sitio estático");
  await waitFor("botón de descarga", () => editor.eval<boolean>(`!!(${download}) && !(${download}).disabled`));
  const edit = { type: "ops", ops: [{ op: "update", id: title.id, props: { text: "Plan editado" } }, { op: "update", id: rootId, props: { width: 333 } }] };
  // Mismo socket y mismo turno: la barrera de descarga tiene que esperar estas ediciones.
  await editor.eval(`window.__f4.ws.send(${JSON.stringify(JSON.stringify(edit))}); (${download}).click(); true`);
  await waitFor("descarga de index.html", async () => {
    try { return (await readFile(join(downloads, "index.html"), "utf8")).includes("Plan editado"); } catch { return false; }
  });
  await canvasImage("canvas-edited.png");
  const html = await readFile(join(downloads, "index.html"), "utf8");
  assert.doesNotMatch(html, /fixture-private-|blob:https?:|attachment:/i);
  await copyFile(join(downloads, "index.html"), join(out, "index.html"));
  // Primero se deshacen las dos propiedades editadas en lote y luego, con un solo deshacer, la importación.
  assert.ok((await rpc<{ undone: boolean }>("undo", {})).undone);
  const fonts = () => rpc<{ document: unknown[] }>("listFonts", { query: "PruebaLocal" });
  assert.ok((await fonts()).document.length > 0);
  assert.ok((await rpc<{ undone: boolean }>("undo", {})).undone);
  assert.equal((await fonts()).document.length, 0);
  assert.ok(!(await rpc<{ nodes: JavNode[] }>("getNodes", { depth: 0 })).nodes.some(n => n.id === rootId));
  return rootId;
}

export async function reopenSelectedCard(out: string, fidelity = false, fullPage = false) {
  const chromePath = findChrome(process.env, process.platform);
  assert.ok(chromePath, "Se necesita Chrome para reabrir la descarga");
  const chrome = await launchChrome({ chromePath, size: { width: 900, height: 700 } });
  const cdp = createCdp(chrome.input, chrome.output);
  try {
    const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const sid = String(sessionId);
    const remote: string[] = [];
    cdp.on("Network.requestWillBeSent", (event, session) => {
      const url = (event.request as { url?: string })?.url ?? "";
      if (session === sid && /^https?:/.test(url)) remote.push(url);
    });
    await cdp.send("Network.enable", {}, sid);
    await cdp.send("Network.setBlockedURLs", { urls: ["http://*", "https://*"] }, sid);
    await cdp.send("Page.navigate", { url: pathToFileURL(join(out, "index.html")).href }, sid);
    const result = await waitFor("sitio editado", async () => {
      const r = await cdp.send("Runtime.evaluate", { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const root = document.body?.firstElementChild;
        if (!root?.textContent.includes('Plan editado')) return false;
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
        return { clipped, width: box.width, height: box.height, image: imageWidths[0], imageWidths, fontWeights, heading, imageLabel, vector: !!root.querySelector('[style*="clip-path:path"]'), fonts: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family) };
      })()` }, sid);
      return (r.result as { value?: { width: number; height: number; image: number; imageWidths: number[]; fontWeights: string[]; heading?:string; imageLabel:boolean; clipped:boolean; vector: boolean; fonts: string[] } }).value;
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
    assert.deepEqual(remote, []);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport:true, clip: { x: 0, y: 0, width: result.width, height: result.height, scale: 1 } }, sid);
    await writeFile(join(out, "offline.png"), Buffer.from(String(shot.data), "base64"));
    const sourceRegions: Region[] = fullPage ? JSON.parse(await readFile(join(out, "source-regions.json"), "utf8")) : [];
    const compare = async (a: string, b: string, minScore: number, regions: Region[] = []) => {
      const diff = diffImages(decodePng(await readFile(join(out, a))), decodePng(await readFile(join(out, b))), {regions});
      assert.ok(!diff.sizeMismatch, a + " / " + b);
      assert.ok(diff.score >= minScore, `${a} / ${b}: ${diff.score} < ${minScore}`);
      for (const region of diff.regions) assert.ok(!region.empty && region.score >= minScore, region.name + ": " + region.score);
      return { regions: diff.regions, score: diff.score, minScore, different: diff.different, pixels: diff.pixels };
    };
    const editedRegions: Region[] = fullPage ? sourceRegions.map(r => ({...r,box:{...r.box,width:Math.min(r.box.width,result.width-r.box.x)}})) : [];
    return { ...result, remote, sourceToCanvas: await compare("source.png", "canvas-before.png", 95, sourceRegions), editedToSite: await compare("canvas-edited.png", "offline.png", 97.7, editedRegions) };
  } finally {
    cdp.close();
    await chrome.kill();
  }
}
