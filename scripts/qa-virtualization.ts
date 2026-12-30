/**
 * QA headless del windowing de Capas y el culling del lienzo (Sprint 7 · requisito 8). Servidor, documentos y
 * Chrome aislados (scripts/benchmark/harness.ts); nada toca documentos reales ni pestañas abiertas.
 *
 *   npx vite build --outDir <dir> && npx tsx scripts/qa-virtualization.ts [--dist <dir>] [--out report.json] [--shots <dir>]
 *
 * Comprueba: casos de geometría (sobresale, sombra, giro, grupo, hug, instancia) montados cuando pintan en la vista;
 * raíces lejanas desmontadas; edición de una raíz desmontada por RPC que la trae a la vista; presencia; teclado de
 * Capas (Inicio/Fin/flechas hacia filas sin montar, ARIA), revelar selección, filtro y arrastre desactivado; selección
 * y arrastre en el lienzo; «Ajustar»; y exportaciones con culling y sin él (comparación por píxeles decodificados).
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { benchmarkDocument } from "./benchmark/fixtures.ts";
import { casesDocument } from "./benchmark/qaFixtures.ts";
import { ROOT, sleep, startSession, until, type Session } from "./benchmark/harness.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const distDir = resolve(arg("dist") ?? join(ROOT, "dist"));
/** WOFF2 real del repositorio (Inter latino) para invalidar `doc.fonts` en el caso RC3; sin red. */
const QA_FONT = (await readFile(join(ROOT, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"))).toString("base64");
const out = arg("out");
const shotsDir = arg("shots");

const results: { name: string; ok: boolean; detail?: unknown }[] = [];
function check(name: string, ok: boolean, detail?: unknown) {
  results.push({ name, ok, ...(detail === undefined ? {} : { detail }) });
  process.stderr.write(`${ok ? "✔" : "✖"} ${name}${ok || detail === undefined ? "" : ` — ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

const cameraInit = (docId: string, camera: { x: number; y: number; zoom: number }, virtualize: string) => `
  try {
    localStorage.setItem("jav.virtualize", ${JSON.stringify(virtualize)});
    localStorage.setItem(${JSON.stringify(`jav.camera.${docId}.page-1`)}, ${JSON.stringify(JSON.stringify(camera))});
  } catch {}
`;

const mountedJs = (id: string) => `!!document.querySelector('[data-jav-world] > [data-jav-id="${id}"]')`;

async function shot(s: Session, name: string) {
  if (!shotsDir) return;
  const r = await s.page.send("Page.captureScreenshot", { format: "png" });
  await mkdir(resolve(shotsDir), { recursive: true });
  await writeFile(join(resolve(shotsDir), `${name}.png`), Buffer.from(r.data, "base64"));
}

/** Teclado real (eventos de confianza de CDP). */
async function key(s: Session, k: string, code = k) {
  const vk: Record<string, number> = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Escape: 27 };
  await s.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk[k] ?? 0 });
  await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk[k] ?? 0 });
  await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
}

