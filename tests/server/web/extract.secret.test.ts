// C2 en los extractores v1 y v2 (spec 025 / 066): un texto o campo con `-webkit-text-security` nunca sale de la
// página, ni por un campo, ni por el texto de un bloque, ni por un SVG en línea. Los extractores corren en un Chrome
// real (perfil temporal aislado de `launchChrome`, sin red: `Page.setDocumentContent`); sin `CHROME_PATH` las
// pruebas se omiten, como el humo de v2.
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { webImportOp } from "../../../src/core/web/webImport.ts";
import { WEB_SECRET_MASK, parseWebTree, type WebNode, type WebTree } from "../../../src/core/web/webTree.ts";
import { type CdpParams, type RawCdpClient, createRawCdp } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { extractExpression } from "../../../src/server/web/extract.ts";
import { collectLiveResources, createResourceCollector } from "../../../src/server/web/liveResources.ts";
import { captureSnapshotBytes, prepareSnapshotSession, runSnapshotHelper, selectorBackendNodeId } from "../../../src/server/web/snapshot.ts";

const chromePath = process.env.CHROME_PATH;
const hasChrome = (() => {
  try {
    return !!chromePath && statSync(chromePath).isFile();
  } catch {
    return false;
  }
})();
const withChrome = { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 } as const;

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null ? (v as CdpParams) : {});

function* walk(node: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [node];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.k === "box") for (const c of x.children) stack.push(c);
  }
}

interface Page {
  cdp: RawCdpClient;
  sessionId: string;
  contextId: number;
  frameId: string;
}

/** Abre `html` en un Chrome aislado, con un mundo aislado como el del importador, y lo cierra siempre. */
async function withPage<T>(html: string, run: (p: Page) => Promise<T>): Promise<T> {
  const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 800, height: 600 } });
  const cdp = createRawCdp(chrome.input, chrome.output);
  try {
    const infos = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
    const targetId = String(rec(infos.find((t) => rec(t).type === "page")).targetId);
    const sessionId = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    prepareSnapshotSession(cdp, sessionId);
    const s = (m: string, p: CdpParams = {}) => cdp.send(m, p, sessionId);
    await s("Page.enable");
    const frameId = String(rec(rec((await s("Page.getFrameTree")).frameTree).frame).id);
    await s("Page.setDocumentContent", { frameId, html });
    const world = await s("Page.createIsolatedWorld", { frameId, worldName: "jav-prueba", grantUniveralAccess: false });
    return await run({ cdp, sessionId, contextId: Number(world.executionContextId), frameId });
  } finally {
    cdp.close();
    await chrome.kill();
  }
}

/** JSON del extractor v1 (el mismo `extractExpression` que usa el importador). */
async function extractV1(p: Page): Promise<string> {
  const out = await p.cdp.send("Runtime.evaluate", { expression: extractExpression(null), contextId: p.contextId, returnByValue: true }, p.sessionId);
  return String(rec(out.result).value);
}

/** JSON del extractor v2 por el camino real: snapshot → plan → ayudante en el mundo aislado → árbol. */
async function extractV2Json(p: Page, selector?: string): Promise<string> {
  const target = { sessionId: p.sessionId, contextId: p.contextId };
  const id = selector ? await selectorBackendNodeId(p.cdp, target, selector) : undefined;
  const bytes = await captureSnapshotBytes(p.cdp, p.sessionId);
  const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 }, ...(id ? { selectorBackendId: id } : {}) });
  const helper = await runSnapshotHelper(p.cdp, target, planned.plan, undefined, id);
  return finishDecode(planned, helper.json);
}

/** Documento Jav resultante de importar el árbol (lo que de verdad se guarda). */
function importedDoc(tree: WebTree): string {
  const { op } = webImportOp(tree, { name: "prueba", images: new Map() }, null);
  return JSON.stringify(applyOps(blankDocument("Prueba"), [op]).doc);
}

