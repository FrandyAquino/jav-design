// Compatibilidad del extractor v1 real (spec 025) con Chrome de verdad, sobre una página sin secretos
// (`tests/fixtures/web-capture/estado-vivo.html`, sin red: `Page.setDocumentContent`). Fija propiedades estables
// del árbol que el camino `JAV_WEB_EXTRACTOR=v1` debe seguir dando: texto completo, saltos de `<br>`, auto layout de
// los contenedores flex y etiquetas de campos. Además compara el árbol crudo con el v1 de la base de la spec 066
// (`8f3f28b`, regenerado en cada corrida desde git, nunca grabado) y solo admite las diferencias intencionales del
// criterio de compatibilidad de la spec (§ Criterios · Fase 1 · Reserva). Sin `CHROME_PATH` se omite, como las demás
// pruebas con Chrome; sin la base en el historial (clon superficial), se omite solo la comparación.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { svgToNode } from "../../../src/core/operations/svgImport.ts";
import { finishDecode, planDecode } from "../../../src/core/web/snapshot/snapshotDecode.ts";
import { WEB_WARNINGS, webTreeToNode } from "../../../src/core/web/webImport.ts";
import { isCleanWebSvg } from "../../../src/core/web/webSvg.ts";
import { parseWebTree, type WebNode } from "../../../src/core/web/webTree.ts";
import { type CdpParams, createRawCdp } from "../../../src/server/web/cdp.ts";
import { launchChrome } from "../../../src/server/web/chrome.ts";
import { extractExpression } from "../../../src/server/web/extract.ts";
import { captureSnapshotBytes, prepareSnapshotSession, runSnapshotHelper, selectorBackendNodeId } from "../../../src/server/web/snapshot.ts";

const chromePath = process.env.CHROME_PATH;
const hasChrome = (() => {
  try {
    return !!chromePath && statSync(chromePath).isFile();
  } catch {
    return false;
  }
})();

const ROOT = join(import.meta.dirname, "../../..");
/** Base de la spec 066: el v1 de antes del extractor v2. */
const BASE = "8f3f28b";

const rec = (v: unknown): CdpParams => (typeof v === "object" && v !== null ? (v as CdpParams) : {});
const FIXTURE = join(import.meta.dirname, "../../fixtures/web-capture/estado-vivo.html");

function* walk(node: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [node];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}

function git(args: string[]): string | null {
  try {
    return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return null;
  }
}

/** Bloque `export const NOMBRE = { … };` de un archivo (para comprobar que los límites no cambiaron desde la base). */
function constBlock(source: string, name: string): string {
  const m = new RegExp(`export const ${name} = \\{[\\s\\S]*?\\n\\}[^\\n]*;`).exec(source);
  assert.ok(m, `falta ${name}`);
  return m[0];
}

