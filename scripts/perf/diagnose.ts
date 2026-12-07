/**
 * Diagnóstico enfocado de docs/perf/ULTRAREVIEW.md (fase 3). Solo herramientas de desarrollo: no cambia el producto.
 * Sobre la app EMPAQUETADA con documentos aislados:
 *   1. Cadena de mutaciones del DOM tras confirmar un texto (qué cambia y cuándo, hasta 1 s).
 *   2. Perfiles de CPU (`.cpuprofile`, 100 µs) de seleccionar, mover con flechas, abrir ⌘K, confirmar texto y encajar.
 *
 *   npx tsx scripts/perf/diagnose.ts [--nodes 1000] [--out .factory/perf/diagnose/<id>] [--app <ejecutable>] [--mutations-only]
 *   npx tsx scripts/perf/attribute.ts <out>/<escenario>.cpuprofile <build-con-sourcemaps>
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { ROOT, sleep, startSession, until, type Page } from "../benchmark/harness.ts";
import { sizedDoc } from "./fixtures.ts";

// CDP: JSON externo sin tipar.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const NODES = Number(arg("nodes") ?? 1000);
const OUT = resolve(arg("out") ?? join(ROOT, ".factory/perf/diagnose", `${NODES}-${new Date().toISOString().replace(/[:.]/g, "-")}`));
process.env.JAV_BENCH_DESKTOP = resolve(arg("app") ?? join(ROOT, "release/mac-arm64/Jav Design.app/Contents/MacOS/Jav Design"));
mkdirSync(OUT, { recursive: true });
const log = (m: string) => console.log(`[diagnose] ${m}`);

/** Registro de mutaciones con su objetivo (etiqueta, id de capa o rol/aria más cercano) y el atributo. */
const INIT = String.raw`(() => {
  const D = window.__diag = { on: false, t0: 0, muts: [] };
  const who = (n) => {
    const el = n.nodeType === 1 ? n : n.parentElement;
    if (!el) return "?";
    const layer = el.closest("[data-jav-id]");
    const area = el.closest("[aria-label],[role],[data-jav-world],[data-jav-label]");
    const tag = el.tagName.toLowerCase();
    const button = el.closest("button");
    return (layer ? "capa:" + layer.getAttribute("data-jav-id") + " " : "") + tag +
      (button && button !== el ? " ⊂ botón «" + (button.getAttribute("aria-label") || button.textContent.trim().slice(0, 30)) + "»" : "") +
      (area ? " ⊂ " + (area.getAttribute("aria-label") || area.getAttribute("role") || (area.hasAttribute("data-jav-world") ? "mundo" : "etiqueta")) : "");
  };
  new MutationObserver((records) => {
    if (!D.on) return;
    const at = performance.now() - D.t0;
    for (const r of records.slice(0, 50)) D.muts.push({ at: Math.round(at * 10) / 10, type: r.type, attr: r.attributeName || "", target: who(r.target), added: r.addedNodes.length, removed: r.removedNodes.length,
      value: r.type === "attributes" && /^(aria-description|data-tip|aria-label)$/.test(r.attributeName) ? String(r.target.getAttribute(r.attributeName) ?? "∅").slice(0, 60) : undefined });
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  D.start = () => { D.muts = []; D.t0 = performance.now(); D.on = true; };
  D.stop = () => { D.on = false; return D.muts; };
})();`;

const MOD = { ctrl: 2, meta: 4, shift: 8 } as const;
function input(page: Page) {
  const mouse = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
  const click = async (x: number, y: number, clickCount = 1) => {
    await mouse("mouseMoved", x, y);
    await mouse("mousePressed", x, y, { button: "left", buttons: 1, clickCount });
    await mouse("mouseReleased", x, y, { button: "left", clickCount });
  };
  const key = async (key: string, code: string, vk: number, modifiers = 0, text?: string) => {
    await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text, unmodifiedText: text } : {}) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const char = (c: string) => key(c, c === " " ? "Space" : `Key${c.toUpperCase()}`, c.toUpperCase().charCodeAt(0), 0, c);
  return { mouse, click, key, char, escape: () => key("Escape", "Escape", 27) };
}