async function click(s: Session, x: number, y: number, modifiers = 0) {
  for (const type of ["mousePressed", "mouseReleased"]) await s.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, modifiers });
  await s.page.evaluate(`new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
}

const centerOf = (s: Session, selector: string) =>
  s.page.evaluate<{ x: number; y: number } | null>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); if (!e) return null;
    const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);

const frames = (s: Session, n = 2) => s.page.evaluate(`new Promise(r => { let k = ${n}; const f = () => (--k ? requestAnimationFrame(f) : r()); requestAnimationFrame(f); })`);

/** Píxeles decodificados de dos imágenes (base64) en el navegador: tamaño y nº de píxeles distintos. */
const comparePixels = (s: Session, a: string, b: string, mime = "image/png") =>
  s.page.evaluate<{ wa: number; ha: number; wb: number; hb: number; diff: number; maxDelta: number }>(`(async () => {
    const load = async (d) => { const img = new Image(); img.src = 'data:${mime};base64,' + d; await img.decode(); return img; };
    const [ia, ib] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
    const px = (img) => { const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(img, 0, 0); return g.getImageData(0, 0, c.width, c.height).data; };
    const pa = px(ia), pb = px(ib);
    let diff = 0, maxDelta = 0;
    if (pa.length === pb.length) for (let i = 0; i < pa.length; i += 4) {
      const d = Math.max(Math.abs(pa[i]-pb[i]), Math.abs(pa[i+1]-pb[i+1]), Math.abs(pa[i+2]-pb[i+2]), Math.abs(pa[i+3]-pb[i+3]));
      if (d) { diff++; maxDelta = Math.max(maxDelta, d); }
    }
    return { wa: ia.naturalWidth, ha: ia.naturalHeight, wb: ib.naturalWidth, hb: ib.naturalHeight, diff, maxDelta };
  })()`, 120_000);

async function casesSuite(virtualize: "on" | "off") {
  const doc = casesDocument();
  const s = await startSession({ docs: { qa: doc }, distDir });
  try {
    await s.open(cameraInit("qa", { x: 0, y: 0, zoom: 1 }, virtualize));
    // Fuentes y mediciones asentadas (el culling no desmonta lo medido mientras cargan fuentes).
    await s.page.evaluate(`document.fonts.ready`);
    await sleep(1200);
    const scrollBefore = await s.page.evaluate<number>(`(() => { const el = document.querySelector('[data-jav-id="qa-scroll-inner"]'); el.scrollTop = 120; return el.scrollTop; })()`);
    await s.page.evaluate(`(() => { const v = document.querySelector('[data-jav-world]').parentElement; for (let i = 0; i < 40; i++) v.dispatchEvent(new WheelEvent('wheel', { deltaX: 400, bubbles: true, cancelable: true })); })()`);
    await sleep(300);
    const readScroll = () => s.page.evaluate<number | null>(`document.querySelector('[data-jav-id="qa-scroll-inner"]')?.scrollTop ?? null`);
    const scrollAway = await readScroll();
    // RC3: con la raíz fuera de vista se invalida su medida (cambia un componente del que depende y `doc.fonts`):
    // la retención del scroll no puede depender de que la medida siga siendo válida.
    await s.rpc("batch", { ops: [{ op: "update", id: "bench-card", props: { fill: "#475569" } }] });
    await sleep(600);
    const scrollAfterComponent = await readScroll();
    const fontResult = await s.page.evaluate<{ ok: boolean; error?: string }>(`new Promise((resolve) => {
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss' : 'ws') + '://' + location.host + '/ws');
      const done = (r) => { try { ws.close(); } catch {} resolve(r); };
      ws.onopen = () => ws.send(JSON.stringify({ type: 'fonts', ref: 'qa-rc3', add: [{ family: 'QA Fuente', weight: 400, style: 'normal', file: 'qa.woff2', data: ${JSON.stringify(QA_FONT)} }] }));
      ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.type === 'fonts:result' && m.ref === 'qa-rc3') done({ ok: m.ok, error: m.error }); };
      ws.onerror = () => done({ ok: false, error: 'ws' });
      setTimeout(() => done({ ok: false, error: 'timeout' }), 10000);
    })`);
    await until(() => s.page.evaluate<boolean>(`[...document.fonts].some(f => f.family.replace(/["']/g, '') === 'QA Fuente') || null`), 5000).catch(() => null);
    await sleep(600);
    const scrollAfterFonts = await readScroll();
    await s.page.evaluate(`(() => { const v = document.querySelector('[data-jav-world]').parentElement; for (let i = 0; i < 40; i++) v.dispatchEvent(new WheelEvent('wheel', { deltaX: -400, bubbles: true, cancelable: true })); })()`);
    await sleep(300);
    const scrollAfter = await readScroll();
    check(`scroll anidado bajo recorte conserva posición (${virtualize})`, scrollBefore === 120 && scrollAway === 120 && scrollAfter === 120, { scrollBefore, scrollAway, scrollAfter });
    check(`RC3: invalidar componente y fuentes con la raíz fuera de vista conserva el scroll (${virtualize})`,
      fontResult.ok && scrollAfterComponent === 120 && scrollAfterFonts === 120 && scrollAfter === 120, { fontResult, scrollAfterComponent, scrollAfterFonts, scrollAfter });
    const ids = ["qa-overflow", "qa-shadow", "qa-rot", "qa-group", "qa-hug", "qa-inst"];
    const mounted = await s.page.evaluate<Record<string, boolean>>(`({ ${ids.map((id) => `"${id}": ${mountedJs(id)}`).join(", ")} })`);
    const roots = await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`);
    const exports: Record<string, string> = {};
    for (const id of ids) {
      const r = await s.rpc("screenshot", { id, scale: 1 });
      exports[id] = r.data;
    }
    exports.context = (await s.rpc("screenshot", { id: "qa-inst", scale: 1, context: 400 })).data;
    exports.far = (await s.rpc("screenshot", { id: "qa-far", scale: 1, context: 100 })).data;
    exports.page = (await s.rpc("screenshot", { scale: 0.1 })).data;
    exports.jpeg = (await s.rpc("exportImage", { id: "qa-group", format: "jpeg", scale: 1 })).data;
    exports.webp = (await s.rpc("exportImage", { id: "qa-hug", format: "webp", scale: 1 })).data;
    const pdf = await s.rpc("exportImage", { id: "qa-rot", format: "pdf", scale: 1 });
    const afterExportRoots = await s.page.evaluate<number>(`document.querySelector('[data-jav-world]').children.length`);
    const farMountedAfter = await s.page.evaluate<boolean>(mountedJs("qa-far"));
    if (virtualize === "on") {
      await shot(s, "culling-cases");
      for (const id of ids) check(`culling: «${id}» pinta en la vista y está montada`, mounted[id] === true, mounted);
      check("culling: raíces lejanas desmontadas", roots < doc.pages[0]!.children.length / 2, { mountedRoots: roots, total: doc.pages[0]!.children.length });
      check("exportar: tras capturas (página, lejana con contexto) se restaura el culling", afterExportRoots <= roots + 2 && !farMountedAfter, { before: roots, after: afterExportRoots, farMountedAfter });
      check("exportar: PDF de un nodo con culling", typeof pdf.pdf === "string" && pdf.pdf.length > 100);

      // Pan lejos y vuelta: los casos se desmontan y vuelven.
      const vp = await centerOf(s, "[data-jav-world]");
      await s.page.evaluate(`(() => { const v = document.querySelector('[data-jav-world]').parentElement;
        for (let i = 0; i < 40; i++) v.dispatchEvent(new WheelEvent('wheel', { deltaX: 400, deltaY: 0, bubbles: true, cancelable: true })); })()`);
      await sleep(300);
      const awayCount = await s.page.evaluate<number>(`${JSON.stringify(ids)}.filter(id => document.querySelector('[data-jav-world] > [data-jav-id="' + id + '"]')).length`);
      await s.page.evaluate(`(() => { const v = document.querySelector('[data-jav-world]').parentElement;
        for (let i = 0; i < 40; i++) v.dispatchEvent(new WheelEvent('wheel', { deltaX: -400, deltaY: 0, bubbles: true, cancelable: true })); })()`);
      await sleep(300);
      const back = await s.page.evaluate<Record<string, unknown>>(`({ ${ids.map((id) => `"${id}": ${mountedJs(id)}`).join(", ")},
        transform: document.querySelector('[data-jav-world]').style.transform, roots: document.querySelector('[data-jav-world]').children.length })`);
      check("culling: tras un pan lejano los casos se desmontan", awayCount < ids.length, { awayCount, vp });
      check("culling: al volver, los casos vuelven a montarse", ids.every((id) => back[id] === true), back);

      // Selección y arrastre en el lienzo sobre una raíz montada.
      const before = (await s.rpc("getNodes", { ids: ["qa-far"] })) as unknown;
      void before;
      const target = await centerOf(s, '[data-jav-id="qa-inst"]');
      if (target) {
        await click(s, target.x, target.y);
        const selected = await s.page.evaluate<string | null>(`document.querySelector('[role="treeitem"][aria-selected="true"]')?.getAttribute('data-layer-id') ?? null`);
        check("lienzo: clic selecciona la capa y Capas la revela", selected === "qa-inst", selected);
        await s.page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: target.x, y: target.y, button: "left", clickCount: 1 });
        for (let i = 1; i <= 10; i++) await s.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: target.x + i * 6, y: target.y + i * 3, button: "left", buttons: 1 });
        await s.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: target.x + 60, y: target.y + 30, button: "left", clickCount: 1 });
        const moved = await until(async () => {
          const r = await s.rpc("getNodes", { ids: ["qa-inst"] });
          const n = JSON.stringify(r);
          return /"x":\s*36\d/.test(n) || /"x":\s*35\d/.test(n) ? n : null;
        }, 5000).catch(() => null);
        check("lienzo: arrastrar mueve la capa (≈ +60 px)", !!moved, moved?.slice(0, 200));
      } else check("lienzo: «qa-inst» medible para el clic", false);

      // Un lote (sin agente: sin seguimiento de cámara) trae a la vista una raíz desmontada: aparece; devuelta, se va.
      check("culling: «qa-far» empieza desmontada", !(await s.page.evaluate<boolean>(mountedJs("qa-far"))));
      await s.rpc("batch", { ops: [{ op: "update", id: "qa-far", props: { x: 700, y: 400 } }] });
      const appeared = await until(() => s.page.evaluate<boolean>(mountedJs("qa-far")), 5000).catch(() => false);
      check("culling: editar por RPC una raíz desmontada y traerla a la vista la monta", appeared === true);
      await s.rpc("batch", { ops: [{ op: "update", id: "qa-far", props: { x: 12_000, y: 12_000 } }] });
      const farGone = await until(async () => !(await s.page.evaluate<boolean>(mountedJs("qa-far"))) || null, 5000).catch(() => false);
      check("culling: devuelta lejos por RPC, se desmonta", farGone === true);
      // Presencia de un agente sobre la raíz lejana: se monta (cursor y caja se miden; la cámara puede seguirle).
      await s.rpc("getNodes", { ids: ["qa-far"], agent: "QA Agente" });
      const pinned = await until(() => s.page.evaluate<boolean>(mountedJs("qa-far")), 3000).catch(() => false);
      check("culling: presencia de agente sobre una raíz lejana la mantiene montada", pinned === true);
    }
    // «Ajustar» (Mayús+1): materializa, mide y encuadra; con y sin culling debe dar la misma cámara.
    await s.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "!", code: "Digit1", modifiers: 8, windowsVirtualKeyCode: 49 });
    await s.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "!", code: "Digit1", modifiers: 8, windowsVirtualKeyCode: 49 });
    await sleep(1000);
    const fitTransform = await s.page.evaluate<string>(`document.querySelector('[data-jav-world]').style.transform`);
    check(`sin errores de JS (culling ${virtualize})`, s.page.errors.length === 0, s.page.errors);
    return { exports, pdfBytes: String(pdf.pdf ?? "").length, fitTransform };
  } finally {
    await s.close();
  }
}

async function layersSuite() {
  const doc = benchmarkDocument(10000);
  const s = await startSession({ docs: { qa: doc }, distDir });
  try {
    await s.open(cameraInit("qa", { x: 0, y: 0, zoom: 1 }, "on"));
    await sleep(800);
    const rowsTotal = await s.page.evaluate<number>(`Number(document.querySelector('[role="tree"] > [role="none"]').style.height.replace('px','')) `);
    const mountedRows = await s.page.evaluate<number>(`document.querySelectorAll('[role="treeitem"]').length`);
    check("capas: con ~8 600 filas solo se montan decenas", mountedRows < 80, { mountedRows, treeHeightPx: rowsTotal });
    await shot(s, "layers-window-top");
    // Nombre accesible de las filas (issue #51): una capa oculta y bloqueada lo dice; los botones internos no entran.
    const axRoot = doc.pages[0]!.children[0]!;
    await s.rpc("batch", { ops: [{ op: "update", id: axRoot.id, props: { visible: false, locked: true } }] });
    await until(() => s.page.evaluate<boolean>(`document.querySelector('[role="treeitem"][data-layer-id=${JSON.stringify(axRoot.id)}] [aria-pressed="true"]') !== null`), 10_000);
    const rowIds = await s.page.evaluate<string[]>(`[...document.querySelectorAll('[role="treeitem"]')].map((e) => e.getAttribute('data-layer-id'))`);
    await s.page.send("Accessibility.enable");
    const names: { id: string; name: string }[] = [];
    for (const id of rowIds.slice(0, 20)) {
      const { result } = await s.page.send("Runtime.evaluate", { expression: `document.querySelector('[role="treeitem"][data-layer-id=${JSON.stringify(id)}]')` });
      const ax = await s.page.send("Accessibility.getPartialAXTree", { objectId: result.objectId, fetchRelatives: false });
      names.push({ id, name: String(ax.nodes?.[0]?.name?.value ?? "") });
    }
    const axTarget = names.find((n) => n.id === axRoot.id)?.name ?? "";
    check("capas: el nombre de una capa oculta y bloqueada dice «oculta» y «bloqueada»", /oculta/.test(axTarget) && /bloqueada/.test(axTarget), axTarget);
    const noisy = names.filter((n) => /Desplegar|Plegar|Bloquear|Ocultar/.test(n.name));
    check("capas: ningún treeitem lleva en su nombre los botones internos", names.length > 0 && noisy.length === 0, noisy.slice(0, 3));
    await s.rpc("batch", { ops: [{ op: "update", id: axRoot.id, props: { visible: null, locked: null } }] });
    // Foco en la primera fila y End: la última fila (sin montar) se monta, enfoca y su ARIA es correcto.
    const first = await centerOf(s, '[role="treeitem"]');
    if (!first) throw new Error("sin filas");
    await click(s, first.x, first.y);
    await key(s, "End");
    const end = await s.page.evaluate<Record<string, string | null>>(`(() => { const a = document.activeElement; return { id: a?.getAttribute('data-layer-id') ?? null,
      level: a?.getAttribute('aria-level'), pos: a?.getAttribute('aria-posinset'), size: a?.getAttribute('aria-setsize'), role: a?.getAttribute('role') }; })()`);
    // Las raíces se ven desplegadas por defecto: la última fila es el último hijo de la última raíz.
    const lastRoot = doc.pages[0]!.children.at(-1)!;
    const lastKids = lastRoot.children ?? [];
    const lastRow = lastKids.at(-1) ?? lastRoot;
    check("capas: Fin enfoca la última fila aunque no estuviera montada", end.id === lastRow.id && end.role === "treeitem", end);
    check("capas: ARIA de la última fila (nivel 2, posición = nº de hermanos)", end.level === "2" && end.pos === String(lastKids.length) && end.size === String(lastKids.length), end);
    await key(s, "ArrowLeft");
    const parent = await s.page.evaluate<Record<string, string | null>>(`(() => { const a = document.activeElement; return { id: a?.getAttribute('data-layer-id') ?? null,
      level: a?.getAttribute('aria-level'), pos: a?.getAttribute('aria-posinset'), size: a?.getAttribute('aria-setsize') }; })()`);
    const n = String(doc.pages[0]!.children.length);
    check("capas: ← va a la raíz padre (nivel 1, posición = total de raíces)", parent.id === lastRoot.id && parent.level === "1" && parent.pos === n && parent.size === n, parent);
    await key(s, "ArrowLeft");
    const collapsed = await s.page.evaluate<string | null>(`document.activeElement?.getAttribute('aria-expanded')`);
    check("capas: ← sobre la raíz desplegada la pliega", collapsed === "false", collapsed);
    await key(s, "ArrowRight");
    await shot(s, "layers-window-end");
    await key(s, "ArrowUp");
    const up = await s.page.evaluate<string | null>(`document.activeElement?.getAttribute('data-layer-id') ?? null`);
    check("capas: ↑ desde la última fila va a la anterior del modelo", !!up && up !== lastRoot.id, up);
    await key(s, "Home");
    const home = await s.page.evaluate<string | null>(`document.activeElement?.getAttribute('data-layer-id') ?? null`);
    check("capas: Inicio vuelve a la primera fila", home === doc.pages[0]!.children[0]!.id, home);
    // ↓ muchas veces: el foco nunca se pierde al cruzar el borde de la ventana.
    for (let i = 0; i < 60; i++) await key(s, "ArrowDown");
    const down = await s.page.evaluate<{ id: string | null; inView: boolean }>(`(() => { const a = document.activeElement; const t = document.querySelector('[role="tree"]').getBoundingClientRect();
      const r = a.getBoundingClientRect(); return { id: a.getAttribute('data-layer-id'), inView: r.top >= t.top - 1 && r.bottom <= t.bottom + 1 }; })()`);
    check("capas: 60 × ↓ mantiene el foco en una fila visible", !!down.id && down.inView, down);
    // → despliega, ← pliega (sin filtro).
    await key(s, "ArrowRight");
    const expanded = await s.page.evaluate<string | null>(`document.activeElement?.getAttribute('aria-expanded')`);
    // Revelar selección: elegir en el lienzo (por RPC no hay selección); se busca, se elige y se limpia el filtro.
    const typeQuery = (t: string) => s.page.evaluate(`(() => { const i = document.querySelector('input[aria-label="Buscar capas"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(t)}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const target = doc.pages[0]!.children.at(-40)!;
    await typeQuery(target.name ?? "");
    await frames(s);
    const filtered = await s.page.evaluate<{ rows: number; draggable: (string | null)[] }>(`({ rows: document.querySelectorAll('[role="treeitem"]').length,
      draggable: [...document.querySelectorAll('[role="treeitem"]')].map(r => r.getAttribute('draggable')) })`);
    check("capas: con filtro solo coincidencias y contexto, y arrastre desactivado", filtered.rows >= 1 && filtered.draggable.every((d) => d === "false"), filtered);
    const row = await centerOf(s, `[role="treeitem"][data-layer-id="${target.id}"]`);
    if (row) await click(s, row.x, row.y);
    await typeQuery("");
    await frames(s, 4);
    const revealed = await s.page.evaluate<{ mounted: boolean; inView: boolean; selected: string | null; canvas: boolean }>(`(() => {
      const el = document.querySelector('[role="treeitem"][data-layer-id="${target.id}"]'); const t = document.querySelector('[role="tree"]').getBoundingClientRect();
      const r = el?.getBoundingClientRect(); return { mounted: !!el, inView: !!r && r.top >= t.top - 1 && r.bottom <= t.bottom + 1, selected: el?.getAttribute('aria-selected') ?? null,
        canvas: !!document.querySelector('[data-jav-world] > [data-jav-id="${target.id}"]') }; })()`);
    check("capas: al limpiar el filtro la fila seleccionada sigue revelada y montada", revealed.mounted && revealed.inView && revealed.selected === "true", revealed);
    check("lienzo: la raíz seleccionada lejana está montada (fijada por la selección)", revealed.canvas, revealed);
    await shot(s, "layers-reveal-after-filter");
    // Scroll del árbol al medio: las filas montadas cambian, el total no.
    await s.page.evaluate(`(() => { const t = document.querySelector('[role="tree"]'); t.scrollTop = t.scrollHeight / 2; })()`);
    await frames(s, 3);
    const mid = await s.page.evaluate<{ n: number; first: string | null }>(`({ n: document.querySelectorAll('[role="treeitem"]').length,
      first: [...document.querySelectorAll('[role="treeitem"]')].find(r => r.getBoundingClientRect().top >= document.querySelector('[role="tree"]').getBoundingClientRect().top)?.getAttribute('data-layer-id') ?? null })`);
    check("capas: scroll a mitad pinta filas de la mitad", mid.n < 90 && !!mid.first && mid.first !== doc.pages[0]!.children[0]!.id, mid);
    await shot(s, "layers-window-middle");
    check("capas: → sobre una raíz plegada la despliega", expanded === "true" || expanded === null, expanded);
    check("sin errores de JS (capas)", s.page.errors.length === 0, s.page.errors);
  } finally {
    await s.close();
  }
}

try {
  await layersSuite();
  const on = await casesSuite("on");
  const off = await casesSuite("off");
  const keys = Object.keys(on.exports);
  // Mismo documento y cámara, con culling y sin él: los píxeles decodificados deben ser idénticos.
  const s = await startSession({ docs: { qa: casesDocument() }, distDir });
  try {
    await s.open(cameraInit("qa", { x: 0, y: 0, zoom: 1 }, "off"));
    for (const k of keys) {
      const mime = k === "jpeg" ? "image/jpeg" : k === "webp" ? "image/webp" : "image/png";
      const c = await comparePixels(s, on.exports[k]!, off.exports[k]!, mime);
      check(`exportar «${k}»: con culling = sin culling (píxeles)`, c.wa === c.wb && c.ha === c.hb && c.diff === 0, c);
    }
    check("ajustar: misma cámara con y sin culling", on.fitTransform === off.fitTransform, { on: on.fitTransform, off: off.fitTransform });
    check("exportar PDF: mismo tamaño con y sin culling", Math.abs(on.pdfBytes - off.pdfBytes) < 64, { on: on.pdfBytes, off: off.pdfBytes });
  } finally {
    await s.close();
  }
} catch (err) {
  check("QA terminó sin excepción", false, String(err instanceof Error ? err.stack : err));
}
const failed = results.filter((r) => !r.ok);
if (out) await writeFile(resolve(out), JSON.stringify({ distDir, date: new Date().toISOString(), results }, null, 2) + "\n");
console.log(`${results.length - failed.length}/${results.length} comprobaciones OK`);
if (failed.length) process.exitCode = 1;