/** Reconstruye la referencia con su propio extractor y sus límites históricos, en una carpeta temporal. */
async function baseExtractExpression(): Promise<string | null> {
  const extract = git(["show", `${BASE}:src/server/web/extract.ts`]);
  const webTree = git(["show", `${BASE}:src/core/web/webTree.ts`]);
  const fonts = git(["show", `${BASE}:src/server/web/fonts.ts`]);
  const fontInfo = git(["show", `${BASE}:src/core/model/fontInfo.ts`]);
  if (extract === null || webTree === null || fonts === null || fontInfo === null) return null;
  const fontLimits = /export const MAX_FONT_BYTES = [^;]+;/.exec(fontInfo);
  assert.ok(fontLimits);
  const dir = mkdtempSync(join(tmpdir(), "jav-v1-base-"));
  try {
    const file = join(dir, "extract.base.ts");
    writeFileSync(join(dir, "webTree.ts"), constBlock(webTree, "WEB_LIMITS"));
    writeFileSync(join(dir, "fonts.ts"), fontLimits[0] + "\n" + constBlock(fonts, "FONT_CAPTURE_LIMITS"));
    writeFileSync(file, extract.replace('"../../core/web/webTree.ts"', '"./webTree.ts"'));
    const mod = (await import(pathToFileURL(file).href)) as { extractExpression: (selector: string | null) => string };
    return mod.extractExpression(null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Texto sin blancos: lo único que el texto de un bloque con tramos puede cambiar frente a la base son blancos. */
const visible = (t: string) => t.replace(/\s+/g, "");

/**
 * Diferencias permitidas entre el árbol crudo de v1 de la base y el de hoy (spec 066 · criterio de compatibilidad):
 *  1. Texto de un bloque con `runs`: hoy es el del bloque (conserva `\n` de `<br>`/`pre`); la base unía los tramos
 *     con un espacio. Mismos caracteres visibles y mismos tramos.
 *  2. `-webkit-text-security`: hoy se enmascara; el fixture no tiene texto protegido, así que no puede aparecer.
 *  3. `flow-start`/`flow-end` de flex: lo normaliza `parseWebTree`, no el extractor; el crudo es idéntico.
 * Cualquier otra diferencia es una regresión. Anota en `allowed` las diferencias permitidas que encuentra.
 */
function compareRaw(base: unknown, now: unknown, path: string, allowed: string[]): void {
  if (Array.isArray(base) || Array.isArray(now)) {
    assert.ok(Array.isArray(base) && Array.isArray(now), `${path}: lista en un lado solo`);
    assert.equal(now.length, base.length, `${path}: longitud`);
    for (let i = 0; i < base.length; i++) compareRaw(base[i], now[i], `${path}[${i}]`, allowed);
    return;
  }
  if (typeof base !== "object" || base === null || typeof now !== "object" || now === null) {
    assert.equal(now, base, path);
    return;
  }
  const b = base as Record<string, unknown>;
  const n = now as Record<string, unknown>;
  assert.deepEqual(Object.keys(n).sort(), Object.keys(b).sort(), `${path}: claves`);
  const withRuns = b.k === "text" && Array.isArray(b.runs);
  for (const key of Object.keys(b)) {
    if (withRuns && key === "text" && n.text !== b.text) {
      assert.equal(typeof n.text, "string", `${path}.text`);
      assert.equal(visible(n.text as string), visible(b.text as string), `${path}.text: solo blancos pueden cambiar`);
      assert.ok((n.text as string).includes("\n"), `${path}.text: la única razón para cambiar es un salto de línea`);
      allowed.push(`${path}.text`);
      continue;
    }
    compareRaw(b[key], n[key], `${path}.${key}`, allowed);
  }
}

test("v1 real en Chrome: texto completo, saltos de línea, flex y campos de un fixture sin secretos", { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 }, async (t) => {
  const baseExpression = await baseExtractExpression();
  const chrome = await launchChrome({ chromePath: chromePath!, size: { width: 1440, height: 900 } });
  const cdp = createRawCdp(chrome.input, chrome.output);
  let json: string;
  let baseJson: string | null = null;
  try {
    const infos = (await cdp.send("Target.getTargets")).targetInfos as unknown[];
    const targetId = String(rec(infos.find((t) => rec(t).type === "page")).targetId);
    const sessionId = String((await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId);
    const s = (m: string, p: CdpParams = {}) => cdp.send(m, p, sessionId);
    await s("Page.enable");
    const frameId = String(rec(rec((await s("Page.getFrameTree")).frameTree).frame).id);
    await s("Page.setDocumentContent", { frameId, html: readFileSync(FIXTURE, "utf8") });
    const world = await s("Page.createIsolatedWorld", { frameId, worldName: "jav-prueba", grantUniveralAccess: false });
    const run = async (expression: string) => String(rec((await s("Runtime.evaluate", { expression, contextId: Number(world.executionContextId), returnByValue: true })).result).value);
    // Las dos sobre el mismo DOM: la página no cambia entre una y otra (extracción síncrona, sin red).
    if (baseExpression) baseJson = await run(baseExpression);
    json = await run(extractExpression(null));
  } finally {
    cdp.close();
    await chrome.kill();
  }

  const tree = parseWebTree(json);
  assert.equal(tree.v, 1);
  assert.equal(tree.counts.cut.text, false);
  const nodes = [...walk(tree.root)];
  const texts = nodes.flatMap((n) => (n.k === "text" ? [n.text] : []));
  // Texto completo, sin recortes ni máscaras, también el que escribe el script de la página al cargar.
  for (const t of ["Atlas CRM", "Lucía Fernández", "Compras · Ferretería Norte · Ref. CANARIO-066", "18 400 €", "Nota interna · CANARIO-066", "Llamada n.º 24 · 72 min", "Lucía Fernández pasará a «Propuesta» y se marcará como cuenta prioritaria."]) {
    assert.ok(texts.includes(t), `falta «${t}»`);
  }
  assert.ok(!json.includes("•"), "ninguna máscara en una página sin secretos");
  // `<br>` dentro de un bloque en línea: un salto de línea en el texto.
  assert.ok(texts.includes("Atajo\nPulsa G para registrar otra llamada sin salir de la ficha."), "el <br> es un salto");
  // Auto layout de los flex: dirección, alineación y huecos medidos.
  const flex = nodes.flatMap((n) => (n.k === "box" && n.flex ? [n.flex] : []));
  assert.ok(flex.length >= 4, `contenedores flex: ${flex.length}`);
  assert.ok(flex.some((f) => f.dir === "row" && f.align === "center" && f.gap[1] === 14), "barra superior: fila centrada con hueco 14");
  assert.ok(flex.some((f) => f.justify === "space-between"), "portada: space-between");
  assert.ok(flex.some((f) => f.justify === "flex-end" && f.gap[1] === 8), "pie del diálogo: flex-end con hueco 8");
  // Campos: etiquetas de botones y la opción elegida del select.
  const fields = nodes.flatMap((n) => (n.k === "field" ? [`${n.tag}:${n.text}`] : []));
  for (const f of ["button:Registrar llamada", "button:Descartar", "button:Guardar", "select:Propuesta"]) assert.ok(fields.includes(f), `falta el campo ${f}`);

  // Compatibilidad con la base: árbol crudo idéntico salvo las diferencias permitidas (solo en memoria, nunca a disco).
  if (baseJson === null) {
    t.diagnostic(`sin ${BASE} en el historial: no se compara con la base`);
    return;
  }
  const allowed: string[] = [];
  t.diagnostic(`comparado con el v1 de ${BASE}`);
  compareRaw(JSON.parse(baseJson) as unknown, JSON.parse(json) as unknown, "tree", allowed);
  // El <br> del fixture es justamente la diferencia permitida: si desaparece, la comparación no probaría nada.
  assert.ok(allowed.length >= 1, "al menos un bloque con tramos conserva su salto de línea");
  // Lo normaliza `parseWebTree` igual para los dos: el árbol validado solo difiere en esos textos.
  const parsedBase = [...walk(parseWebTree(baseJson).root)];
  assert.equal(parsedBase.length, nodes.length, "mismo número de nodos validados");
});

test("compareRaw: solo admite el texto de bloques con tramos que gana saltos de línea", () => {
  const runs = [{ text: "Atajo", font: {}, box: {} }, { text: "Pulsa G", font: {}, box: {} }];
  const base = { k: "text", text: "Atajo Pulsa G", runs, box: { x: 0 } };
  const allowed: string[] = [];
  compareRaw(base, { ...base, text: "Atajo\nPulsa G" }, "t", allowed);
  assert.deepEqual(allowed, ["t.text"]);
  // Otro texto, otra caja, otra clave o un texto sin tramos que cambia: regresión.
  assert.throws(() => compareRaw(base, { ...base, text: "Atajo\nPulsa H" }, "t", []));
  assert.throws(() => compareRaw(base, { ...base, box: { x: 1 } }, "t", []));
  assert.throws(() => compareRaw(base, { ...base, rot: 12 }, "t", []));
  assert.throws(() => compareRaw({ k: "text", text: "a b" }, { k: "text", text: "a\nb" }, "t", []));
  assert.throws(() => compareRaw({ k: "field", text: "secreto" }, { k: "field", text: "••••••••" }, "t", []));
});

// #4 (recheck): la copia del SVG pierde `<style>` y `class` en la limpieza (C2). Antes de quitarlos, la copia recibe el
// `display`/`visibility` computados (y la pintura): un círculo oculto por una regla por etiqueta, un grupo oculto por
// clase (con un hijo que vuelve a `visible`) y un trazo con `fill-opacity`/`stroke-dasharray` por CSS deben verse igual
// que en el v1 de la base, que conservaba la hoja y las clases y dejaba que el conversor las aplicara.
const SVG_CSS = `<!doctype html><html><head><style>body { margin: 20px; }</style></head><body>
  <svg id="dibujo" width="200" height="60" viewBox="0 0 200 60">
    <style>circle { display: none; } .oculto { visibility: hidden; } .vuelve { visibility: visible; } .semi { fill-opacity: 0.4; stroke-dasharray: 4 2; }</style>
    <rect x="0" y="0" width="40" height="40" fill="rgb(255, 0, 0)"/>
    <circle cx="70" cy="20" r="18" fill="rgb(0, 128, 0)"/>
    <g class="oculto"><rect x="100" y="0" width="20" height="20" fill="rgb(0, 0, 255)"/><rect class="vuelve" x="130" y="0" width="20" height="20" fill="rgb(255, 165, 0)"/></g>
    <path class="semi" d="M160 0h30v30h-30z" fill="rgb(128, 0, 128)" stroke="rgb(0, 0, 0)"/>
  </svg>
</body></html>`;

/** Lo que se ve de un SVG tras el conversor real: hojas con pintura (tipo, posición, relleno, opacidad de relleno). */
function svgLeaves(xml: string): string[] {
  const out: string[] = [];
  const stack: unknown[] = [svgToNode(xml, { name: "SVG", x: 0, y: 0 }).node];
  while (stack.length > 0) {
    const n = stack.pop() as Record<string, unknown>;
    const kids = n.children as unknown[] | undefined;
    if (Array.isArray(kids) && kids.length > 0) {
      for (const k of kids) stack.push(k);
      continue;
    }
    out.push(`${String(n.type)}@${String(n.x)},${String(n.y)} ${JSON.stringify(n.fill ?? null)}`);
  }
  return out.sort();
}

async function svgPage<T>(html: string, run: (s: (m: string, p?: CdpParams) => Promise<CdpParams>, ctx: { cdp: ReturnType<typeof createRawCdp>; sessionId: string; contextId: number }) => Promise<T>): Promise<T> {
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
    return await run(s, { cdp, sessionId, contextId: Number(world.executionContextId) });
  } finally {
    cdp.close();
    await chrome.kill();
  }
}

const EXPECTED_SVG = ["rect@0,0", "rect@130,0", "path@160,0"];

// Para comparar con la base: solo reglas por etiqueta (las que su conversor aplicaba desde el `<style>` conservado; las
// de clase no las aplicaba, y ahí hoy se ve como en el navegador: es una mejora, no una diferencia que deba igualar).
const SVG_TAG = `<!doctype html><html><head><style>body { margin: 20px; }</style></head><body>
  <svg width="200" height="60" viewBox="0 0 200 60">
    <style>circle { display: none; } ellipse { visibility: hidden; }</style>
    <rect x="0" y="0" width="40" height="40" fill="rgb(255, 0, 0)"/>
    <circle cx="70" cy="20" r="18" fill="rgb(0, 128, 0)"/>
    <ellipse cx="120" cy="20" rx="18" ry="10" fill="rgb(0, 0, 255)"/>
  </svg>
</body></html>`;

test("#4 v1: SVG con <style> por etiqueta y clase: lo oculto sigue oculto tras la limpieza, igual que el v1 de la base", { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 }, async (t) => {
  const baseExpression = await baseExtractExpression();
  const evalIn = (s: (m: string, p?: CdpParams) => Promise<CdpParams>, contextId: number) => async (expression: string) =>
    String(rec((await s("Runtime.evaluate", { expression, contextId, returnByValue: true })).result).value);
  const now = await svgPage(SVG_CSS, (s, ctx) => evalIn(s, ctx.contextId)(extractExpression(null)));
  const pair = await svgPage(SVG_TAG, async (s, ctx) => {
    const run = evalIn(s, ctx.contextId);
    return { now: await run(extractExpression(null)), base: baseExpression ? await run(baseExpression) : null };
  });
  // #5: la copia limpia de la página ya tiene la forma que `parseWebTree` solo comprueba (sin reescribir en el hilo).
  assert.equal(isCleanWebSvg((JSON.parse(now) as { svgs: string[] }).svgs[0]!), true, "v1: XML de la página ya limpio");
  const tree = parseWebTree(now);
  assert.equal(tree.svgs.length, 1);
  assert.doesNotMatch(tree.svgs[0]!, /<style|class=/, "la limpieza sigue quitando hoja y clases");
  const leaves = svgLeaves(tree.svgs[0]!);
  assert.deepEqual(leaves.map((l) => l.split(" ")[0]).sort(), [...EXPECTED_SVG].sort(), `círculo y rect del grupo oculto fuera, el hijo «visible» dentro (${JSON.stringify(leaves)})`);
  const tagLeaves = svgLeaves(parseWebTree(pair.now).svgs[0]!);
  assert.deepEqual(tagLeaves, ['rect@0,0 "#FF0000"'], "círculo (display) y elipse (visibility) por etiqueta, ocultos");
  if (pair.base === null) {
    t.diagnostic(`sin ${BASE} en el historial: no se compara con la base`);
    return;
  }
  // La base no limpiaba: su XML crudo (con su <style>) por el mismo conversor también los ocultaba.
  const baseSvgs = (JSON.parse(pair.base) as { svgs: string[] }).svgs;
  assert.equal(baseSvgs.length, 1);
  assert.deepEqual(tagLeaves, svgLeaves(baseSvgs[0]!), "mismas hojas y pintura que el v1 de la base");
});

test("#4 v2: SVG con <style> por etiqueta y clase por el camino real del ayudante: lo oculto sigue oculto", { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 }, async () => {
  const json = await svgPage(SVG_CSS, async (_s, ctx) => {
    const bytes = await captureSnapshotBytes(ctx.cdp, ctx.sessionId);
    const planned = planDecode(JSON.parse(new TextDecoder().decode(bytes)), { viewport: { w: 800, h: 600 } });
    const helper = await runSnapshotHelper(ctx.cdp, { sessionId: ctx.sessionId, contextId: ctx.contextId }, planned.plan);
    // La copia del ayudante ya sale limpia: el worker solo la comprueba (no la reescribe).
    const raw = (JSON.parse(helper.json) as { svg: { xml: string }[] }).svg[0]?.xml ?? "";
    assert.equal(isCleanWebSvg(raw), true, `v2: XML del ayudante ya limpio: ${raw.slice(0, 160)}`);
    return finishDecode(planned, helper.json);
  });
  assert.equal(isCleanWebSvg((JSON.parse(json) as { svgs: string[] }).svgs[0]!), true, "v2: el worker ya lo dejó limpio");
  const tree = parseWebTree(json);
  assert.equal(tree.svgs.length, 1);
  assert.doesNotMatch(tree.svgs[0]!, /<style|class=/);
  const leaves = svgLeaves(tree.svgs[0]!);
  assert.deepEqual(leaves.map((l) => l.split(" ")[0]).sort(), [...EXPECTED_SVG].sort(), JSON.stringify(leaves));
});

test("M3: ruta, icono y sprite elegidos se importan como vectores en su propia caja", { skip: hasChrome ? false : "sin CHROME_PATH", timeout: 60_000 }, async () => {
  const html = `<style>body { margin: 12px; color: rgb(10, 120, 130) }</style>
    <svg width="0" height="0"><defs><linearGradient id="ink"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient>
    <symbol id="cross" viewBox="0 0 12 12"><path d="M0 0h12v12H0Z" fill="orange"/></symbol></defs></svg>
    <button style="color:inherit"><svg id="icon" width="48" height="48" viewBox="0 0 24 24">
    <g transform="translate(2 3)" opacity="0.6"><path id="shape" fill="url(#ink)" stroke="currentColor" d="M2 2h6v8H2Z"/></g>
    <circle cx="16" cy="16" r="3" fill="lime"/></svg></button>
    <svg id="sprite" width="24" height="24" viewBox="0 0 12 12"><use href="#cross" width="12" height="12"/></svg>`;
  await svgPage(html, async (s, ctx) => {
    const target = { sessionId: ctx.sessionId, contextId: ctx.contextId };
    const raw = JSON.parse(new TextDecoder().decode(await captureSnapshotBytes(ctx.cdp, ctx.sessionId)));
    for (const selector of ["#shape", "#icon", "#sprite"]) {
      const id = await selectorBackendNodeId(ctx.cdp, target, selector);
      const plan = planDecode(raw, { viewport: { w: 800, h: 600 }, selectorBackendId: id });
      assert.deepEqual(plan.plan.svg, [id]);
      const helper = await runSnapshotHelper(ctx.cdp, target, plan.plan, undefined, id);
      const tree = parseWebTree(finishDecode(plan, helper.json));
      assert.equal(tree.root.k, "svg");
      assert.equal(tree.svgs.length, 1);
      const xml = tree.svgs[0]!;
      assert.ok(isCleanWebSvg(xml));
      const leaves = svgLeaves(xml);
      const imported = webTreeToNode(tree, { name: "Icono", images: new Map(), element: true, useElementAsFrame: true });
      assert.equal(imported.stats.svgs, 1);
      assert.equal(imported.stats.placeholders, 0);
      assert.equal(imported.node.fill, undefined);
      if (selector === "#sprite") {
        assert.deepEqual(leaves, ['path@0,0 "#FFA500"']);
        continue;
      }
      assert.match(xml, /<linearGradient/);
      assert.match(xml, /stroke="rgb\(10, 120, 130\)"/);
      assert.deepEqual(leaves.length, selector === "#shape" ? 1 : 2);
      if (selector === "#shape") {
        const size = rec((await s("Runtime.evaluate", { expression: "JSON.stringify(document.querySelector('#shape').getBoundingClientRect().toJSON())", returnByValue: true })).result);
        const rect = JSON.parse(String(size.value));
        assert.deepEqual({ ...tree.root.box }, { x: rect.x, y: rect.y, w: rect.width, h: rect.height });
        assert.match(leaves[0]!, /^path@0,0 /);
        assert.equal(imported.node.width, rect.width);
        assert.equal(imported.node.height, rect.height);
        const icon = imported.node.children?.[0];
        assert.equal(icon?.opacity, 0.6);
        const shape = icon?.children?.[0];
        assert.equal(shape?.type, "path");
        assert.match(JSON.stringify(shape?.stroke), /#0A7882/i);
        assert.match(JSON.stringify(shape?.fill), /#FF0000/i);
        assert.doesNotMatch(xml, /<circle|<symbol|cross|shape/);
      }
    }
  });
});

test("M3: una tarjeta conserva su sprite local y una opacidad equivalente al elegir botón, SVG o path", { skip: hasChrome ? false : "sin CHROME_PATH" }, async () => {
  const html = `<svg width="0" height="0"><defs><symbol id="symbol" viewBox="0 0 10 10"><path d="M0 0h10v10H0Z" fill="orange"/></symbol></defs></svg>
    <article><button style="opacity:.5"><svg id="icon" width="24" height="24" style="opacity:.8" viewBox="0 0 24 24">
    <g opacity=".6"><path id="shape" d="M0 0h8v8H0Z" fill="red"/></g>
    <use href="#symbol" x="12" width="10" height="10"/></svg></button></article>`;
  await svgPage(html, async (_s, ctx) => {
    const target = { sessionId: ctx.sessionId, contextId: ctx.contextId };
    const raw = JSON.parse(new TextDecoder().decode(await captureSnapshotBytes(ctx.cdp, ctx.sessionId)));
    for (const selector of ["article", "button", "#icon", "#shape"]) {
      const id = await selectorBackendNodeId(ctx.cdp, target, selector);
      const plan = planDecode(raw, { viewport: { w: 800, h: 600 }, selectorBackendId: id });
      const helper = await runSnapshotHelper(ctx.cdp, target, plan.plan, undefined, id);
      const tree = parseWebTree(finishDecode(plan, helper.json));
      const { node, warnings } = webTreeToNode(tree, { name: "Selección", images: new Map(), element: true, useElementAsFrame: true });
      const alphas: number[] = [];
      function visit(n: typeof node, inherited: number) {
        const opacity = inherited * (typeof n.opacity === "number" ? n.opacity : 1);
        if (n.type === "path") alphas.push(opacity);
        for (const child of n.children ?? []) visit(child, opacity);
      }
      visit(node, 1);
      assert.deepEqual(alphas.map(v => Math.round(v * 100)).sort(), selector === "#shape" ? [24] : [24, 40], selector);
      assert.doesNotMatch(warnings.join(" "), /SVG perdió/);
    }
  });
});

test("M3: la selección avisa por cada SVG con recursos de pintura sin representación vectorial", { skip: hasChrome ? false : "sin CHROME_PATH" }, async () => {
  const effects = ["clip-path:url(#clip)", "mask:url(#mask)", "marker-start:url(#marker)", "marker-mid:url(#marker)", "marker-end:url(#marker)", "filter:url(#filter)", "fill:url(#pattern)"];
  const html = `<svg width="0" height="0"><defs><clipPath id="clip"><rect width="8" height="8"/></clipPath>
    <mask id="mask"><rect width="8" height="8" fill="white"/></mask><marker id="marker" markerWidth="3" markerHeight="3"><circle r="2"/></marker>
    <filter id="filter"><feGaussianBlur stdDeviation="1"/></filter><pattern id="pattern" width="1" height="1"><rect width="1" height="1"/></pattern></defs></svg>
    <article>${effects.map((effect, i) => `<svg id="s${i}" width="12" height="12"><path style="${effect}" stroke="green" d="M1 1h8v8Z"/></svg>`).join("")}</article>`;
  await svgPage(html, async (_s, ctx) => {
    const target = { sessionId: ctx.sessionId, contextId: ctx.contextId };
    const raw = JSON.parse(new TextDecoder().decode(await captureSnapshotBytes(ctx.cdp, ctx.sessionId)));
    for (const selector of ["article", ...effects.map((_, i) => "#s" + i)]) {
      const id = await selectorBackendNodeId(ctx.cdp, target, selector);
      const plan = planDecode(raw, { viewport: { w: 800, h: 600 }, selectorBackendId: id });
      const helper = await runSnapshotHelper(ctx.cdp, target, plan.plan, undefined, id);
      const tree = parseWebTree(finishDecode(plan, helper.json));
      const { warnings } = webTreeToNode(tree, { name: "Prueba", images: new Map(), element: true });
      const count = selector === "article" ? effects.length : 1;
      assert.equal(tree.counts.partialSvgs, count, selector);
      assert.ok(warnings.includes(WEB_WARNINGS.partialSvgs(count)), selector);
    }
  });
});
