/**
 * Paridad de «Ajustar a pantalla» entre dos builds (docs/perf/QUICKWINS.md · Q2): misma cámara (±1 px) con raíces
 * exactas, giradas, hug, texto, instancia, grupo y ocultas; con la página recién abierta, tras desplazarse (raíces
 * desmontadas por el culling) y encuadrando una selección (⇧2). Documentos temporales; nunca lee `documents/`.
 *
 *   npx tsx scripts/perf/fit-parity.ts --app <ejecutable> --out <json> [--nodes 1000] [--plain]
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateDocument } from "../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { sleep, startSession, until } from "../benchmark/harness.ts";
import { sizedDoc } from "./fixtures.ts";

const argv = process.argv.slice(2);
const arg = (name: string) => { const i = argv.indexOf(`--${name}`); return i < 0 ? undefined : argv[i + 1]; };
const APP = arg("app");
const OUT = resolve(arg("out") ?? "fit-parity.json");
const NODES = Number(arg("nodes") ?? 1000);
if (!APP) throw new Error("falta --app");
process.env.JAV_BENCH_DESKTOP = resolve(APP);

/** Tarjetas del arnés y, delante, raíces de cada clase de caja, lejos unas de otras para que el culling actúe. */
function mixedDoc(): JavDocument {
  const doc = structuredClone(sizedDoc(NODES).doc);
  const extra: JavNode[] = [
    { id: "p-exact", type: "frame", x: -3000, y: -2000, width: 400, height: 300, fill: "#ddeeff" },
    { id: "p-rot", type: "rect", x: 9000, y: -1500, width: 300, height: 120, rotation: 33, fill: "#ffaa00" },
    { id: "p-flip", type: "rect", x: 9500, y: 600, width: 200, height: 80, rotation: -20, flipX: true, fill: "#00aaff" },
    { id: "p-hug", type: "frame", x: -2500, y: 9000, width: "hug", height: "hug", layout: "vertical", padding: 24, gap: 8, fill: "#eeeeee",
      children: [{ id: "p-hug-t", type: "text", text: "Raíz hug con un texto largo para medir", fontSize: 28 }, { id: "p-hug-r", type: "rect", width: 260, height: 90, fill: "#333" }] },
    { id: "p-text", type: "text", x: 8000, y: 9500, text: "Texto raíz sin caja de modelo", fontSize: 40 },
    { id: "p-inst", type: "instance", ref: "jav-button", x: -3200, y: 4000, overrides: { "btn-label": { text: "Instancia raíz" } } },
    { id: "p-group", type: "group", x: 4000, y: -2600, children: [
      { id: "p-g-a", type: "ellipse", x: 0, y: 0, width: 120, height: 120, fill: "#a0f" },
      { id: "p-g-b", type: "rect", x: 200, y: 60, width: 80, height: 200, fill: "#0a0" }] } as JavNode,
    { id: "p-hidden", type: "frame", x: 20000, y: 20000, width: 100, height: 100, visible: false },
  ];
  // `--plain`: solo las tarjetas del arnés (el encuadre no toca el tope de zoom mínimo).
  if (!argv.includes("--plain")) doc.pages[0]!.children = [...extra, ...doc.pages[0]!.children];
  return validateDocument(JSON.parse(JSON.stringify(doc)));
}

const session = await startSession({ docs: { parity: mixedDoc() } });
const { page } = session;
const result: Record<string, { zoom: number; x: number; y: number }> = {};
try {
  // Navegar mientras Inicio aún carga (sus vistas previas) a veces deja `Page.navigate` sin respuesta, también en la app
  // anterior a Q1: se espera a que Inicio termine.
  await until(() => page.evaluate<boolean>(`document.readyState === 'complete'`), 30_000, 100);
  await sleep(1000);
  await session.open();
  await until(() => page.evaluate(`!!document.querySelector('[data-jav-world]')?.children.length && document.fonts.status === 'loaded'`), 120_000, 50);
  await sleep(1500);
  const camera = () => page.evaluate<{ zoom: number; x: number; y: number }>(`(()=>{const m=new DOMMatrix(document.querySelector('[data-jav-world]').style.transform);return {zoom:m.a,x:m.e,y:m.f}})()`);
  const key = async (key: string, code: string, vk: number, modifiers = 0) => {
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, modifiers });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, modifiers });
  };
  const focus = () => page.evaluate(`document.querySelector('[aria-label="Canvas de diseño"]')?.focus()`);
  const settle = async () => {
    // Hasta que la cámara deje de cambiar (el encuadre espera dos frames y, si monta, a que React confirme).
    let last = "";
    for (let i = 0; i < 100; i++) {
      await sleep(100);
      const now = JSON.stringify(await camera());
      if (now === last) return;
      last = now;
    }
  };
  const fit = async (name: string) => { await focus(); await key("0", "Digit0", 48, 4); await settle(); result[name] = await camera(); };

  await fit("abrir+⌘0");
  // Acercarse a una esquina: casi todo queda desmontado; las medidas de lo ya medido siguen en caché.
  await focus();
  for (let i = 0; i < 6; i++) { await key("=", "Equal", 187, 4); await sleep(150); }
  await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 600, y: 400, deltaX: 2500, deltaY: 1800 });
  await sleep(800);
  await fit("desplazado+⌘0");
  await fit("⌘0 repetido");
  // Encuadrar selecciones con ⇧2 (clic en el árbol de capas, ⇧ para añadir): girada, hug y varias raíces. Las capas
  // interiores siguen midiéndose en el DOM con el mismo código que antes.
  for (const [name, ids] of [["⇧2 girada", ["p-rot"]], ["⇧2 hug", ["p-hug"]], ["⇧2 varias", ["p-exact", "p-flip", "p-text", "p-inst", "p-group"]]] as const) {
    const ok = await page.evaluate<boolean>(`(async()=>{
      const ids=${JSON.stringify(ids)};
      for (let k=0;k<ids.length;k++){
        const row=[...document.querySelectorAll('[role="treeitem"]')].find(r=>r.getAttribute('data-layer-id')===ids[k]);
        if(!row) return false;
        row.dispatchEvent(new MouseEvent('click',{bubbles:true,shiftKey:k>0}));
        await new Promise(r=>setTimeout(r,50));
      }
      return true})()`);
    if (!ok) { result[name] = { zoom: NaN, x: NaN, y: NaN }; continue; }
    await focus();
    await key("@", "Digit2", 50, 8);
    await settle();
    result[name] = await camera();
  }
  writeFileSync(OUT, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
} finally {
  await session.close();
}
