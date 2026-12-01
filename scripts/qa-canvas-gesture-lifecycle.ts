/** Regresiones de cancelación/contexto con ratón real y documentos temporales. --dist ruta --out carpeta. */
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";
import { assertSafePorts } from "./safePorts.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const out = resolve(arg("out") ?? ".factory/gesture-lifecycle");
await mkdir(out, { recursive: true });
const doc = blankDocument("Gestos aislados");
doc.pages = [
  { id: "first", name: "Primera", children: [{ id: "list", type: "frame", name: "Lista", x: 0, y: 0, width: 300, height: 220, layout: "vertical", gap: 10, fill: "#f5f3ee", children: [
    { id: "a", type: "rect", width: 220, height: 60, fill: "#8baacc" },
    { id: "b", type: "rect", width: 220, height: 60, fill: "#d1aa66" },
    { id: "c", type: "rect", width: 220, height: 60, fill: "#76aa88" },
  ] }] },
  { id: "second", name: "Segunda", children: [] },
];
const other = structuredClone(doc); other.name = "Destino distinto";
const session = await startSession({ docs: { benchmark: doc, other }, distDir: arg("dist") });
const checks: { name: string; passed: boolean; observed: unknown }[] = [];
let completed = false;
const check = (name: string, passed: boolean, observed: unknown) => { checks.push({ name, passed, observed }); if (!passed) console.error(`FALLA: ${name}: ${JSON.stringify(observed)}`); };
interface Point { x: number; y: number }
const mouse = (type: string, p: Point, down = false) => session.page.send("Input.dispatchMouseEvent", { type, ...p, button: type === "mouseMoved" && !down ? "none" : "left", buttons: down ? 1 : 0, clickCount: 1 });
const key = async (key: string, code: string, windowsVirtualKeyCode: number) => {
  await session.page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode });
  await session.page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode });
};
const point = (id: string) => session.page.evaluate<Point>(`(() => {const r=document.querySelector('[data-jav-world] [data-jav-id="${id}"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
const pageState = (docId = "benchmark", page = "first") => session.rpc("getState", { docId, page, detail: "concise" });
const order = async (docId = "benchmark") => ((await session.rpc("getNodes", { docId, ids: ["list"], depth: 1 })).nodes[0].children as { id: string }[]).map(node => node.id).join();
const beginReorder = async () => {
  await key("v", "KeyV", 86);
  const row = await session.page.evaluate<Point>("(() => {const r=document.querySelector('[data-layer-id=\"a\"]').getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()");
  await mouse("mouseMoved", row); await mouse("mousePressed", row, true); await mouse("mouseReleased", row); await sleep(100);
  const p = await point("a");
  const target = await point("c"); target.y += 25;
  await mouse("mousePressed", p, true); await mouse("mouseMoved", target, true); await sleep(100);
  const opacity = await session.page.evaluate<string>("getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id=\"a\"]')).opacity");
  check("la prueba inicia una reordenación real", opacity === "0.4", opacity);
  return target;
};
const beginCreate = async () => {
  await key("r", "KeyR", 82);
  await until(() => session.page.evaluate("document.querySelector('[data-jav-tool]')?.getAttribute('data-jav-tool') === 'rect'"));
  const from = await session.page.evaluate<Point>("(() => {const r=document.querySelector('[aria-label=\"Canvas de diseño\"]').getBoundingClientRect();return{x:r.right-160,y:r.top+100}})()");
  const target = { x: from.x + 60, y: from.y + 50 };
  await mouse("mouseMoved", from); await mouse("mousePressed", from, true); await mouse("mouseMoved", target, true); await sleep(80);
  return target;
};
const reset = async () => {
  await session.rpc("openDocument", { id: "benchmark" });
  await sleep(150);
  await key("PageUp", "PageUp", 33); await sleep(150);
  for (const docId of ["benchmark", "other"]) {
    for (const page of ["first", "second"]) {
      const state = await pageState(docId, page);
      const ids = (state.topLevel as { id: string }[]).map(node => node.id).filter(id => id !== "list");
      if (ids.length) await session.rpc("batch", { docId, ops: ids.map(id => ({ op: "delete", id })) });
    }
    await session.rpc("batch", { docId, ops: [{ op: "move", id: "a", parent: "list", index: 0 }, { op: "move", id: "b", parent: "list", index: 1 }] });
  }
  await until(() => session.page.evaluate("!!document.querySelector('[data-jav-world] [data-jav-id=\"a\"]')"));
};
try {
  assertSafePorts({ server: session.port, ...(session.debugPort ? { browser: session.debugPort } : {}) });
  await until(() => session.page.evaluate("document.readyState === 'complete'"), 30_000);
  await session.open("localStorage.setItem('jav.canvas.snap','0')");
  await reset();
  const reordered = await beginReorder();
  await key("Escape", "Escape", 27); await mouse("mouseReleased", reordered); await sleep(150);
  check("Escape cancela la reordenación sin guardar", await order() === "a,b,c", await order());
  await reset();
  const created = await beginCreate();
  await key("Escape", "Escape", 27); await mouse("mouseReleased", created); await sleep(150);
  check("Escape cancela la creación sin insertar", (await pageState()).topLevel.length === 1, (await pageState()).topLevel);
  await reset();
  const switched = await beginCreate();
  await key("PageDown", "PageDown", 34);
  await until(async () => (await pageState()).activePage.id === "second");
  await mouse("mouseReleased", switched); await sleep(150);
  check("cambiar de página cancela la creación en curso", (await pageState("benchmark", "second")).topLevel.length === 0, (await pageState("benchmark", "second")).topLevel);
  await reset();
  const crossDoc = await beginReorder();
  await session.rpc("openDocument", { id: "other" }); await sleep(150);
  await mouse("mouseReleased", crossDoc); await sleep(150);
  check("cambiar de documento no reordena IDs coincidentes en el destino", await order("other") === "a,b,c", await order("other"));
  await reset();
  const accepted = await beginReorder();
  await mouse("mouseReleased", accepted); await sleep(150);
  check("una reordenación normal sigue guardándose", await order() === "b,c,a", await order());
  await reset();
  const acceptedCreate = await beginCreate();
  await mouse("mouseReleased", acceptedCreate); await sleep(150);
  check("una creación normal sigue guardándose", (await pageState()).topLevel.length === 2, (await pageState()).topLevel);
  await reset();
  await session.rpc("batch", { ops: [{ op: "insert", node: { id: "destination", type: "frame", x: 450, y: 0, width: 200, height: 200, layout: "vertical", fill: "#eeeeee", children: [] } }] });
  await sleep(100);
  const reparented = await beginReorder();
  await session.rpc("batch", { ops: [{ op: "move", id: "a", parent: "destination" }] });
  await sleep(100); await mouse("mouseReleased", reparented); await sleep(150);
  const destination = (await session.rpc("getNodes", { ids: ["destination"], depth: 1 })).nodes[0];
  check("una reordenación obsoleta no revierte el cambio de contenedor ajeno", destination.children.some((node: { id: string }) => node.id === "a"), destination.children);
  check("sin errores JavaScript", session.page.errors.length === 0, session.page.errors);
  completed = true;
  const shot = await session.page.send("Page.captureScreenshot", { format: "png" });
  await writeFile(join(out, "final.png"), Buffer.from(shot.data, "base64"));
} finally {
  await writeFile(join(out, "report.json"), JSON.stringify({ runtime: session.runtime, checks, completed, ok: completed && checks.every(check => check.passed), errors: session.page.errors }, null, 2));
  await session.close();
}
console.log(`${checks.filter(check => check.passed).length}/${checks.length} · ${out}`);
if (checks.some(check => !check.passed)) process.exitCode = 1;