// Valores precargados como atributo o texto (v1 solo lee eso): todos llevan el canario y ninguno debe salir.
const HTML = `<!doctype html><html><head><style>
  body { font: 16px/1.4 sans-serif; margin: 20px; }
  .seg { -webkit-text-security: disc; }
  .libre { -webkit-text-security: square; }
  .nada { -webkit-text-security: none; }
</style></head><body>
  <p>Visible CANARIO-066-VISIBLE</p>
  <input id="pin" class="seg" value="CANARIO-066-PIN">
  <input id="vacio" class="seg" placeholder="Tu PIN">
  <input id="clave" type="password" value="CANARIO-066-CLAVE">
  <textarea id="notas" class="seg">CANARIO-066-NOTAS</textarea>
  <span class="seg">CANARIO-066-TEXTO</span>
  <p>Mezcla <b>negrita</b> y <span class="seg">CANARIO-066-TRAMO</span> fin</p>
  <div class="libre">CANARIO-066-SUELTO<div>bloque</div></div>
  <div class="seg"><span class="nada">CANARIO-066-ANULADO</span></div>
</body></html>`;

test("v1: -webkit-text-security enmascara campos, textos, tramos y texto suelto (C2)", withChrome, async () => {
  const json = await withPage(HTML, extractV1);
  // Ningún secreto sale, por ninguna vía (ni el texto del bloque de un tramo, ni un campo).
  for (const secret of ["PIN", "CLAVE", "NOTAS", "TEXTO", "TRAMO", "SUELTO"]) assert.ok(!json.includes(`CANARIO-066-${secret}`), `${secret} salió de la página`);
  assert.ok(json.includes("CANARIO-066-VISIBLE"), "el texto normal sí sale");

  const tree = parseWebTree(json);
  const nodes = [...walk(tree.root)];
  const fields = nodes.filter((n) => n.k === "field");
  const masked = fields.filter((n) => n.k === "field" && n.text === WEB_SECRET_MASK && !n.placeholder);
  assert.equal(masked.length, 3, "pin, contraseña y notas: máscara fija, sin la longitud del valor");
  assert.ok(fields.some((n) => n.k === "field" && n.placeholder && n.text === "Tu PIN"), "sin valor: el placeholder");
  const texts = nodes.flatMap((n) => (n.k === "text" ? [n.text, ...(n.runs ?? []).map((r) => r.text)] : []));
  assert.ok(texts.some((t) => t === WEB_SECRET_MASK), "el texto seguro se ve como la máscara fija");
  assert.ok(texts.some((t) => t.includes("Mezcla") && t.includes(WEB_SECRET_MASK)), "el tramo seguro de un párrafo mixto se enmascara");
  // Regresión: ninguna racha de «•» distinta de la máscara fija (antes, un «•» por carácter revelaba la longitud).
  for (const t of texts) for (const run of t.match(/•+/gu) ?? []) assert.equal(run, WEB_SECRET_MASK, `racha de ${run.length} símbolos`);
});

// Etiquetas de controles, párrafos con un tramo protegido del mismo estilo y SVG en línea (hallazgos 1–3).
const LABELS = `<!doctype html><html><head><style>
  body { font: 16px/1.4 sans-serif; margin: 20px; }
  .seg { -webkit-text-security: disc; }
</style></head><body>
  <p id="parrafo">Prefijo publico <span class="seg">CANARIO-066-MEDIO</span> sufijo publico</p>
  <button id="boton">Pagar <span class="seg">CANARIO-066-BOTON</span> ahora</button>
  <select id="lista" class="seg"><option>CANARIO-066-OPCION</option></select>
  <select id="normal"><option>Opcion publica</option></select>
  <svg id="dibujo" width="200" height="60" viewBox="0 0 200 60">
    <rect width="200" height="60" fill="#eef"/>
    <text class="seg" x="4" y="20">CANARIO-066-SVGTEXTO</text>
    <text x="4" y="50">Leyenda publica</text>
    <foreignObject x="0" y="0" width="200" height="60">
      <div xmlns="http://www.w3.org/1999/xhtml"><input type="password" value="CANARIO-066-FOCLAVE"><p>CANARIO-066-FOTEXTO</p></div>
    </foreignObject>
  </svg>
</body></html>`;

const LABEL_CANARIES = ["MEDIO", "BOTON", "OPCION", "SVGTEXTO", "FOCLAVE", "FOTEXTO"];

