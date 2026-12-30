/** Real workspace navigation over isolated documents. ROOT must show Home; editor-only QA opts into ?view=editor. */
import assert from "node:assert/strict";
import { NATIVE_EDIT_SCOPE } from "../desktop/editScope.ts";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import { startSession, sleep, until } from "./benchmark/harness.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const out = resolve(arg("out") ?? ".factory/workspace-home");
await mkdir(out, { recursive: true });
const a = blankDocument("Proyecto Alfa"), b = blankDocument("Proyecto Beta"), system = blankDocument("Sistema Cobre");
a.pages[0]!.children = [{ id: "alpha-frame", type: "frame", name: "Alfa", width: 320, height: 200, fill: "#ffffff", children: [{ id: "alpha-text", type: "text", text: "Proyecto real", fontSize: 18 }] }];
b.pages[0]!.children = [{ id: "beta-frame", type: "frame", name: "Beta", width: 320, height: 200, fill: "#ffffff" }];
system.pages[0]!.children = [{ id: "system-button", type: "frame", name: "Cobre/Button", reusable: true, width: 120, height: 36, fill: "#c04a28" }];
const session = await startSession({ docs: { "project-a": a, "project-b": b, "system-copper": system }, distDir: arg("dist"), width: 1440, height: 900 });
const p = session.page;
const report: Record<string, unknown> = { assertions: [] };
const passed = report.assertions as string[];
const check = async (expr: string, message: string) => { assert.equal(await p.evaluate<boolean>(expr), true, message); passed.push(message); };
const wait = (expr: string) => until(() => p.evaluate<boolean>(expr), 15000, 60);
// Retener solo el snapshot de la creación permite comprobar el orden RPC → WS.
async function holdCreatedDocument(name: string) {
  await p.evaluate(`delete window.__releaseDocument; window.__holdName=${JSON.stringify(name)}`);
}
async function click(selector: string) {
  const point = await p.evaluate<{ x: number; y: number }>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.closest('[inert]'))throw Error('Control ausente/inert: '+${JSON.stringify(selector)});e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect();if(!r.width||!r.height)throw Error('Control oculto');const x=r.left+r.width/2,y=r.top+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))throw Error('Control cubierto');return {x,y}})()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
  await sleep(200);
}
async function openProject(id: string) {
  await wait(`!!document.querySelector('[data-home-document="${id}"]')`);
  await click(`[data-home-document="${id}"]`);
  await check(`!!document.querySelector('[data-project-inspector="${id}"]')`, "La tarjeta selecciona el proyecto sin salir de la biblioteca");
  await click(`[data-project-open="${id}"]`);
}
async function textButton(text: string, scope = "document") {
  await p.evaluate(`(()=>{for(const e of document.querySelectorAll('[data-workspace-target]'))e.removeAttribute('data-workspace-target');const root=${scope};const e=[...root.querySelectorAll('button,[role="menuitem"],label')].find(e=>e.getClientRects().length&&!e.closest('[inert]')&&(e.getAttribute('aria-label')===${JSON.stringify(text)}||e.textContent.trim().startsWith(${JSON.stringify(text)})));if(!e)throw Error('No existe '+${JSON.stringify(text)});e.dataset.workspaceTarget=''})()`);
  await click("[data-workspace-target]");
}
async function input(selector: string, text: string) {
  await p.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});const proto=e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(e,${JSON.stringify(text)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(120);
}
async function key(key: string, code = key, vk = key === "Escape" ? 27 : 9) {
  await p.send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, ...(key === "Enter" ? { text: "\r", unmodifiedText: "\r" } : {}) });
  await p.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk });
  await sleep(200);
}
const home = async () => { await click("[data-jav-home-trigger]"); await wait("!!document.querySelector('[data-jav-home]')"); };
const shot = async (name: string) => {
  if (name !== "failure") await wait(`(()=>{const root=document.querySelector('[data-jav-home]');if(!root)return true;return [...root.querySelectorAll('[data-home-preview]')].every(e=>{const r=e.getBoundingClientRect();if(!r.width||!r.height||r.bottom<=0||r.top>=innerHeight||r.right<=0||r.left>=innerWidth)return true;const frame=e.querySelector('iframe');return e.getAttribute('data-preview-status')!=='loading'&&(!frame||frame.getAttribute('data-preview-loaded')==='true')})})()`);
  await sleep(300);
  await writeFile(resolve(out, `${name}.png`), Buffer.from((await p.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
};
const rootNav = async () => { await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/` }); await wait("!!document.querySelector('[data-jav-home] [data-home-document]')"); };

try {
  await session.rpc("library", { docId: "system-copper", action: "publish", agent: "Tú" });
  await session.rpc("openDocument", { id: "project-a" });
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{const Native=window.WebSocket;window.WebSocket=class extends Native{
    constructor(...args){
      super(...args);
      if (!String(args[0]).endsWith('/ws')) return;
      window.__workspaceSocket=this;
      this.addEventListener('message', e=>{
        const m=JSON.parse(e.data);
        if (m.type!=='doc') return;
        if (window.__holdName && m.doc.name===window.__holdName) {
          e.stopImmediatePropagation();
          window.__releaseDocument=()=>{
            delete window.__holdName;
            this.dispatchEvent(new MessageEvent('message',{data:e.data}));
          };
          return;
        }
        window.__workspaceDoc=m;
      });
    }
    send(data){const m=JSON.parse(data);if(['agent:send','agent:launch'].includes(m.type)||(m.type==='team:request'&&m.action!=='status'))throw Error('Workspace QA never launches providers');if(m.type==='open'){(window.__workspaceOpens??=[]).push(m);if(window.__workspaceHoldOpen)return;}if(m.type==='ops')(window.__workspaceOps??=[]).push(m);super.send(data);}
  };})();` });
  await rootNav();
  await check("!JSON.parse(localStorage.getItem('jav.recentDocuments')||'[]').length", "startup Home preload is not recorded as a visit");
  await check("!!document.querySelector('[data-jav-home]') && !!document.querySelector('[inert] [data-jav-capture-only]') && !document.querySelector('[data-jav-world], [data-jav-id]')", "Inicio frío conserva el puente sin montar el lienzo");
  for (const target of [{ id: "alpha-frame" }, {}]) {
    const image = await session.rpc("screenshot", { ...target, docId: "project-a", scale: 0.25 });
    assert.ok(image.width > 0 && image.height > 0 && image.data.length > 0);
    await wait("!document.querySelector('[data-jav-stage]')");
    await check("!!document.querySelector('[data-jav-home]') && !document.querySelector('[data-jav-world], [data-jav-id]') && !JSON.parse(localStorage.getItem('jav.recentDocuments') || '[]').length",
      `La captura de ${"id" in target ? "frame" : "página"} no abre el editor ni añade visitas`);
  }
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await wait(`document.querySelector('[aria-label="Línea de tiempo"]')?.getBoundingClientRect().width === 1144`);
  await shot("startup-home");
  const timelineScope = `document.querySelector('[aria-label="Línea de tiempo"]')`;
  await check(`(()=>{const r=${timelineScope}.getBoundingClientRect();return r.x===268&&r.y===133&&r.height===456})()`, "La línea de tiempo coincide con el frame de 1440 × 900");
  await textButton("4 sem", timelineScope);
  await check(`${timelineScope}.querySelector('[aria-pressed=true]').textContent==='4 sem'`, "El intervalo cambia sin abrir documentos");
  await textButton("8 sem", timelineScope);
  const initialId = await p.evaluate<string>(`${timelineScope}.querySelector('[data-home-document][aria-label^="Abrir "]').dataset.homeDocument`);
  await key("ArrowLeft", "ArrowLeft", 37);
  await check(`${timelineScope}.querySelector('[data-home-document][aria-label^="Abrir "]').dataset.homeDocument!==${JSON.stringify(initialId)}`, "La flecha izquierda selecciona otro proyecto");
  await key("ArrowRight", "ArrowRight", 39);
  await textButton("Más opciones del proyecto", timelineScope);
  await textButton("Fijar proyecto", "document.querySelector('[data-jav-home] .jav-popover[role=menu]')");
  await check(`JSON.parse(localStorage.getItem('jav.home.pins.v1')).join(',')===${JSON.stringify(initialId)}`, "Fijar solo guarda la elección explícita");
  await p.evaluate("window.dispatchEvent(new CustomEvent('jav:new-document'))");
  const form = `[data-jav-home] .jav-popover[data-state="open"] form`;
  await wait(`!!document.querySelector('${form}')`);
  await sleep(300);
  await check(`(()=>{const r=document.querySelector('${form}').getBoundingClientRect();return r.x===1044 && Math.abs(r.y-116)<=1 && r.width===368 && r.height===415})()`, "El evento de escritorio abre el desplegable de Pen sin crear un archivo");
  await check(`!performance.getEntriesByType('resource').some(r=>r.name.includes('/kits-')||r.name.includes('/LibrariesPanel-'))`, "Abrir el selector no descarga los nodos de los kits");
  await check(`document.activeElement===document.querySelector('${form} input[aria-label="Nombre del documento"]')`, "El selector recibe foco en el nombre");
  await key("ArrowDown", "ArrowDown", 40);
  await check(`document.querySelector('${form} [name="template"]:checked').value==="shadcn"`, "Las flechas cambian la plantilla sin salir del nombre");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 600, deviceScaleFactor: 1, mobile: false });
  await key("ArrowDown", "ArrowDown", 40);
  await wait(`!!document.querySelector('${form} input[value="arc"]:checked')`);
  await check(`!document.querySelector('${form} select')`, "Arc se elige en un solo paso");
  const submitVisible = `(()=>{const button=document.querySelector('${form} button[type=submit]'),r=button.getBoundingClientRect();
    return Math.round(r.height)===32 && Math.round(r.width)>=78 && r.bottom<=innerHeight &&
      [r.left+6,r.right-6].every(x=>button.contains(document.elementFromPoint(x,r.bottom-4)))})()`;
  await check(submitVisible, "Crear se conserva entero al seleccionar Arc a 960 × 600");
  await input(`${form} input[aria-label="Nombre del documento"]`, "");
  await check(submitVisible, "La validación del nombre no desplaza Crear fuera de la ventana");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(160);
  await click(`${form} button[type=button]`);
  await wait(`!document.querySelector('${form}')`);
  await click('[aria-label="Nuevo proyecto · Arc UI"]');
  await wait(`!!document.querySelector('[data-jav-home] form input[name=template]:checked')`);
  await check(`document.querySelector('[data-jav-home] form input[name=template]:checked').closest('label').textContent.includes("398 componentes y 9 ejemplos")`, "La tarjeta de Arc abre el formulario con la biblioteca completa");
  await key("Escape");
  await check(`!window.__workspaceOpens?.length&&!window.__workspaceOps?.length`, "Explorar y cancelar no activa documentos ni envía operaciones");
  await textButton("Recientes", "document.querySelector('[data-jav-home]')");
  assert.equal(await p.evaluate(NATIVE_EDIT_SCOPE), "blocked", "Native edit query blocks document actions from Home buttons");
  passed.push("Native edit query blocks document actions from Home buttons");
  await click('[data-jav-home] input[aria-label="Buscar documentos"]');
  assert.equal(await p.evaluate(NATIVE_EDIT_SCOPE), "text", "Native edit query routes Home search to text editing");
  passed.push("Native edit query routes Home search to text editing");
  await textButton("Proyectos", "document.querySelector('[data-jav-home]')");
  await wait("document.querySelectorAll('[data-home-document]').length===3");
  await check("document.querySelectorAll('[data-home-document]').length===3", "Projects uses all three real fixture documents");
  await input('[data-jav-home] input[aria-label="Buscar documentos"]', "no-coincide-workspace");
  await check("document.querySelectorAll('[data-home-document]').length===0&&document.querySelector('[data-jav-home] [role=status]')?.textContent.length>0", "Search has an honest empty state");
  await input('[data-jav-home] input[aria-label="Buscar documentos"]', "Alfa");
  await check("document.querySelectorAll('[data-home-document]').length===1", "Project search filters real document names");
  // #48: tema y Ajustes desde Inicio sin cerrarlo; la vista, la búsqueda y la barra lateral siguen ahí.
  const homeKept = `!!document.querySelector('[data-jav-home]')&&document.querySelector('#jav-home-title')?.textContent==='Todos los proyectos'&&document.querySelector('[data-jav-home] input[aria-label="Buscar documentos"]').value==='Alfa'&&document.querySelectorAll('[data-home-document]').length===1&&document.querySelector('[data-jav-home]').dataset.sidebar==='true'`;
  const themeNow = await p.evaluate<string>("document.body.dataset.javTheme");
  await shot(`home-${themeNow}`);
  await click("[data-jav-home] [data-jav-theme-toggle]");
  const themeNext = themeNow === "dark" ? "light" : "dark";
  await wait(`document.body.dataset.javTheme===${JSON.stringify(themeNext)}&&!document.documentElement.dataset.javThemeReveal`);
  await check(`JSON.parse(localStorage.getItem('jav.editorPrefs')||'{}').theme===${JSON.stringify(themeNext)}`, "El tema de Inicio escribe la misma preferencia que la cabecera");
  await check(homeKept, "Cambiar el tema en Inicio conserva vista, búsqueda y barra lateral");
  await shot(`home-${themeNext}`);
  await click("[data-jav-home] [data-jav-home-settings]");
  await wait("!!document.querySelector('[data-jav-general-settings]')");
  await check(homeKept, "Ajustes se abre encima de Inicio sin cerrarlo");
  await key("Escape");
  await wait("!document.querySelector('[data-jav-general-settings]')");
  await check(`${homeKept}&&document.activeElement===document.querySelector('[data-jav-home] [data-jav-home-settings]')`, "Al cerrar Ajustes, el foco vuelve al botón Ajustes de Inicio");
  await click("[data-jav-home] [data-jav-theme-toggle]");
  await wait(`document.body.dataset.javTheme===${JSON.stringify(themeNow)}&&!document.documentElement.dataset.javThemeReveal`);
  await openProject("project-a");
  await wait("!document.querySelector('[data-jav-home]')");
  await check("window.__workspaceDoc.id==='project-a'", "Project opens only on authoritative document identity");
  await home(); await textButton("Proyectos", "document.querySelector('[data-jav-home]')");
  await openProject("project-b"); await wait("!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id==='project-b'");
  await home(); await textButton("Recientes", "document.querySelector('[data-jav-home]')");
  await check("document.querySelector('[data-home-document]')?.getAttribute('data-home-document')==='project-b'", "Recent projects put the last confirmed visit first");
  await shot("recent-projects");

  await textButton("Proyectos", "document.querySelector('[data-jav-home]')");
  await p.evaluate("window.__workspaceHoldOpen=true;window.__workspaceOpens=[]");
  await openProject("project-a");
  await check("!!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id==='project-b'", "Pending open does not expose the wrong editor");
  await p.evaluate("window.__workspaceSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({type:'error',message:'Apertura rechazada por fixture'})}))");
  await wait("document.querySelector('[data-jav-home] [role=alert]')?.textContent.includes('Apertura rechazada')");
  await check("window.__workspaceOpens.length===1", "Rejected open does not replay automatically");
  await p.evaluate("window.__workspaceHoldOpen=false");
  await click('[aria-label="Cerrar aviso de Inicio"]');

  await textButton("Sistemas de diseño", "document.querySelector('[data-jav-home]')");
  await wait("!!document.querySelector('[data-home-library=\"system-copper\"]')&&!!document.querySelector('[data-home-kit]')");
  await check("document.querySelector('[data-home-library=\"system-copper\"]').textContent.includes('Sistema Cobre')", "Design Systems lists the real published library");
  await wait("!!document.querySelector('[data-home-preview=\"system-copper\"] iframe[data-preview-loaded=true]')");
  await check("document.querySelector('[data-home-preview=\"system-copper\"]').getAttribute('data-preview-status')==='ready'&&document.querySelector('[data-home-preview=\"system-copper\"] iframe').srcdoc.includes('#c04a28')", "Published library displays its actual component preview");
  await check(`(()=>{const host=document.querySelector('[data-home-preview="system-copper"]'),frame=host.querySelector('iframe'),a=host.getBoundingClientRect(),b=frame.getBoundingClientRect();return Math.abs(a.height-b.height)<1&&Math.abs(a.width-b.width)<1})()`, "Short component preview viewport fills its allocated card without a clipped lower band");
  await shot("design-systems");
  await click('[data-home-library="system-copper"]');
  await wait("!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id==='system-copper'");
  await wait("document.querySelector('#left-tab-libraries')?.getAttribute('aria-selected')==='true'");
  passed.push("Published design system opens its real Libraries workflow");
  await home(); await textButton("Sistemas de diseño", "document.querySelector('[data-jav-home]')");
  await wait("!!document.querySelector('[data-home-kit]')");
  const beforeKit = await session.rpc("listDocuments");
  const opensBeforeKit = await p.evaluate<number>("window.__workspaceOpens.length");
  await click('[data-home-kit="jav"]');
  await wait("!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id!=='system-copper'");
  const afterKit = await session.rpc("listDocuments");
  assert.equal(afterKit.documents.length, beforeKit.documents.length + 1, "Kit creates exactly one real document");
  await check("window.__workspaceDoc.doc.pages.some(p=>p.children.length>0)", "Kit-created project contains real design nodes");
  await check(`window.__workspaceOpens.length===${opensBeforeKit} && window.__workspaceDoc.page==='page-2' &&
    window.__workspaceDoc.doc.pages[1].children.length===0 && !!document.querySelector('#canvas-empty-title')`,
    "El kit abre la página de trabajo sin volver a pedir el documento");
  await wait("document.querySelector('#left-tab-libraries')?.getAttribute('aria-selected')==='true'");
  passed.push("Kit-created project opens Libraries");
  await shot("created-kit-editor");

  await home(); await textButton("Proyectos", "document.querySelector('[data-jav-home]')");
  await click('[data-jav-home] [data-jav-new-document]');
  await wait("!!document.querySelector('input[aria-label=\"Nombre del documento\"]')");
  await input('input[aria-label="Nombre del documento"]', "Proyecto confirmado QA");
  await textButton("En blanco", "document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form')");
  await p.evaluate(`window.__workspaceFetch=window.fetch;window.__workspaceCreates=0;window.fetch=(url,options)=>{if(options?.body&&JSON.parse(options.body).method==='createDocument'){window.__workspaceCreates++;return new Promise(resolve=>window.__workspaceRejectCreate=()=>resolve(new Response(JSON.stringify({ok:false,error:'Creación rechazada por fixture'}),{headers:{'Content-Type':'application/json'}})));}return window.__workspaceFetch(url,options)};`);
  await textButton("Crear", "document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form')");
  await check("document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form').querySelector('button[type=submit],button:not([type])').disabled&&window.__workspaceCreates===1", "Create is pending and prevents duplicate submission");
  await key("Escape");
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, x: 500, y: 80, button: "left", clickCount: 1 });
  await check("!!document.querySelector('input[aria-label=\"Nombre del documento\"]')&&!!document.querySelector('[data-jav-home]')", "Pending creation blocks Escape and outside dismissal");
  await p.evaluate("window.__workspaceRejectCreate()");
  await wait("document.body.textContent.includes('Creación rechazada por fixture')");
  await check("document.querySelector('input[aria-label=\"Nombre del documento\"]').value==='Proyecto confirmado QA'&&!!document.querySelector('[data-jav-home]')", "Creation error retains name and Home");
  await p.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await p.evaluate("window.fetch=window.__workspaceFetch");
  await holdCreatedDocument("Proyecto confirmado QA");
  await textButton("Crear", "document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form')");
  await wait("!!window.__releaseDocument && !document.querySelector('[data-jav-home] form')");
  await check(`document.querySelector('[data-jav-home] p[aria-live="polite"]')?.textContent==='Abriendo el nuevo proyecto…' && window.__workspaceDoc.doc.name!=='Proyecto confirmado QA'`, "Inicio anuncia la espera sin enseñar el editor anterior mientras falta el documento");
  await p.evaluate("window.__releaseDocument()");
  await until(() => p.evaluate<boolean>("!document.querySelector('[data-jav-home]') && window.__workspaceDoc.doc.name==='Proyecto confirmado QA' && !!document.querySelector('#canvas-empty-title')"), 1500, 30);
  await check("window.__workspaceDoc.doc.pages.every(p=>p.children.length===0)", "Confirmed blank creation opens the requested real project");

  await home();
  await click('[data-jav-home] [data-jav-new-document]');
  await wait("!!document.querySelector('input[aria-label=\"Nombre del documento\"]')");
  await input('input[aria-label="Nombre del documento"]', "Creación incierta QA");
  await p.evaluate(`window.__workspaceUnknownCreates=0;window.fetch=(url,options)=>{if(options?.body&&JSON.parse(options.body).method==='createDocument'){window.__workspaceUnknownCreates++;return Promise.reject(new TypeError('Conexión interrumpida en fixture'));}return window.__workspaceFetch(url,options)};`);
  await textButton("Crear", "document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form')");
  await wait("document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form').textContent.includes('No se confirmó la creación')");
  await check("document.querySelector('input[aria-label=\"Nombre del documento\"]').closest('form').querySelector('button[type=submit]').disabled&&window.__workspaceUnknownCreates===1", "Unknown creation outcome blocks replay and tells the user to inspect projects");
  await p.evaluate("window.fetch=window.__workspaceFetch");
  await key("Escape");
  await wait(`!document.querySelector('[data-jav-home] .jav-popover input[aria-label="Nombre del documento"]')`);
  await check("!!document.querySelector('[data-jav-home]')&&!document.querySelector('input[aria-label=\"Nombre del documento\"]')", "Unknown creation remains dismissible without closing Home");
  await key("Escape");

  for (const mac of [false, true]) {
    await p.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 600, deviceScaleFactor: 1, mobile: false });
    await p.evaluate(mac ? "document.documentElement.dataset.javDesktop='mac'" : "delete document.documentElement.dataset.javDesktop");
    await check(`(()=>{const buttons=[...document.querySelectorAll('.jav-topbar button')].filter(e=>e.getClientRects().length&&!e.closest('[inert]'));return buttons.length===6&&buttons.every((e,i)=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&buttons.slice(i+1).every(b=>{const s=b.getBoundingClientRect();return Math.min(r.right,s.right)<=Math.max(r.left,s.left)+.5})})})()`, `Header has six nonoverlapping controls at 960px, mac=${mac}`);
    await shot(mac ? "header-mac-960" : "header-960");
  }
  await p.evaluate("delete document.documentElement.dataset.javDesktop");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const [category, labels] of [
    ["Diseñar", ["Herramientas IA", "Motion", "Reproducir prototipo"]],
    ["Documento", ["Nuevo documento", "Historial y versiones", "Compartir snapshot"]],
    ["Vista y edición", ["Deshacer", "Rehacer", "Ocultar paneles", "Ajustar a pantalla"]],
    ["Colaboración", ["Ramas", "Personas", "Plugins"]],
    ["Ajustes", ["Ajustes generales", "Proveedores de imágenes", "Atajos de teclado"]],
  ] as const) {
    await click("[data-jav-more-trigger]"); await textButton(category, "document.querySelector('.jav-popover[data-state=\"open\"]')");
    const text = await p.evaluate<string>(`[...document.querySelectorAll('.jav-popover[data-state="open"]')].map(e=>e.textContent).join(' ')`);
    for (const label of labels) assert.ok(text.includes(label), `Reachable action ${category}/${label}`);
    passed.push(`Reachable actions in ${category}`);
    await key("Escape"); await key("Escape");
    await check("document.activeElement===document.querySelector('[data-jav-more-trigger]')", "Nested Escape returns to stable More trigger");
  }
  await click('[aria-label="Canvas de diseño"]');
  assert.equal(await p.evaluate(NATIVE_EDIT_SCOPE), "document", "Native edit query permits document actions in the editor canvas");
  passed.push("Native edit query permits document actions in the editor canvas");
  await click("[data-jav-more-trigger]");
  await textButton("Documento", "document.querySelector('.jav-popover[data-state=\"open\"]')");
  await textButton("Nuevo documento", "document.querySelector('[role=menu][aria-label=\"Documento\"]')");
  await wait("!!document.querySelector('[data-jav-new-document-dialog][data-state=open] input')");
  for (let i=0;i<12 && !(await p.evaluate<boolean>("document.activeElement?.textContent.trim()==='Cancelar'"));i++) await key("Tab");
  await check("document.activeElement?.textContent.trim()==='Cancelar'", "Keyboard reaches the modal Cancel action");
  assert.equal(await p.evaluate(NATIVE_EDIT_SCOPE), "blocked", "Native edit query blocks document actions from modal Cancel");
  passed.push("Native edit query blocks document actions from modal Cancel");
  await key("Escape");
  await wait("!document.querySelector('[data-jav-new-document-dialog]')");
  await click("[data-jav-more-trigger]");
  await textButton("Colaboración", "document.querySelector('.jav-popover[data-state=\"open\"]')");
  await textButton("Personas", "document.querySelector('[role=menu][aria-label=\"Colaboración\"]')");
  await wait("!!document.querySelector('dialog[open][aria-label=\"Personas\"]')");
  await p.evaluate("document.querySelector('dialog[open] button[aria-label=\"Cerrar personas\"]').focus()");
  assert.equal(await p.evaluate(NATIVE_EDIT_SCOPE), "blocked", "Native edit query blocks document actions from the real People dialog");
  passed.push("Native edit query blocks document actions from the real People dialog");
  await click('dialog[open] button[aria-label="Cerrar personas"]');
  await wait("!document.querySelector('dialog[open][aria-label=\"Personas\"]')");
  await click("#inspector-tab-agent"); await wait("!!document.querySelector('textarea[aria-label=\"Mensaje para el agente\"]')");
  await input('textarea[aria-label="Mensaje para el agente"]', "Borrador conservado al volver a Inicio");
  const beforeHome = await p.evaluate<string>("JSON.stringify(window.__workspaceDoc.doc)");
  await p.evaluate("window.__workspaceOps=[]");
  await home();
  await check("!!document.querySelector('[inert] [data-jav-world]') && !document.querySelector('[data-jav-capture-only]')", "Volver a Inicio conserva el lienzo inerte");
  await key("Escape");
  await wait("!document.querySelector('[data-jav-home]')");
  await check("document.querySelector('textarea[aria-label=\"Mensaje para el agente\"]').value==='Borrador conservado al volver a Inicio'", "Home round trip preserves chat draft");
  assert.equal(await p.evaluate<string>("JSON.stringify(window.__workspaceDoc.doc)"), beforeHome, "Home does not alter project data");
  await check("window.__workspaceOps.length===0", "Home round trip sends no document mutations");
  passed.push("Home does not alter project data");
  await rootNav();
  await check("!!document.querySelector('[data-jav-home]')", "Reload at ROOT returns to workspace Home");
  await textButton("Proyectos", "document.querySelector('[data-jav-home]')");
  await openProject("project-a");
  await wait("!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id==='project-a'");
  await home();
  await textButton("Presentar", timelineScope);
  await wait("!!document.querySelector('[data-jav-presenter]')");
  await key("Escape");
  await wait("!document.querySelector('[data-jav-presenter]')");
  await home();
  const beforeCopy = await session.rpc("listDocuments");
  await textButton("Duplicar", timelineScope);
  await wait("!document.querySelector('[data-jav-home]')&&window.__workspaceDoc.id!=='project-a'");
  const afterCopy = await session.rpc("listDocuments");
  assert.equal(afterCopy.documents.length, beforeCopy.documents.length + 1);
  await check(`window.__workspaceDoc.doc.name==='Proyecto Alfa (copia)'`, "Presentar y duplicar operan sobre la selección confirmada");
  await home();
  const beforeCreate = await session.rpc("listDocuments");
  await click("[data-jav-home] [data-jav-new-document]");
  await wait(`!!document.querySelector('${form}')`);
  await input(`${form} input[aria-label="Nombre del documento"]`, "Proyecto directo");
  await p.evaluate(`window.__realFetch=window.fetch;window.fetch=async (url,o)=>{
    if(url==='/api/rpc'&&o?.body){
      const body=JSON.parse(o.body);
      if(body.method==='getHomePreview'&&body.params.docId==='proyecto-directo')return new Promise(resolve=>window.__releasePreview=resolve);
      if(body.method==='createDocument'){
        const response=await window.__realFetch(url,o);
        await new Promise(resolve=>window.__releaseCreate=resolve);
        return response;
      }
    }
    return window.__realFetch(url,o);
  }`);
  await click(`${form} button[type=submit]`);
  await wait("!!window.__releaseCreate && window.__workspaceDoc.doc.name==='Proyecto directo'");
  await check("!!document.querySelector('[data-jav-home]')", "El snapshot por sí solo no confirma la creación");
  await p.evaluate("window.__releaseCreate()");
  await until(() => p.evaluate<boolean>("!document.querySelector('[data-jav-home]') && !!document.querySelector('[data-jav-world]:not([inert])')"), 1500, 30);
  await check("window.__workspaceDoc.doc.name==='Proyecto directo' && !document.querySelector('[data-project-created], [data-creation-board]')", "El proyecto con plantilla abre directamente, sin esperar la portada ni mostrar el aviso");
  await p.evaluate("window.fetch=window.__realFetch;window.__releasePreview?.(new Response(null, {status: 503}))");
  assert.equal((await session.rpc("listDocuments")).documents.length, beforeCreate.documents.length+1);
  await home();
  for (const reason of ["Escape", "blur"]) {
    const name = "Proyecto cancelado " + reason;
    await click("[data-jav-home] [data-jav-new-document]");
    await wait(`!!document.querySelector('${form}')`);
    await input(`${form} input[aria-label="Nombre del documento"]`, name);
    await holdCreatedDocument(name);
    await click(`${form} button[type=submit]`);
    await wait("!!window.__releaseDocument && !document.querySelector('[data-jav-home] form')");
    if (reason === "Escape") await key("Escape");
    else await p.evaluate("window.dispatchEvent(new Event('blur'))");
    await wait("!!document.querySelector('[data-jav-home] [data-jav-new-document]:enabled')");
    await p.evaluate("window.__releaseDocument()");
    await wait(`window.__workspaceDoc.doc.name===${JSON.stringify(name)}`);
    await check("!!document.querySelector('[data-jav-home]')", reason + " cancela la apertura pendiente sin perder el archivo");
  }
  await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/?view=editor` });
  await wait("!!document.querySelector('[data-jav-world]')&&!document.querySelector('[data-jav-home]')");
  passed.push("Explicit editor route opens directly for editor-only workflows");
  assert.deepEqual(p.errors, []);
  report.ok = true;
} catch (error) {
  report.ok = false;
  report.failure = error instanceof Error ? error.stack : String(error);
  await shot("failure").catch(() => undefined);
  throw error;
} finally {
  report.errors = p.errors;
  await writeFile(resolve(out, "report.json"), JSON.stringify(report, null, 2));
  await session.close();
}
