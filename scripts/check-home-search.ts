/** Buscar en Inicio. Los cambios y el historial de esta prueba viven en un perfil desechable. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, until, sleep } from "./benchmark/harness.ts";

const out = resolve(".factory/buscar/search");
await mkdir(out, { recursive: true });
const docs = Object.fromEntries(["Ventas", "Métricas", "Archivo", "Jav Starter", "Kanban", "Facturas"].map((name, i) => {
  const doc = blankDocument(name);
  const date = new Date();
  date.setDate(date.getDate() - [1,22,46,47,48,49][i]!);
  doc.meta.updatedAt = date.toISOString();
  doc.pages[0]!.children = [{ type: "frame", name: i === 1 ? "Metrics Dashboard" : name, id: "screen", width: 1440, height: 900, fill: i ? "#fafafa" : "#191a21",
    children: [{ type: "text", id: "title", text: name, fontSize: 56, x: 54, y: 54, color: i ? "#191a21" : "#eeeeef" }] }];
  if (i === 0) doc.pages.push({ id: "sales", name: "Dashboard de ventas", children: [{ id: "sales-root", type: "frame", width: 300, height: 200 }] });
  if (i === 3) doc.pages[0]!.children.push({ id: "card", type: "frame", name: "Dashboard Card", reusable: true, width: 130, height: 90 });
  return ["test-" + i, doc];
}));
const session = await startSession({ docs, width: 1440, height: 900 });
const p = session.page;
const wait = (expr: string) => until(() => p.evaluate<boolean>(expr), 15_000, 50);
const key = async (key: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers,
    ...(type === "keyDown" && key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
  await sleep(140);
};
const shot = async (name: string) => {
  await sleep(230);
  await writeFile(resolve(out, name + ".png"), Buffer.from((await p.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
};
const both = async (state: string) => {
  for (const theme of ["light", "dark"]) {
    await p.evaluate(`document.body.dataset.javTheme='${theme}'`);
    await shot(state + "-" + theme);
  }
};
const header = '[data-jav-home] input[aria-label="Buscar documentos"]';
const click = async (selector: string) => {
  const point = await p.evaluate<{ x: number; y: number }>(`(()=>{const e=document.querySelector('${selector}');if(!e||e.closest('[inert]')) throw Error('Control inactivo: ${selector}');
    const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))throw Error('Control cubierto: ${selector}');return{x,y}})()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  await sleep(210);
};
const test = async (condition: string, message: string) => {
  assert.equal(await p.evaluate<boolean>(condition), true, message);
  console.log(message);
};
try {
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    localStorage.setItem('jav.home.search.v1', JSON.stringify(['dashboard','kanban','facturas']));
    window.searches=0; const original=window.fetch;
    window.fetch=(url,o)=>{if(url==='/api/rpc'&&o?.body&&JSON.parse(o.body).method==='getHomeSearchIndex') searches++;return original(url,o)};` });
  await p.send("Page.navigate", { url: "http://127.0.0.1:" + session.port + "/" });
  await wait("!!document.querySelector('[data-home-document]')");
  await test("searches===0", "El arranque no solicita el índice de búsqueda");
  await key("k", "KeyK", 75, 4);
  await wait("!!document.querySelector('[data-search-palette] input:focus')");
  await both("palette");
  await test("searches===1", "Una sola consulta al abrir la paleta");
  await key("Tab", "Tab", 9);
  await test("document.querySelector('[data-search-palette] button[aria-pressed=true]').textContent.includes('Proyectos')", "Tab cambia de ámbito");
  await key("Tab", "Tab", 9, 8);
  await p.send("Input.insertText", { text: "d" });
  await wait(`document.activeElement===document.querySelector('${header}')`);
  await p.send("Input.insertText", { text: "ash" });
  await wait(`document.querySelector('${header}').value==='dash'&&document.querySelectorAll('[data-result=hit]').length===3`);
  await both("results");
  await test("searches===1", "Escribir y cambiar de ámbito no repiten la consulta");
  await key("ArrowDown","ArrowDown",40);
  await test("document.querySelector('[data-result=hit][data-selected=true]').textContent.includes('Metrics Dashboard')", "Las flechas recorren los proyectos coincidentes");
  await key("Escape", "Escape", 27);
  await wait(`document.querySelector('${header}').value===''`);
  await p.send("Input.insertText", { text: "fsda" });
  await wait("!!document.querySelector('[data-search-empty]')");
  await both("empty");
  await click("[data-search-empty] button[title=fsda]");
  await wait(`document.querySelector('[data-jav-home] form input[aria-label="Nombre del documento"]')?.value==='fsda'`);
  await key("Escape", "Escape", 27);
  await wait("!document.querySelector('[data-jav-home] form')");
  assert.equal((await session.rpc("listDocuments")).documents.length, 6);
  console.log("Crear desde una consulta propone el nombre y permite cancelar sin escribir");
  await click('[data-jav-home] [aria-label="Limpiar búsqueda"]');
  await click(header);
  await wait("!!document.querySelector('[data-search-palette] input:focus')");
  await key("Escape", "Escape", 27);
  await p.send("Input.insertText", { text: "dashboard" });
  await wait("document.querySelectorAll('[data-result=hit]').length===3");
  await key("Enter","Enter",13);
  await wait("!document.querySelector('[data-jav-home]')&&!!document.querySelector('[data-layer-id=sales-root]')");
  console.log("Entrar abre la página encontrada");
  assert.deepEqual(p.errors, []);
} catch (error) {
  console.error(error, p.errors);
  await shot("failure");
  throw error;
} finally { await session.close(); }