/** Comprobaciones comunes a v1 y v2 sobre el JSON del árbol y el documento importado. */
function assertLabels(json: string, extractor: string): void {
  for (const c of LABEL_CANARIES) assert.ok(!json.includes(`CANARIO-066-${c}`), `${extractor}: ${c} salió en el árbol`);
  const tree = parseWebTree(json);
  const nodes = [...walk(tree.root)];
  const texts = nodes.flatMap((n) => (n.k === "text" ? [n.text, ...(n.runs ?? []).map((r) => r.text)] : []));
  assert.ok(texts.includes(`Prefijo publico ${WEB_SECRET_MASK} sufijo publico`), `${extractor}: prefijo y sufijo públicos se conservan (${JSON.stringify(texts)})`);
  const fields = nodes.flatMap((n) => (n.k === "field" ? [n] : []));
  assert.ok(fields.some((f) => f.tag === "button" && f.text === `Pagar ${WEB_SECRET_MASK} ahora`), `${extractor}: botón con su tramo enmascarado`);
  const selects = fields.filter((f) => f.tag === "select");
  assert.ok(selects.some((f) => f.text === WEB_SECRET_MASK), `${extractor}: select protegido = máscara fija`);
  assert.ok(selects.some((f) => f.text === "Opcion publica"), `${extractor}: un select normal conserva su opción`);
  assert.equal(tree.svgs.length, 1, `${extractor}: el SVG sale`);
  const svg = tree.svgs[0]!;
  assert.doesNotMatch(svg, /foreignObject/i, `${extractor}: sin foreignObject`);
  // El lienzo no importa `<text>` de un SVG: la copia no lleva ningún texto (ni el protegido ni el público).
  assert.doesNotMatch(svg, /<text|Leyenda publica/, `${extractor}: sin texto en el SVG`);
  assert.match(svg, /<rect /, `${extractor}: la geometría sigue`);
  for (const t of texts) for (const run of t.match(/•+/gu) ?? []) assert.equal(run, WEB_SECRET_MASK, `${extractor}: racha de ${run.length} símbolos`);

  const doc = importedDoc(tree);
  for (const c of LABEL_CANARIES) assert.ok(!doc.includes(`CANARIO-066-${c}`), `${extractor}: ${c} llegó al documento`);
  assert.ok(doc.includes(`Pagar ${WEB_SECRET_MASK} ahora`) && doc.includes("Prefijo publico"), `${extractor}: el documento conserva lo público`);
}

test("v1: botón, select y SVG en línea enmascaran lo protegido; el texto público contiguo se conserva (C2)", withChrome, async () => {
  assertLabels(await withPage(LABELS, extractV1), "v1");
});

test("v2: select protegido y SVG en línea (foreignObject, texto protegido) por el camino real del ayudante (C2)", withChrome, async () => {
  assertLabels(await withPage(LABELS, extractV2Json), "v2");
});

// H1: opción elegida protegida por su estilo, por su `<optgroup>`, en listas `size` y `multiple` (con layout) y en
// desplegables (sin layout: lo decide el ayudante en v2).
const OPTIONS = `<!doctype html><html><head><style>
  body { font: 16px/1.4 sans-serif; margin: 20px; }
  .seg { -webkit-text-security: disc; }
</style></head><body>
  <select id="propia"><option class="seg" selected>CANARIO-066-PROPIA</option><option>Otra</option></select>
  <select id="grupo"><optgroup class="seg" label="g"><option selected>CANARIO-066-GRUPO</option></optgroup></select>
  <select id="lista" size="3"><option>Publica uno</option><option class="seg" selected>CANARIO-066-LISTA</option></select>
  <select id="varias" multiple><optgroup class="seg" label="g"><option selected>CANARIO-066-VARIAS</option></optgroup></select>
  <select id="abierta" size="3"><option selected>Lista publica</option><option>Otra publica</option></select>
</body></html>`;
const OPTION_CANARIES = ["PROPIA", "GRUPO", "LISTA", "VARIAS"];

