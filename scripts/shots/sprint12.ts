import type { S8Ctx, S8State } from "./sprint8Present.ts";
import type { Page } from "./page.ts";
import { clickHeaderAction } from "./headerActions.ts";

async function input(p: Page, selector: string, value: string) {
  await p.eval(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('Missing input');const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
async function until(p: Page, check: () => Promise<boolean>, timeout = 8000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await check()) return; await p.wait(200); }
  throw new Error("La condición de Sprint 12 no se cumplió a tiempo.");
}
/** Enter real (con `text`): activa el botón enfocado como lo haría el teclado. */
async function enter(p: Page) {
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await p.wait(150);
}
export function statesSprint12(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  async function seed(p: Page) {
    const { id } = await rpc<{ id: string }>("createDocument", { name: "Sprint 12 QA aislada", template: "blank" });
    await rpc("batch", { docId: id, ops: [{ op: "insert", node: { id: "s12-frame", name: "Oferta de café", type: "frame", width: 640, height: 400, fill: "#ffffff", children: [
      { id: "s12-title", type: "text", name: "Título", text: "Café de la casa", x: 32, y: 32, width: 480, height: 50, fontSize: 32, fill: "#bcbcbc" },
      { id: "s12-description", type: "text", name: "Descripción", text: "Disfruta de una taza recién preparada", x: 32, y: 110, width: 300, height: 40, fontSize: 10, fill: "#444444" },
      { id: "s12-box", type: "rect", name: "Acento", x: 32, y: 190, width: 140, height: 80, fill: "#c26633", radius: 12 },
    ] } }] });
    await p.reload(); await p.wait(400); await p.tab("Diseño"); await p.click('[data-layer-id="s12-frame"]');
    return id;
  }
  async function open(p: Page, tab?: string) {
    // Tras recargar, el disparador de «Más acciones» aparece cuando el editor ya montó la cabecera.
    await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-jav-more-trigger]')?.getClientRects().length`), 15000);
    // La entrada vive en «Más acciones › Diseñar» desde que la cabecera se limitó a seis accesos.
    await clickHeaderAction(p, "Diseñar", "Herramientas IA");
    await until(p, () => p.eval<boolean>('!!document.querySelector("[aria-labelledby=creative-title]")'));
    if (tab) await p.clickText(tab);
  }
  return {
    "s12-deadlines": { about: "RPC y upload bloqueados se cancelan, liberan UI y conservan fuente sin reenvíos", timeout: 120000, run: async p => {
      const name = "s12-deadlines"; await seed(p); await open(p, "Formatos e idiomas");
      await p.eval(`(()=>{window.__s12Fetch=window.fetch;window.__s12Blocked=0;window.__s12Aborted=0;window.fetch=(...args)=>{if(String(args[0])==='/api/rpc'&&args[1]?.body?.includes('resizeDesign')){window.__s12Blocked++;return new Promise((_,reject)=>args[1].signal.addEventListener('abort',()=>{window.__s12Aborted++;reject(args[1].signal.reason);},{once:true}));}return window.__s12Fetch(...args);};})()`);
      await p.clickText("Crear formatos editables");
      await until(p, () => p.eval<boolean>('document.body.textContent.includes("resultado de la operación es desconocido")'), 40000);
      expect(name, await p.eval<boolean>(`window.__s12Blocked===1&&window.__s12Aborted===1&&!document.querySelector('[aria-label="Cerrar herramientas IA"]').disabled`), "timeout de mutación aborta una sola vez y permite cerrar");
      await shotAs(p, "s12-rpc-timeout");
      await p.eval(`window.fetch=window.__s12Fetch;delete window.__s12Fetch`);
      await p.clickText("Boceto");
      await p.eval(`(()=>{const c=document.createElement('canvas');c.width=20;c.height=20;c.toBlob(blob=>{const d=new DataTransfer();d.items.add(new File([blob],'retry.png',{type:'image/png'}));document.querySelector('[aria-labelledby=creative-title]').dispatchEvent(new ClipboardEvent('paste',{clipboardData:d,bubbles:true}));});})()`);
      await until(p, () => p.eval<boolean>(`!!document.querySelector('img[alt="Referencia elegida"]')`));
      await input(p, '[aria-label="Brief creativo"]', "Conserva mi brief");
      await p.eval(`(()=>{window.__s12Fetch=window.fetch;window.__s12Blocked=0;window.fetch=(...args)=>{if(String(args[0]).startsWith('/api/attachments?')){window.__s12Blocked++;return new Promise((_,reject)=>args[1].signal.addEventListener('abort',()=>reject(args[1].signal.reason),{once:true}));}return window.__s12Fetch(...args);};})()`);
      await p.clickText("Convertir con Codex");
      await until(p, () => p.eval<boolean>('document.body.textContent.includes("30 segundos")'), 40000);
      expect(name, await p.eval<boolean>(`window.__s12Blocked===1&&document.querySelector('[aria-label="Brief creativo"]').value==='Conserva mi brief'&&!!document.querySelector('img[alt="Referencia elegida"]')&&!document.querySelector('[aria-label="Cerrar herramientas IA"]').disabled`), "upload abortado conserva fuente/brief y no reenvía");
      await shotAs(p, "s12-upload-timeout");
      await p.eval(`window.fetch=window.__s12Fetch;delete window.__s12Fetch`);
      await p.click('[aria-label="Cerrar herramientas IA"]');
    } },
    "s12-comments-pan": { about: "Pins mantienen ancla sin remontar raíces fuera de pantalla durante pan/zoom", timeout: 120000, run: async p => {
      const name = "s12-comments-pan", docId = await seed(p);
      await rpc("batch", { docId, agent: "Tú", ops: Array.from({ length: 20 }, (_, i) => ({ op: "insert", node: { id: `offscreen-${i}`, type: "frame", x: 5000 + i * 1000, y: 0, width: 400, height: 300, clip: true, children: Array.from({ length: 50 }, (_, j) => ({ id: `offscreen-${i}-${j}`, type: "rect", x: j % 10 * 30, y: Math.floor(j / 10) * 30, width: 20, height: 20, fill: "#555555" })) } })) });
      for (const id of ["s12-frame", ...Array.from({ length: 20 }, (_, i) => `offscreen-${i}`)]) await rpc("createComment", { docId, agent: "Tú", anchor: { kind: "node", nodeId: id }, body: `Revisar ${id}` });
      await p.reload(); await p.wait(1000);
      await until(p, () => p.eval<boolean>(`document.querySelectorAll('[data-jav-world] > [data-jav-id]').length < 4`), 15000);
      await p.eval(`(()=>{const world=document.querySelector('[data-jav-world]');window.__s12Mounted=world.querySelectorAll(':scope > [data-jav-id]').length;window.__s12MaxMounted=window.__s12Mounted;window.__s12Observer=new MutationObserver(records=>{for(const r of records){if(r.target!==world)continue;for(const n of r.removedNodes)if(n instanceof Element&&n.hasAttribute('data-jav-id'))window.__s12Mounted--;for(const n of r.addedNodes)if(n instanceof Element&&n.hasAttribute('data-jav-id'))window.__s12Mounted++;window.__s12MaxMounted=Math.max(window.__s12MaxMounted,window.__s12Mounted);}});window.__s12Observer.observe(world,{childList:true});})()`);
      const point = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      for (let i = 0; i < 6; i++) { await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 20, deltaY: 10 }); await p.wait(70); }
      await p.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...point, deltaX: 0, deltaY: -60, modifiers: 2 });
      await p.wait(300);
      const maxMounted = await p.eval<number>("window.__s12MaxMounted");
      await p.eval("window.__s12Observer.disconnect()");
      expect(name, maxMounted < 4, `pan/zoom mantiene culling: máximo ${maxMounted} raíces`);
      expect(name, await p.eval<boolean>(`(()=>{const node=document.querySelector('[data-jav-id="s12-frame"]'),pin=document.querySelector('[aria-label="Abrir comentario: Revisar s12-frame"]');if(!node||!pin)return false;const n=node.getBoundingClientRect(),p=pin.getBoundingClientRect();return Math.abs(p.left-n.right)<2&&Math.abs(p.top-n.top)<2})()`), "pin permanece anclado tras pan");
      await shotAs(p, "s12-comments-pan");
    } },
    "s12-comments": { about: "Comentarios reales: crear, responder, resolver/reabrir, pin y borrador concurrente", timeout: 120000, run: async p => {
      const name = "s12-comments", docId = await seed(p); await open(p);
      await p.eval(`(()=>{window.__s12Fetch=window.fetch;window.fetch=async(...args)=>{const response=await window.__s12Fetch(...args);if(String(args[0])==='/api/rpc'&&args[1]?.body?.includes('createComment'))await new Promise(r=>setTimeout(r,700));return response;};})()`);
      await input(p, '[aria-label="Nuevo comentario"]', "Mejora el contraste del título"); await p.clickText("Añadir comentario");
      expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Nuevo comentario"]').disabled`), "no admite texto nuevo mientras guarda el comentario");
      await until(p, () => p.eval<boolean>('document.querySelectorAll("article[id^=comment-]").length===1'));
      await until(p, () => p.eval<boolean>(`!document.querySelector('[aria-label="Nuevo comentario"]').disabled`));
      await p.eval(`window.fetch=window.__s12Fetch;delete window.__s12Fetch`);
      const result = await rpc<{ comments: { id: string; revision: number; version: string }[] }>("listComments", { docId });
      expect(name, result.comments.length === 1, "comentario UI persistido");
      const comment = result.comments[0]!;
      await shotAs(p, "s12-comment-created");
      const replySelector = 'article textarea';
      await input(p, replySelector, "Borrador local");
      await rpc("replyComment", { docId, id: comment.id, body: "Respuesta concurrente", expectedRevision: comment.revision, expectedVersion: comment.version, agent: "Codex QA" });
      await until(p, () => p.eval<boolean>('document.body.textContent.includes("Hay respuestas nuevas")'));
      expect(name, await p.eval<boolean>('document.querySelector("article textarea").value==="Borrador local"'), "conflicto conserva borrador");
      await p.clickText("Ya revisé las respuestas"); await p.clickText("Responder");
      await until(p, () => p.eval<boolean>('document.querySelector("article textarea").value===""'));
      await p.clickText("Resolver"); await p.wait(200);
      // La selección del comentario lo conserva visible incluso cuando está resuelto.
      await p.clickText("Reabrir"); await p.wait(200);
      const latest = await rpc<{ comments: { resolved: boolean; messages: unknown[] }[] }>("listComments", { docId });
      expect(name, !latest.comments[0]!.resolved && latest.comments[0]!.messages.length === 3, "ciclo responder/resolver/reabrir persistido");
      await p.click('[aria-label="Cerrar herramientas IA"]');
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[aria-label^="Abrir comentario:"]')`));
      await shotAs(p, "s12-comment-pin");
      await p.click('[aria-label^="Abrir comentario:"]'); await p.wait(200);
      expect(name, await p.eval<boolean>('!!document.querySelector("[aria-labelledby=creative-title]")'), "pin abre conversación");
      await p.viewport(620, 800); await p.wait(120); await shotAs(p, "s12-comments-narrow");
      expect(name, await p.eval<boolean>('(()=>{const r=document.querySelector("[aria-labelledby=creative-title]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()'), "dialog cabe en ventana estrecha");
      await p.viewport(); await p.click('[aria-label="Cerrar herramientas IA"]');
    } },
    "s12-audit-actionable": { about: "U4: hallazgo → seleccionar y centrar capa, barra no modal, retorno de foco, desactualizado, borrado y repetir", timeout: 120000, run: async p => {
      const name = "s12-audit-actionable", docId = await seed(p);
      await rpc("batch", { docId, ops: [
        { op: "insert", parent: "s12-frame", node: { id: "s12-long", type: "text", name: "Largo", text: "Un texto muy largo que no cabe en una caja tan estrecha y baja", x: 400, y: 300, width: 40, height: 20, fontSize: 16, fill: "#000000" } },
        { op: "insert", node: { id: "s12-cmp", type: "frame", reusable: true, name: "Botón", x: 800, y: 0, width: 160, height: 48, fill: "#ffffff", children: [{ id: "s12-cmp-label", type: "text", name: "Etiqueta", text: "Comprar", x: 16, y: 12, width: 120, height: 24, fontSize: 14, fill: "#cfcfcf" }] } },
        { op: "insert", parent: "s12-frame", node: { id: "s12-inst", type: "instance", ref: "s12-cmp", name: "Botón oferta", x: 400, y: 200 } },
      ] });
      await p.wait(300); await p.click('[data-layer-id="s12-frame"]'); await open(p, "Auditoría");
      // R1: una revisión analizada distinta de la confirmada nunca se presenta como actual.
      await p.eval(`(()=>{window.__u4Fetch=window.fetch;window.fetch=async(...a)=>{const r=await window.__u4Fetch(...a);if(String(a[0])==='/api/rpc'&&String(a[1]?.body).includes('"auditDesign"')){const j=await r.clone().json();j.result.revision='otra-revision';return new Response(JSON.stringify(j),{status:r.status,headers:{'Content-Type':'application/json'}});}return r;};})()`);
      await p.clickText("Analizar diseño"); await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-audit-freshness="unverified"]')`));
      expect(name, await p.eval<boolean>(`document.body.textContent.includes("Sin verificar: el servidor analizó otra revisión")`), "revisión analizada distinta queda sin verificar");
      await shotAs(p, "s12-audit-unverified");
      await p.eval(`window.fetch=window.__u4Fetch;delete window.__u4Fetch`);
      await p.clickText("Analizar diseño"); await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-audit-freshness="current"]')`));
      expect(name, await p.eval<boolean>(`document.activeElement?.id==="audit-results-title"`), "el foco pasa al título de resultados");
      expect(name, await p.eval<boolean>(`document.body.textContent.includes("Estimado")&&document.body.textContent.includes("sin medir el render")`), "el desborde de texto queda marcado como estimado");
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-audit-target="s12-title"]')`), "hallazgo de contraste enlaza su capa");
      for (const theme of ["dark", "light"]) {
        await p.eval(`(()=>{const b=document.querySelector('[aria-label^="Cambiar a tema"]');if(document.body.getAttribute("data-jav-theme")!==${JSON.stringify(theme)})b?.click();})()`);
        // Tema aplicado y transición de revelado terminada (ThemeToggle quita data-jav-theme-reveal al acabar), más dos frames de pintura.
        await until(p, () => p.eval<boolean>(`document.body.getAttribute("data-jav-theme")===${JSON.stringify(theme)}&&!document.documentElement.hasAttribute("data-jav-theme-reveal")`));
        await p.eval(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`);
        await shotAs(p, `s12-audit-results-${theme}-wide`);
        await p.viewport(620, 800); await p.wait(150);
        expect(name, await p.eval<boolean>('(()=>{const r=document.querySelector("[aria-labelledby=creative-title]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()'), `diálogo cabe en ventana estrecha (${theme})`);
        await shotAs(p, `s12-audit-results-${theme}-narrow`);
        await p.viewport(); await p.wait(150);
      }
      await p.click('[data-audit-target="s12-title"]'); await p.wait(250);
      const sel = await p.eval<string[]>(`(()=>{const ids=[...document.querySelectorAll('[data-layer-id][aria-selected="true"]')].map(e=>e.getAttribute('data-layer-id'));return ids})()`);
      expect(name, sel.includes("s12-title"), `capa exacta seleccionada (${sel.join(",")})`);
      expect(name, await p.eval<boolean>(`!document.querySelector("[aria-labelledby=creative-title]")&&!!document.querySelector('[aria-label="Informe de auditoría"]')`), "barra no modal libera el lienzo");
      await shotAs(p, "s12-audit-aside");
      await p.clickText("Volver al informe"); await p.wait(250);
      expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute("data-audit-target")==="s12-title"`), "volver devuelve el foco al destino visitado");
      // R3: la capa interna de la instancia se navega por su ruta exacta.
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-audit-target="s12-inst/s12-cmp-label"]')?.textContent.includes("capa interna de «Botón oferta»")`), "destino interno de instancia con etiqueta precisa");
      await p.click('[data-audit-target="s12-inst/s12-cmp-label"]'); await p.wait(300);
      expect(name, await p.eval<boolean>(`document.body.textContent.includes("s12-inst/s12-cmp-label")`), "inspector muestra la ruta interna exacta seleccionada");
      await shotAs(p, "s12-audit-instance-child");
      await p.clickText("Volver al informe"); await p.wait(250);
      // R2: borrar el destino visitado con la barra abierta y volver deja el foco dentro del diálogo.
      await p.click('[data-audit-target="s12-long"]'); await p.wait(250);
      await rpc("batch", { docId, ops: [{ op: "delete", id: "s12-long" }] }); await p.wait(400);
      await p.clickText("Volver al informe"); await p.wait(250);
      expect(name, await p.eval<boolean>(`document.activeElement?.id==="audit-results-title"`), "destino borrado: foco al título del informe");
      let inside = true;
      for (let i = 0; i < 40; i++) { await p.key("Tab", "Tab", 9); inside &&= await p.eval<boolean>(`!!document.activeElement?.closest("[aria-labelledby=creative-title]")`); }
      expect(name, inside, "Tab no sale del diálogo tras volver");
      await shotAs(p, "s12-audit-return-deleted");
      await rpc("batch", { docId, ops: [{ op: "update", id: "s12-title", props: { name: "Titular" } }, { op: "delete", id: "s12-box" }] }); await p.wait(400);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-audit-freshness="stale"]')&&document.body.textContent.includes("antes «Título»")`), "cambio posterior: desactualizado y renombre visible");
      await shotAs(p, "s12-audit-stale");
      expect(name, await p.eval<boolean>(`document.body.textContent.includes("«Largo» · ya no existe")&&!document.querySelector('[data-audit-target="s12-long"]')`), "capa borrada no navega");
      await p.clickText("Volver a analizar"); await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-audit-freshness="current"]')`));
      expect(name, await p.eval<boolean>(`!document.body.textContent.includes("ya no existe")`), "repetir análisis refresca el informe");
      await shotAs(p, "s12-audit-rerun");
      await p.key("Escape", "Escape", 27); await p.wait(150);
      expect(name, await p.eval<boolean>(`!document.querySelector("[aria-labelledby=creative-title]")`), "Escape cierra");
    } },
    "s12-audit-cross-page-offline": { about: "U4: destino en otra página; volver sin conexión (destinos desactivados) enfoca el título y Tab queda contenido", timeout: 120000, run: async p => {
      const name = "s12-audit-cross-page-offline";
      // Gancho propio y temporal: guarda los sockets y, sin conexión, desvía las reconexiones a un puerto cerrado y permitido (los puertos «inseguros» lanzan y cortarían el reintento).
      await p.send("Page.enable", {});
      const hook = await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const N=window.WebSocket;class H extends N{constructor(u,...r){super(window.__u4Offline?'ws://127.0.0.1:47999/':u,...r);(window.__u4Sockets??=[]).push(this);}}window.WebSocket=H;})()` }) as { identifier?: string; result?: { identifier?: string } };
      const hookId = hook.identifier ?? hook.result?.identifier;
      try {
      const docId = await seed(p);
      await rpc("batch", { docId, ops: [{ op: "addPage", name: "Otra" }, { op: "insert", page: "Otra", node: { id: "s12-p2", type: "frame", name: "Segunda", width: 300, height: 120, fill: "#ffffff", children: [{ id: "s12-p2-text", type: "text", name: "Lejano", text: "Texto en otra página", x: 16, y: 16, width: 240, height: 24, fontSize: 16, fill: "#d6d6d6" }] } }] });
      await p.wait(400); await p.click('[data-layer-id="s12-p2"]').catch(() => false);
      // Alcance de todo el documento: sin selección.
      await p.click('[data-layer-id="s12-frame"]'); await p.key("Escape", "Escape", 27); await p.wait(150);
      await open(p, "Auditoría"); await p.clickText("Analizar diseño");
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-audit-target="s12-p2-text"]')`));
      expect(name, await p.eval<boolean>(`document.querySelector('[data-audit-target="s12-p2-text"]').textContent.includes("en la página «Otra»")`), "destino de otra página señalado");
      await p.click('[data-audit-target="s12-p2-text"]'); await p.wait(400);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[aria-label="Informe de auditoría"]')&&document.body.textContent.includes("s12-p2-text")`), "cambió de página y seleccionó la capa");
      // Sin conexión: las reconexiones apuntan a un puerto cerrado y se cierran los sockets vivos (gancho global de ui-shots).
      await p.eval(`(()=>{window.__u4Offline=true;for(const s of window.__u4Sockets??[])try{s.close()}catch{}})()`);
      await p.wait(800);
      await p.clickText("Volver al informe"); await p.wait(400);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-audit-target="s12-p2-text"]')?.disabled`), "sin conexión el destino está desactivado");
      expect(name, await p.eval<boolean>(`document.activeElement?.id==="audit-results-title"`), "volver entre páginas sin conexión enfoca el título del informe");
      let inside = true;
      for (let i = 0; i < 30; i++) { await p.key("Tab", "Tab", 9); inside &&= await p.eval<boolean>(`!!document.activeElement?.closest("[aria-labelledby=creative-title]")`); }
      expect(name, inside, "Tab no sale del diálogo sin conexión");
      await shotAs(p, "s12-audit-offline-return");
      // La regresión de reconexión con secuencia repetida vive en la prueba unitaria: aquí solo se restaura la página.
      await p.eval(`window.__u4Offline=false`);
      } finally {
        if (hookId) await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hookId });
        await p.eval(`window.__u4Offline=false`).catch(() => undefined); await p.reload(); await p.wait(600);
      }
    } },
    "s12-scenarios": { about: "U8: escenarios locales; vista previa sin ops ni cambio de exportación, desactualizado, teclado, aplicar en un lote y deshacer", timeout: 150000, run: async p => {
      const name = "s12-scenarios", docId = await seed(p);
      const html = async () => (await rpc<{ html: string }>("exportHtml", { docId, id: "s12-frame" })).html;
      const texts = async () => (await rpc<{ nodes: { text?: string }[] }>("getNodes", { docId, ids: ["s12-title", "s12-description"] })).nodes.map(n => n.text);
      const baseline = await html();
      await open(p, "Escenarios");
      await until(p, () => p.eval<boolean>(`!!document.querySelector('#scenarios-title')`));
      await p.eval(`(()=>{window.__u8Ops=0;const send=WebSocket.prototype.send;window.__u8Send=send;WebSocket.prototype.send=function(d){if(String(d).includes('"type":"ops"'))window.__u8Ops++;return send.call(this,d);};})()`);
      await p.clickText("Crear escenario");
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-preview]')`));
      expect(name, await p.eval<boolean>(`document.querySelector('[data-scenario-preview]').textContent.includes("Café de la casa Café de la casa")`), "la vista previa pinta el texto largo con el renderer real");
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-world]').textContent.includes("Café de la casa Café")&&!!document.querySelector('[data-scenario-preview][inert]')`), "el lienzo no cambia y la vista previa es inerte");
      expect(name, await p.eval<number>("window.__u8Ops") === 0 && await html() === baseline, "previsualizar no envía ops ni cambia la exportación");
      for (const theme of ["dark", "light"]) {
        await p.eval(`(()=>{const b=document.querySelector('[aria-label^="Cambiar a tema"]');if(document.body.getAttribute("data-jav-theme")!==${JSON.stringify(theme)})b?.click();})()`);
        await until(p, () => p.eval<boolean>(`document.body.getAttribute("data-jav-theme")===${JSON.stringify(theme)}&&!document.documentElement.hasAttribute("data-jav-theme-reveal")`));
        await p.eval(`new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))`);
        await shotAs(p, `s12-scenarios-${theme}-wide`);
        await p.viewport(620, 800); await p.wait(200);
        expect(name, await p.eval<boolean>('(()=>{const r=document.querySelector("[aria-labelledby=creative-title]").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()'), `diálogo cabe en ventana estrecha (${theme})`);
        await shotAs(p, `s12-scenarios-${theme}-narrow`);
        await p.viewport(); await p.wait(150);
      }
      // Desactualizado: otro actor cambia un texto; aplicar queda bloqueado y se pide revisión explícita.
      await rpc("batch", { docId, ops: [{ op: "update", id: "s12-description", props: { text: "Cambio ajeno" } }] });
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-status="stale"]')`));
      expect(name, await p.eval<boolean>(`[...document.querySelectorAll('button')].find(b=>b.textContent==="Aplicar al documento")?.disabled===true`), "un escenario desactualizado no se puede aplicar");
      await shotAs(p, "s12-scenarios-stale");
      await p.clickText("Usar el texto actual como base");
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-status="ready"]')`));
      // Grupo de escenarios con flechas: el foco y la vista previa se mueven juntos.
      await p.eval(`document.querySelector('[aria-label="Escenario en vista previa"] [role=radio][tabindex="0"]').focus()`);
      await p.key("Home", "Home", 36); await p.wait(120);
      expect(name, await p.eval<boolean>(`document.activeElement?.textContent==="Original"&&!document.querySelector('[data-scenario-preview]')`), "Inicio enfoca «Original» y libera la vista previa");
      await p.key("ArrowRight", "ArrowRight", 39); await p.wait(150);
      expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute("aria-checked")==="true"&&document.activeElement?.textContent==="Largo"&&!!document.querySelector('[data-scenario-preview]')`), "flecha derecha elige y enfoca el escenario");
      // Texto movido a otra raíz de la misma página: el escenario se bloquea y no envía nada.
      await rpc("batch", { docId, ops: [{ op: "insert", node: { id: "s12-other", type: "frame", name: "Otra raíz", x: 800, width: 200, height: 100 } }, { op: "move", id: "s12-title", parent: "s12-other" }] });
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-status="stale"]')`));
      expect(name, await p.eval<boolean>(`[...document.querySelectorAll('button')].find(b=>b.textContent==="Aplicar al documento")?.disabled===true`) && await p.eval<number>("window.__u8Ops") === 0, "un texto movido a otra raíz bloquea aplicar sin ops");
      await shotAs(p, "s12-scenarios-moved");
      await rpc("batch", { docId, ops: [{ op: "move", id: "s12-title", parent: "s12-frame", index: 0 }, { op: "delete", id: "s12-other" }] });
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-status="ready"]')`));
      // Teclado: Volver al original con Enter, y Aplicar con Enter.
      await p.eval(`[...document.querySelectorAll('button')].find(b=>b.textContent==="Volver al original").focus()`); await enter(p); await p.wait(150);
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-scenario-preview]')`), "volver al original con teclado libera la vista previa");
      await p.eval(`document.querySelector('[role=radiogroup][aria-label="Escenario en vista previa"] [aria-checked=false]:not(:first-child)').focus()`); await enter(p);
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-preview]')`));
      expect(name, await p.eval<number>("window.__u8Ops") === 0 && (await texts())[0] === "Café de la casa", "aún sin ops: el documento conserva el original");
      await p.eval(`[...document.querySelectorAll('button')].find(b=>b.textContent==="Aplicar al documento").focus()`); await enter(p);
      await until(p, () => p.eval<boolean>(`document.body.textContent.includes("en un solo paso")`), 15000);
      expect(name, await p.eval<number>("window.__u8Ops") === 1, "aplicar envía un único lote");
      const after = await texts();
      expect(name, after[0]!.startsWith("Café de la casa Café de la casa") && after[1]!.startsWith("Disfruta de una taza recién preparada Disfruta"), "los textos del escenario (rebasado) llegan al documento");
      await shotAs(p, "s12-scenarios-applied");
      await p.key("Escape", "Escape", 27); await p.wait(200);
      expect(name, await p.eval<boolean>(`!document.querySelector("[aria-labelledby=creative-title]")`), "Escape cierra el panel");
      await p.eval(`WebSocket.prototype.send=window.__u8Send`);
      await p.click('[aria-label="Canvas de diseño"]'); await p.keyMod("z", "KeyZ", 90, 4);
      await until(p, async () => (await texts())[0] === "Café de la casa", 8000);
      expect(name, (await texts())[1] === "Cambio ajeno", "un solo ⌘Z devuelve todos los textos al estado previo");
      // Cambiar de documento con la vista previa abierta cierra el panel y la libera sin enviar ops.
      await p.reload(); await p.wait(400); await p.tab("Diseño"); await p.click('[data-layer-id="s12-frame"]');
      await open(p, "Escenarios"); await until(p, () => p.eval<boolean>(`!!document.querySelector('#scenarios-title')`));
      await p.eval(`document.querySelector('[aria-label="Escenario en vista previa"] [role=radio]:not(:first-child)').click()`);
      await until(p, () => p.eval<boolean>(`!!document.querySelector('[data-scenario-preview]')`));
      await p.eval(`(()=>{window.__u8Ops=0;const send=WebSocket.prototype.send;window.__u8Send=send;WebSocket.prototype.send=function(d){if(String(d).includes('"type":"ops"'))window.__u8Ops++;return send.call(this,d);};})()`);
      const other = await rpc<{ id: string }>("createDocument", { name: "U8 otro documento", template: "blank" });
      await rpc("openDocument", { id: other.id });
      await until(p, () => p.eval<boolean>(`!document.querySelector("[aria-labelledby=creative-title]")&&!document.querySelector('[data-scenario-preview]')`), 10000);
      expect(name, await p.eval<number>("window.__u8Ops") === 0, "cambiar de documento libera la vista previa sin ops");
      await p.eval(`WebSocket.prototype.send=window.__u8Send`);
    } },
    "s12-creative": { about: "Auditoría sin mutación, dibujo real, formatos editables y guía persistida", timeout: 120000, run: async p => {
      const name = "s12-creative", docId = await seed(p); await open(p, "Auditoría");
      await p.clickText("Analizar diseño"); await until(p, () => p.eval<boolean>(`!!document.querySelector('[aria-label="Resultados de auditoría"]')`));
      expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Resultados de auditoría"]').textContent.toLowerCase().includes("contraste")`), "hallazgo real de contraste");
      await shotAs(p, "s12-audit");
      await p.clickText("Boceto");
      const point = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('canvas[aria-label="Dibujar boceto"]').getBoundingClientRect();return {x:r.left+60,y:r.top+60}})()`);
      await p.send("Input.dispatchMouseEvent", { type: "mousePressed", x: point.x, y: point.y, button: "left", clickCount: 1 });
      await p.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: point.x + 100, y: point.y + 60, button: "left", buttons: 1 });
      await p.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: point.x + 100, y: point.y + 60, button: "left", clickCount: 1 });
      await until(p, () => p.eval<boolean>(`!!document.querySelector('img[alt="Referencia elegida"]')`));
      await p.eval(`(()=>{document.querySelector('canvas[aria-label="Dibujar boceto"]').toBlob(blob=>{const transfer=new DataTransfer();transfer.items.add(new File([blob],'captura.png',{type:'image/png'}));document.querySelector('[aria-labelledby=creative-title]').dispatchEvent(new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true}));});})()`);
      await p.wait(400);
      const afterPaste = await rpc<{ topLevel: unknown[] }>("getState", { docId });
      expect(name, afterPaste.topLevel.length === 1, "pegar referencia no inserta imagen en canvas");
      await p.eval(`document.querySelector('[aria-labelledby=creative-title]').focus()`); await p.key("Delete", "Delete", 46);
      expect(name, (await rpc<{ topLevel: unknown[] }>("getState", { docId })).topLevel.length === 1, "teclas del diálogo no borran diseño");
      await shotAs(p, "s12-sketch");
      await p.clickText("Formatos e idiomas"); await p.clickText("Crear formatos editables");
      await until(p, () => p.eval<boolean>('document.body.textContent.includes("Creadas 3 copias")'));
      const state = await rpc<{ nodes: { width: number; text?: string }[] }>("getNodes", { docId, ids: ["s12-frame", "s12-title"], depth: 0 });
      expect(name, state.nodes[0]!.width === 640 && state.nodes[1]!.text === "Café de la casa", "origen intacto tras redimensionar");
      await shotAs(p, "s12-formats");
      await p.clickText("Marca"); await p.clickText("Leer guía guardada"); await p.wait(150);
      expect(name, await p.eval<boolean>('document.body.textContent.includes("Todavía no hay una guía")'), "estado vacío de marca honesto");
      await shotAs(p, "s12-brand-empty"); await p.click('[aria-label="Cerrar herramientas IA"]');
    } },
  };
}
