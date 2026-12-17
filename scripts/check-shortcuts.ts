/** Compara la geometría con Pen c0S3Ar en el editor compilado. Documentos, servidor y perfil desechables. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { sleep, startSession, until } from "./benchmark/harness.ts";

const out = resolve(".factory/atajos/qa");
await mkdir(out, { recursive: true });
const docs = Object.fromEntries(["Proyecto Jav", "Jav Starter", "Jav × shadcn", "Ventas", "Portal", "Estudio"].map((name, i) => {
  const doc = blankDocument(name);
  const day = new Date();
  day.setDate(day.getDate() - [1, 22, 46, 47, 48, 49][i]!);
  doc.meta!.updatedAt = day.toISOString();
  doc.pages[0]!.children = [{ type: "frame", name, id: "screen", width: 1440, height: 900, fill: i ? "#f0f0f2" : "#18191d" }];
  return ["test-" + i, doc];
}));
const session = await startSession({ docs, distDir: process.env.JAV_DIST_DIR });
const p = session.page;
const wait = (expr: string) => until(() => p.evaluate<boolean>(expr), 10_000, 40);
const check = async (expr: string, message: string) => assert.equal(await p.evaluate<boolean>(expr), true, message);
const shot = async (name: string) => {
  await writeFile(resolve(out, name + ".png"), Buffer.from((await p.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
};
const resize = (width: number, height: number) => p.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
const key = async (key: string, code: string, windowsVirtualKeyCode: number, modifiers = 0) => {
  for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode, modifiers });
};
const escape = () => key("Escape", "Escape", 27);
const fill = async (text: string) => {
  await p.evaluate("box().focus(); box().select()");
  await p.send("Input.insertText", { text });
};
async function click(expr: string) {
  const point = await p.evaluate<{ x: number; y: number }>(`(() => {
    const el = ${expr}; el.scrollIntoView({block:"nearest"});
    const rect = el.getBoundingClientRect(), x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    if (!el.contains(document.elementFromPoint(x,y))) throw Error("Control cubierto");
    return {x,y};
  })()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 15, y: 18 });
}
async function compare(ids: string[], height: number) {
  for (const [i, theme] of ["light", "dark"].entries()) {
    await p.evaluate(`document.body.dataset.javTheme = "${theme}"; document.fonts.ready.then(() => true)`);
    await sleep(120);
    await shot(ids[i]!);
    const bounds = await p.evaluate<number[][]>(`[modal(), box().parentElement, modal().querySelector('[data-key="Q"]'),
      modal().querySelector('[data-key="Space"]'), modal().querySelector("section")].map(el => {
        const {x,y,width,height} = el.getBoundingClientRect(); return [x,y,width,height].map(Math.round);
      })`);
    console.log(ids[i], JSON.stringify(bounds));
    const y = 478 - height / 2;
    assert.deepEqual(bounds.slice(0, 4), [[300, y, 1080, height], [1014, y + 22, 300, 40], [336, 397, 56, 56], [538, 583, 264, 56]]);
  }
}

try {
  await resize(1440, 900);
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `
    window.calls=[]; window.writes=[];
    const fetchOriginal=window.fetch, sendOriginal=WebSocket.prototype.send;
    window.fetch=(url,opts)=>{ if (url==="/api/rpc" && opts?.body) calls.push(JSON.parse(opts.body).method); return fetchOriginal(url,opts); };
    WebSocket.prototype.send=function(data){
      if(typeof data==="string"){const {type}=JSON.parse(data); if(type==="ops"||type==="selection"||type.startsWith("doc:"))writes.push(type);}
      return sendOriginal.call(this,data);
    };
    window.home=()=>document.querySelector("[data-jav-home]");
    window.modal=()=>document.querySelector("[data-shortcuts]");
    window.box=()=>modal()?.querySelector("input");
    window.button=name=>[...modal().querySelectorAll("button")].find(b=>b.textContent.startsWith(name));
    window.lit=()=>[...modal().querySelectorAll('[data-lit=true]')].map(b=>b.dataset.key);
  ` });
  await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/` });
  await wait("!!home()?.querySelector('[data-home-document]') && calls.includes('getHomeSummary')");
  await sleep(1200);
  await p.evaluate(`window.before=home();window.trigger=[...home().querySelectorAll("aside button")].find(b=>b.textContent==="Atajos de teclado");
    window.calls=[]; window.writes=[]; true`);
  await click("trigger");
  await wait("!!box() && document.activeElement === box() && getComputedStyle(modal()).transform==='none'");
  await check("lit().length===14 && modal().querySelectorAll('section button').length===9", "Herramientas y sus teclas");
  await compare(["LLEn4", "zttZe"], 536);
  await fill("dupl");
  await wait("modal().textContent.includes('1 atajo')");
  await check("lit().join(',')==='D,Meta,Meta' && button('Duplicar').textContent.includes('⌘D')", "Duplicar en Mac");
  await compare(["XICSA", "VrYqa"], 470);
  await click("button('Windows')");
  await wait("button('Duplicar').textContent.includes('Ctrl+D')");
  await check("modal().querySelectorAll('[data-lit=true][data-key=Meta]').length===2 && button('Ctrl').dataset.lit==='true'", "Ctrl iluminado en Windows");
  await click("button('Mac')");
  await fill("zoom 200");
  await wait("!lit().length && !!button('Borrar búsqueda')");
  await compare(["boElD", "gAvUJ"], 470);
  await click("modal().querySelector('[data-suggestion]')");
  await check("lit().join(',')==='Z'", "Sugerencia de zoom");
  await click("button('Edición')");
  await click("modal().querySelector('[data-key=D]')");
  await check("lit().join(',')==='D,Meta,Meta'", "Pulsar D solo previsualiza");
  await escape();
  await wait("box()?.value==='' && document.activeElement===box()");
  await fill("mascara");
  await click("button('Buscar en todos los atajos')");
  await wait("!!button('Usar como máscara') && document.activeElement===box()");
  await check("lit().includes('Control') && lit().includes('Meta') && lit().includes('M')", "Máscara en Mac muestra Control y Comando");
  await p.evaluate("window.dispatchEvent(new Event('jav:new-document'))");
  await check("!home().querySelector('form')", "Nuevo documento nativo no abre un segundo diálogo");
  await escape();
  await escape();
  await wait("!modal() && document.activeElement===trigger");
  await check("home()===before", "Inicio conserva el árbol y el foco");
  await click("trigger");
  await wait("!!box() && getComputedStyle(modal()).transform==='none'");
  await check("modal().textContent.includes('29 atajos') && lit().length===14", "Reapertura limpia");
  await key("Tab", "Tab", 9);
  await check("document.activeElement.getAttribute('aria-label')==='Cerrar'", "Tab entra en los controles del diálogo");
  await key("Tab", "Tab", 9);
  await key("ArrowRight", "ArrowRight", 39);
  await check("button('Selección').getAttribute('aria-pressed')==='true'", "Las flechas recorren las categorías");
  await key("ArrowLeft", "ArrowLeft", 37);
  await p.evaluate("modal().querySelector('[aria-label=\"Ver todos los atajos\"]').focus()");
  await key("Tab", "Tab", 9, 8);
  await check("modal().contains(document.activeElement)", "Mayús+Tab mantiene el foco en el diálogo");
  // Medimos el cambio visible del DOM, sin atribuirle el tiempo de pintado de la GPU.
  await p.evaluate(`
    window.samples=[]; window.homeChanges=0;
    new MutationObserver(records=>homeChanges+=records.length).observe(home(),{childList:true,subtree:true,characterData:true});
    box().addEventListener("input",()=>{
      const start=performance.now();
      const observer=new MutationObserver(()=>{samples.push(performance.now()-start);observer.disconnect()});
      observer.observe(modal(),{childList:true,subtree:true,characterData:true});
    },true);
    true`);
  for (let i = 0; i < 10; i++) {
    for (const query of ["dupl", "zoom 200", "selección", "R"]) await fill(query);
  }
  const samples = await p.evaluate<number[]>("samples");
  assert.equal(samples.length, 40);
  samples.sort((a,b) => a-b);
  console.log("Entrada hasta actualizar el DOM, en ms", { n: samples.length, p50: samples[19], p95: samples[37], max: samples.at(-1) });
  await check("homeChanges===0", "Filtrar no modifica el contenido de Inicio");
  await escape();
  await wait("box()?.value===''");
  for (const [width, height] of [[1120,700],[860,620],[390,740],[320,600]]) {
    await resize(width!,height!);
    await sleep(140);
    await shot("viewport-" + width);
    await check("modal().scrollWidth<=modal().clientWidth && modal().getBoundingClientRect().right<=innerWidth", "Sin desbordamiento a " + width);
  }
  await resize(1440,900);
  console.log("RPC y escrituras durante Atajos", await p.evaluate("[calls, writes]"));
  assert.deepEqual(await p.evaluate("[calls,writes]"), [[],[]]);
  await escape();
  await wait("!modal() && document.activeElement===trigger");
  await escape();
  await wait("!home()");
  await p.evaluate(`
    window.openerButton=document.querySelector("[data-jav-home-trigger]");
    openerButton.focus();
    window.currentTool=()=>document.querySelector('[role=group][aria-label="Herramientas"] [aria-pressed=true]');
    window.originalTool=currentTool();
    true`);
  await key("?", "Slash", 191, 8);
  await wait("!!box() && document.activeElement===box()");
  await key("r", "KeyR", 82);
  await check("!!originalTool && currentTool()===originalTool", "La tecla R no cambia la herramienta detrás del diálogo");
  await fill("R");
  await escape();
  await wait("box()?.value===''");
  await key("?", "Slash", 191, 8);
  await wait("!modal() && document.activeElement===openerButton");
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "?", code: "Slash", windowsVirtualKeyCode: 191, modifiers: 8, autoRepeat: true });
  await sleep(100);
  await check("!modal()", "Mantener pulsado el signo de interrogación no reabre la ayuda");
  assert.deepEqual(p.errors, []);
  console.log("Atajos verificados. Capturas en", out);
} catch (error) {
  await shot("failure");
  console.error(p.errors, p.console.slice(-4));
  throw error;
} finally { await session.close(); }