function assertOptions(json: string, extractor: string): void {
  for (const c of OPTION_CANARIES) assert.ok(!json.includes(`CANARIO-066-${c}`), `${extractor}: ${c} salió en el árbol`);
  const tree = parseWebTree(json);
  const selects = [...walk(tree.root)].flatMap((n) => (n.k === "field" && n.tag === "select" ? [n] : []));
  assert.equal(selects.filter((f) => f.text === WEB_SECRET_MASK).length, 4, `${extractor}: los cuatro protegidos, máscara fija (${JSON.stringify(selects.map((f) => f.text))})`);
  assert.ok(selects.some((f) => f.text === "Lista publica"), `${extractor}: una lista normal conserva su opción`);
  const doc = importedDoc(tree);
  for (const c of OPTION_CANARIES) assert.ok(!doc.includes(`CANARIO-066-${c}`), `${extractor}: ${c} llegó al documento`);
}

test("v1: opción elegida protegida (estilo propio, optgroup, size, multiple) → máscara (C2)", withChrome, async () => {
  assertOptions(await withPage(OPTIONS, extractV1), "v1");
});

test("v2: opción elegida protegida (estilo propio, optgroup, size, multiple) → máscara por el camino real (C2)", withChrome, async () => {
  assertOptions(await withPage(OPTIONS, extractV2Json), "v2");
});

test("v2: sin opciones protegidas, un desplegable conserva su opción (el ayudante lo confirma)", withChrome, async () => {
  const html = `<!doctype html><html><body><select><option selected>Desplegable publico</option></select></body></html>`;
  const tree = parseWebTree(await withPage(html, extractV2Json));
  const selects = [...walk(tree.root)].flatMap((n) => (n.k === "field" && n.tag === "select" ? [n] : []));
  assert.deepEqual(selects.map((f) => f.text), ["Desplegable publico"]);
});

// H2: el SVG en línea sale con lista blanca: nada de atributos ni elementos de texto o metadatos de la página.
const SVG_META = `<!doctype html><html><head><style>
  body { margin: 20px; }
  .cls { fill: rgb(0, 128, 0); }
</style></head><body>
  <svg id="CANARIO-066-SVGID" class="cls" width="120" height="60" viewBox="0 0 120 60" aria-label="CANARIO-066-ARIA" title="CANARIO-066-TITLEATTR"
    data-x="CANARIO-066-DATA" xmlns:xlink="http://www.w3.org/1999/xlink" onclick="CANARIO-066-ON">
    <title>CANARIO-066-TITLE</title>
    <desc>CANARIO-066-DESC</desc>
    <metadata><x xmlns="urn:x">CANARIO-066-META</x></metadata>
    <!-- CANARIO-066-COMENTARIO -->
    <style>/* CANARIO-066-STYLE */ rect { stroke-width: 2px; }</style>
    <defs><linearGradient id="CANARIO-066-GRADID" aria-label="CANARIO-066-GRADARIA"><stop offset="0" stop-color="#f00"/><stop offset="1" stop-color="#00f"/></linearGradient></defs>
    <rect x="0" y="0" width="60" height="60" fill="url(#CANARIO-066-GRADID)" aria-describedby="CANARIO-066-DESCBY" data-y="CANARIO-066-DATAY"/>
    <g role="img" aria-roledescription="CANARIO-066-ROLE"><circle cx="90" cy="30" r="20"/></g>
    <use xlink:href="#CANARIO-066-SVGID" data-z="CANARIO-066-USE"/>
    <a href="https://CANARIO-066-LINK.example/"><path d="M0 0L10 10"/></a>
  </svg>
</body></html>`;

function assertSvgMeta(json: string, extractor: string): void {
  assert.doesNotMatch(json, /CANARIO-066/, `${extractor}: ningún canario del SVG en el árbol`);
  const tree = parseWebTree(json);
  assert.equal(tree.svgs.length, 1, `${extractor}: el SVG sale`);
  const svg = tree.svgs[0]!;
  assert.match(svg, /<linearGradient id="j\d+"/, `${extractor}: degradado con id renombrado`);
  assert.match(svg, /fill="url\(#j\d+\)"/, `${extractor}: la referencia al degradado se reescribe`);
  assert.match(svg, /<circle [^>]*r="20"/, `${extractor}: geometría intacta`);
  assert.doesNotMatch(svg, /aria-|data-|title|desc|metadata|style|onclick|role/i, `${extractor}: sin atributos ni elementos fuera de la lista`);
  const doc = importedDoc(tree);
  assert.doesNotMatch(doc, /CANARIO-066/, `${extractor}: ningún canario en el documento`);
  assert.match(doc, /"type":"path"/, `${extractor}: el SVG entra como vectores`);
}