const { doc } = sizedDoc(NODES);
const session = await startSession({ docs: { benchmark: doc } });
const { page } = session;
const io = input(page);
const summary: Record<string, Json> = { nodes: NODES };
try {
  await session.open(INIT);
  await until(() => page.evaluate(`!!document.querySelector('[data-jav-world]')?.children.length && document.fonts.status === 'loaded'`), 300_000, 50);
  await sleep(1500);
  const vp = await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}})()`);
  const zoomNow = () => page.evaluate<number>(`new DOMMatrix(document.querySelector('[data-jav-world]').style.transform).a`);
  const rectOf = (id: string) => page.evaluate<{ x: number; y: number; w: number; h: number } | null>(`(()=>{const e=document.querySelector('[data-jav-world] [data-jav-id="${id}"]');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()`);
  const labelPoint = (id: string) => page.evaluate<{ x: number; y: number } | null>(`(()=>{const e=[...document.querySelectorAll('[data-jav-label]')].find(e=>e.getAttribute('data-jav-label')==='${id}');if(!e)return null;const r=e.getBoundingClientRect();return {x:r.x+Math.min(20,r.width/2),y:r.y+r.height/2}})()`);
  const focusCanvas = () => page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]')?.focus()`);

  // Zoom de trabajo 0,6 sobre la primera tarjeta y pan hasta dejarla en la zona libre del lienzo.
  const a = (await rectOf("c0-card")) ?? (await page.evaluate<{ x: number; y: number; w: number; h: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').getBoundingClientRect();return {x:r.x,y:r.y,w:0,h:0}})()`));
  const z0 = performance.now();
  for (let i = 0; i < 300 && (await zoomNow()) < 0.6 && performance.now() - z0 < 15_000; i++) { await io.mouse("mouseWheel", a.x, a.y, { deltaX: 0, deltaY: -40, modifiers: MOD.ctrl }); await sleep(16); }
  for (let i = 0; i < 30 && (await zoomNow()) < 0.6; i++) { await io.key("=", "Equal", 187, MOD.meta); await sleep(400); }
  const free = await page.evaluate<{ left: number }>(`(()=>{const vp=document.querySelector('[data-jav-world]').parentElement.getBoundingClientRect();const y=vp.top+vp.height/2;
    let left=vp.left;while(left<vp.right){const el=document.elementFromPoint(left,y);if(el&&el.closest('[aria-label="Canvas de diseño"]'))break;left+=8}return {left}})()`);
  for (let i = 0; i < 40; i++) {
    const r = (await rectOf("c0-card")) ?? (await page.evaluate<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[data-jav-world]').getBoundingClientRect();return {x:r.x,y:r.y}})()`));
    const dx = r.x - (free.left + 60), dy = r.y - (vp.y + 80);
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) break;
    await io.mouse("mouseWheel", vp.x + vp.w / 2, vp.y + vp.h / 2, { deltaX: Math.max(-3000, Math.min(3000, dx)), deltaY: Math.max(-3000, Math.min(3000, dy)) });
    await sleep(60);
    await page.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
  }
  await sleep(1200);

  await page.send("Profiler.enable");
  await page.send("Profiler.setSamplingInterval", { interval: 100 });
  const profile = async (name: string, fn: () => Promise<void>) => {
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    await sleep(200);
    await page.send("Profiler.start");
    const t = performance.now();
    await fn();
    const wall = performance.now() - t;
    const { profile } = await page.send("Profiler.stop");
    writeFileSync(join(OUT, `${name}.cpuprofile`), JSON.stringify(profile));
    log(`${name}: perfil ${Math.round(wall)} ms de reloj`);
  };

  const group = (muts: Json[]) => {
    const buckets = new Map<string, { first: number; last: number; n: number; values: string[] }>();
    for (const m of muts) {
      const key = `${m.type}${m.attr ? `[${m.attr}]` : ""} ${m.target}`;
      const b = buckets.get(key) ?? { first: m.at, last: m.at, n: 0, values: [] as string[] };
      b.last = m.at; b.n++;
      if (m.value !== undefined && b.values.length < 3) b.values.push(String(m.value));
      buckets.set(key, b);
    }
    return { total: muts.length, lastAt: muts.at(-1)?.at ?? null, groups: [...buckets].map(([k, v]) => ({ k, ...v, values: v.values.length ? v.values : undefined })).sort((x, y) => x.first - y.first).slice(0, 40) };
  };

  // 1) Cadena de mutaciones al confirmar texto (tarjeta c2), tres veces.
  const chains: Json[] = [];
  for (let k = 0; k < 3; k++) {
    const t = (await rectOf("c2-title"))!;
    const px = t.x + Math.min(30, t.w / 2), py = t.y + t.h / 2;
    await io.click(px, py); await sleep(120); await io.click(px, py, 2); await sleep(400);
    const editing = await page.evaluate<boolean>(`document.activeElement?.isContentEditable===true`);
    if (!editing) { log("no entró en edición de texto"); break; }
    await io.key("End", "End", 35);
    for (const c of ` x${k}`) await io.char(c);
    await sleep(300);
    await page.evaluate("__diag.start()");
    await io.escape();
    await sleep(1000);
    chains.push(group(await page.evaluate<Json[]>("__diag.stop()")));
    await io.escape(); await sleep(400); await focusCanvas();
  }
  summary.textCommitChains = chains;
  writeFileSync(join(OUT, "text-commit-mutations.json"), JSON.stringify(chains, null, 2));

  // 1b) Cadena de mutaciones de una flecha (mover la tarjeta c1 1 px), tres veces.
  const arrows: Json[] = [];
  const l1 = await labelPoint("c1-card");
  if (l1) {
    await io.click(l1.x, l1.y); await sleep(400);
    for (let k = 0; k < 3; k++) {
      await page.evaluate("__diag.start()");
      await io.key(k % 2 ? "ArrowLeft" : "ArrowRight", k % 2 ? "ArrowLeft" : "ArrowRight", k % 2 ? 37 : 39);
      await sleep(1000);
      arrows.push(group(await page.evaluate<Json[]>("__diag.stop()")));
    }
    await io.escape(); await sleep(300); await focusCanvas();
  } else log("sin etiqueta de c1-card: no se graba la cadena de las flechas");
  summary.arrowChains = arrows;
  writeFileSync(join(OUT, "arrow-mutations.json"), JSON.stringify(arrows, null, 2));
  // `--mutations-only`: solo las cadenas de mutaciones, sin perfiles.
  if (!argv.includes("--mutations-only")) {
  // 2) Perfiles.
  const cards = ["c0", "c1", "c2", "c3"];
  await profile("hover", async () => {
    for (let i = 0; i < 60; i++) { await io.mouse("mouseMoved", vp.x + 100 + (vp.w - 200) * (i / 60), vp.y + 150 + 200 * ((i % 7) / 7)); await sleep(16); }
  });
  await profile("pan", async () => {
    for (let i = 0; i < 40; i++) { await io.mouse("mouseWheel", vp.x + vp.w / 2, vp.y + vp.h / 2, { deltaX: i < 20 ? 14 : -14, deltaY: 0 }); await sleep(16); }
  });
  await profile("select", async () => {
    for (let r = 0; r < 3; r++) for (const c of cards) { const p = await labelPoint(`${c}-card`); if (p) await io.click(p.x, p.y); await sleep(120); }
  });
  const p2 = await labelPoint("c2-card");
  if (p2) { await io.click(p2.x, p2.y); await sleep(200); await focusCanvas(); }
  await profile("nudge", async () => { for (let i = 0; i < 20; i++) { await io.key("ArrowRight", "ArrowRight", 39); await sleep(120); } });
  // Deshacer y rehacer los movimientos de arriba (docs/perf/HISTORY.md), con la tarjeta aún seleccionada.
  await profile("undo", async () => { for (let i = 0; i < 10; i++) { await focusCanvas(); await io.key("z", "KeyZ", 90, MOD.meta); await sleep(150); } });
  await profile("redo", async () => { for (let i = 0; i < 10; i++) { await focusCanvas(); await io.key("z", "KeyZ", 90, MOD.meta | MOD.shift); await sleep(150); } });
  await io.escape(); await sleep(200); await focusCanvas();
  await profile("palette-open", async () => { for (let i = 0; i < 5; i++) { await io.key("k", "KeyK", 75, MOD.meta); await sleep(300); await io.escape(); await sleep(200); await focusCanvas(); } });
  await profile("text-commit", async () => {
    for (let k = 0; k < 3; k++) {
      const t = (await rectOf("c3-title"))!;
      const px = t.x + Math.min(30, t.w / 2), py = t.y + t.h / 2;
      await io.click(px, py); await sleep(120); await io.click(px, py, 2); await sleep(300);
      await io.key("End", "End", 35); await io.char("y"); await sleep(150);
      await io.escape(); await sleep(700);
      await io.escape(); await sleep(200); await focusCanvas();
    }
  });
  await profile("zoom-to-fit", async () => { await io.key("0", "Digit0", 48, MOD.meta); await sleep(1500); });
  }
  writeFileSync(join(OUT, "summary.json"), JSON.stringify(summary, null, 2));
  log(`listo: ${OUT}`);
} finally {
  await session.close();
}