test("v1: el SVG en línea sale con lista blanca (aria, title, data, desc, metadata, style, ids) (C2)", withChrome, async () => {
  assertSvgMeta(await withPage(SVG_META, extractV1), "v1");
});

test("v2: el SVG en línea sale con lista blanca por el camino real del ayudante (C2)", withChrome, async () => {
  assertSvgMeta(await withPage(SVG_META, extractV2Json), "v2");
});

test("v2: avisa si la pintura de una clase en un símbolo se confunde con la herencia del original", withChrome, async () => {
  const html = `<!doctype html>
    <style>.pintura { fill: #224466 }</style>
    <svg aria-hidden="true" fill="#224466" style="position:absolute;width:0;height:0">
      <defs><symbol id="sprite" viewBox="0 0 20 20"><path class="pintura" d="M2 2H18V18Z"/></symbol></defs>
    </svg>
    <svg id="icon" width="20" height="20" viewBox="0 0 20 20"><use fill="#aa2211" href="#sprite" width="20" height="20"/></svg>`;
  await withPage(html, async page => {
    const styles = await page.cdp.send("Runtime.evaluate", {
      expression: `['.pintura', '#sprite', '#icon use'].map(s => getComputedStyle(document.querySelector(s)).fill)`,
      returnByValue: true,
    }, page.sessionId);
    assert.deepEqual(rec(styles.result).value, ["rgb(34, 68, 102)", "rgb(34, 68, 102)", "rgb(170, 34, 17)"]);
    for (const selector of [undefined, "#icon"]) {
      const tree = parseWebTree(await extractV2Json(page, selector));
      assert.ok([...walk(tree.root)].some(node => node.k === "svg" && node.partialSvg));
      assert.ok((tree.counts.partialSvgs ?? 0) >= 1);
      assert.doesNotMatch(tree.svgs.join(), /pintura|sprite/);
    }
  });
});

test("v2: SVG de un sprite local permite editar trazados en la selección y en la página", withChrome, async () => {
  const html = `<!doctype html>
    <svg aria-hidden="true" style="position:absolute;width:0;height:0">
      <defs><symbol id="CANARIO-SPRITE" viewBox="0 0 20 20"><path d="M2 2H18V18Z" fill="currentColor"/></symbol></defs>
    </svg>
    <svg id="icon" style="color:#117733" width="20" height="20" viewBox="0 0 20 20"><use href="#CANARIO-SPRITE" width="20" height="20"/></svg>`;
  await withPage(html, async (page) => {
    for (const selector of [undefined, "#icon"]) {
      const json = await extractV2Json(page, selector);
      assert.doesNotMatch(json, /CANARIO-SPRITE/);
      const tree = parseWebTree(json);
      assert.ok(tree.svgs.some((svg) => /<use[^>]*href="#j\d+"/.test(svg) && svg.includes("M2 2H18V18Z")));
      const doc = importedDoc(tree);
      assert.match(doc, /"type":"path"/);
      assert.match(doc, /#117733/i);
    }
  });
});

test("v2: currentSrc de blob y SVG data se materializan sin nuevas peticiones", withChrome, async () => {
  await withPage("<article><img id='blob' width='30' height='25'><img id='data' width='30' height='25'></article>", async (page) => {
    const { cdp, sessionId, frameId } = page;
    const collector = await createResourceCollector(cdp, sessionId);
    try {
      let requests = 0;
      cdp.on("Network.requestWillBeSent", (_p, sid) => { if (sid === sessionId) requests++; });
      const result = await cdp.send("Runtime.evaluate", {
        expression: `(async () => {
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M1 1H9V9Z"/></svg>';
          const blob = document.querySelector('#blob');
          const data = document.querySelector('#data');
          const pixels = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf1sAAAAASUVORK5CYII='), (byte) => byte.charCodeAt(0));
          blob.src = URL.createObjectURL(new Blob([pixels], { type: 'image/png' }));
          data.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
          await Promise.all([blob.decode(), data.decode()]);
          return [blob.currentSrc, data.currentSrc];
        })()`,
        awaitPromise: true, returnByValue: true,
      }, sessionId);
      const sources = rec(result.result).value as string[];
      assert.ok(sources[0]?.startsWith("blob:"));
      const before = requests;
      for (const scope of [undefined, "article"]) {
        const tree = parseWebTree(await extractV2Json(page, scope));
        const captured = await collectLiveResources(collector, { images: tree.images, faces: [] }, { frameId });
        assert.deepEqual(sources.map((src) => captured.images.get(tree.images.indexOf(src))?.contentType), ["image/png", "image/svg+xml"]);
        assert.deepEqual(captured.warnings, []);
      }
      assert.equal(requests, before);
    } finally {
      collector.dispose();
    }
  });
});

// H1 (recheck): la etiqueta de un desplegable sale del ayudante POR IDENTIDAD, leyendo selección, estilo y texto en la
// misma llamada. Entre el snapshot y el ayudante la página cambia la selección del primero a una opción protegida: no
// puede salir el texto del snapshot. El segundo, público, conserva su texto aunque el primero esté protegido.
const CHANGING = `<!doctype html><html><head><style>
  body { font: 16px/1.4 sans-serif; margin: 20px; }
  .seg { -webkit-text-security: disc; }
</style></head><body>
  <select id="cambia"><option selected>CANARIO-066-ANTES</option><option class="seg">CANARIO-066-DESPUES</option></select>
  <select id="publico"><option>Uno</option><option selected>Publico estable</option></select>
</body></html>`;

test("v2: la selección cambia a una opción protegida entre snapshot y ayudante → máscara; el desplegable público conserva su texto (C2)", withChrome, async () => {
  const json = await withPage(CHANGING, async (p) => {
    const bytes = await captureSnapshotBytes(p.cdp, p.sessionId);
    const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 } });
    assert.equal(planned.plan.select?.length, 2, "el plan pide los dos desplegables");
    // La página cambia la selección después del snapshot (en su propio mundo).
    await p.cdp.send("Runtime.evaluate", { expression: `document.getElementById("cambia").selectedIndex = 1`, returnByValue: true }, p.sessionId);
    const helper = await runSnapshotHelper(p.cdp, { sessionId: p.sessionId, contextId: p.contextId }, planned.plan);
    return finishDecode(planned, helper.json);
  });
  assert.doesNotMatch(json, /CANARIO-066/, "ni el texto antiguo del snapshot ni el nuevo protegido");
  const tree = parseWebTree(json);
  const selects = [...walk(tree.root)].flatMap((n) => (n.k === "field" && n.tag === "select" ? [n] : []));
  assert.deepEqual(selects.map((f) => [f.text, !!f.secret]).sort(), [[WEB_SECRET_MASK, true], ["Publico estable", false]].sort());
  const doc = importedDoc(tree);
  assert.doesNotMatch(doc, /CANARIO-066/, "ningún canario en el documento");
  assert.ok(doc.includes("Publico estable"), "el documento conserva el desplegable público");
});

test("v2: la opción protegida del snapshot pasa a una pública antes del ayudante → sale la pública, nunca la protegida antigua (C2)", withChrome, async () => {
  // El caso del hallazgo: con un permiso global posterior (`false`), se copiaba el texto protegido del snapshot.
  const html = `<!doctype html><html><head><style>.seg { -webkit-text-security: disc; }</style></head><body><select id="s"><option class="seg" selected>CANARIO-066-VIEJA</option><option>Nueva publica</option></select></body></html>`;
  const json = await withPage(html, async (p) => {
    const bytes = await captureSnapshotBytes(p.cdp, p.sessionId);
    const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 } });
    await p.cdp.send("Runtime.evaluate", { expression: `document.getElementById("s").selectedIndex = 1`, returnByValue: true }, p.sessionId);
    const helper = await runSnapshotHelper(p.cdp, { sessionId: p.sessionId, contextId: p.contextId }, planned.plan);
    return finishDecode(planned, helper.json);
  });
  assert.doesNotMatch(json, /CANARIO-066/);
  const selects = [...walk(parseWebTree(json).root)].flatMap((n) => (n.k === "field" && n.tag === "select" ? [n] : []));
  assert.deepEqual(selects.map((f) => f.text), ["Nueva publica"]);
});
