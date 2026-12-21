/** Sistemas de diseño en la raíz real, con documentos y perfiles desechables. */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { homeKitSource, inspectHomeSystem, parseHomeSystem } from "../src/core/library/homeSystemPlan.ts";
import { libraryUnits } from "../src/core/library/shared.ts";
import { blankDocument, starterDocument } from "../src/core/library/starter.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { FigBuilder, figFile } from "../tests/helpers/figFixtures.ts";
import { startSession, until, sleep } from "./benchmark/harness.ts";

const out = resolve(process.env.JAV_SYSTEM_SHOTS ?? ".factory/sistemas/shots");
await mkdir(out,{recursive:true});
const docs = { ejemplo:starterDocument("Proyecto Jav"), vacio:blankDocument("Vacío") };
const sample = blankDocument("Lumen");
const arc = libraryUnits(homeKitSource("arc").primary)[0]!;
sample.pages = ["Botones y acciones","Formularios","Navegación","Datos y tablas","Overlays","Tarjetas"].map((name,i) => ({
  id:"page-"+i, name, children:[{ id:"unit-"+i, type:"frame", name:"Componente "+i, reusable:true, width:120, height:40,
    children:i===3 ? [{id:"broken",type:"instance",ref:arc.id}] : [] }],
}));
sample.pages.push({id:"demo",name:"Ejemplos",children:[{id:"screen",type:"frame",width:320,height:220}]});
const fig = new FigBuilder();
fig.add(fig.page("Botones"),"SYMBOL",{name:"Aceptar",size:{x:120,y:40}});
const session = await startSession({docs,width:1440,height:900,distDir:process.env.JAV_DIST_DIR});
const p = session.page;
const wait = (expr: string) => until(() => p.evaluate<boolean>(expr),12000,60);
const present = (selector:string) => wait("!!document.querySelector("+JSON.stringify(selector)+")");
const check = async (expr:string, text:string) => {
  assert.equal(await p.evaluate<boolean>(expr),true,text);
  console.log(text);
};
const shot = async (name:string) => {
  await sleep(140);
  await writeFile(resolve(out,name+".png"),Buffer.from((await p.send("Page.captureScreenshot",{format:"png"})).data,"base64"));
};
const compare = async (name:string) => {
  for (const theme of ["dark","light"]) {
    await p.evaluate(`document.body.dataset.javTheme='${theme}'`);
    await shot(name+"-"+theme);
  }
};
const click = async (selector:string) => {
  const pos = await p.evaluate<{x:number;y:number}>(`(()=>{
    const el=document.querySelector('${selector}');if(!el||el.disabled||el.closest('[inert]'))throw Error('Control no disponible: ${selector}');
    el.scrollIntoView({block:'nearest'});
    const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
    if(!el.contains(document.elementFromPoint(x,y)))throw Error('Control cubierto: ${selector}');
    return {x,y}})()`);
  for (const type of ["mousePressed","mouseReleased"]) await p.send("Input.dispatchMouseEvent",{type,...pos,button:"left",clickCount:1});
  await sleep(160);
};
const size = async (width:number,height:number) => {
  await p.send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
  await sleep(120);
};
const escape = async () => {
  for (const type of ["keyDown","keyUp"]) await p.send("Input.dispatchKeyEvent",{type,key:"Escape",code:"Escape",windowsVirtualKeyCode:27});
  await sleep(130);
};
const attach = async (bytes:Uint8Array|string, name:string) => {
  await p.evaluate(`(()=>{const input=document.querySelector('dialog input[type=file]');const data=new DataTransfer();const bytes=Uint8Array.from(atob('${Buffer.from(bytes).toString("base64")}'),ch=>ch.charCodeAt(0));data.items.add(new File([bytes],'${name}'));input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`);
  await sleep(180);
};
const modal = "dialog[open]";
const prepare = async () => {
  await click("[data-system-import]");
  await present("dialog input[type=file]");
};
const submit = "dialog button[type=submit]";
const count = async () => (await session.rpc("listDocuments")).documents.length;
const undo = async () => {
  await present("[data-system-success]");
  await click("[data-system-success] footer button:last-child");
  await wait("!document.querySelector('[data-system-success],[data-home-library]')");
  assert.equal(await count(),2);
};
try {
  await size(1440,900);
  await p.send("Page.addScriptToEvaluateOnNewDocument",{source:`
    const original=window.fetch;window.kits=0;window.renders=0;
    window.fetch=async(url,options)=>{
      if(url==='/api/rpc'&&options?.body){
        const msg=JSON.parse(options.body);
        if(msg.method==='listKits'&&++window.kits===1)await new Promise(resolve=>window.resume=resolve);
        if(msg.method==='getHomePreview'&&msg.params?.kitId)window.renders++;
      }
      return original(url,options);
    };
  `});
  if (session.runtime.kind === "electron") {
    await wait("document.readyState==='complete'&&!!document.querySelector('[data-home-document]')");
    await p.send("Page.reload",{},15000);
  } else await p.send("Page.navigate",{url:"http://127.0.0.1:"+session.port+"/"});
  await present('[data-home-document]');
  const before = await session.rpc("listDocuments");
  const original = await readFile(resolve(session.docsDir,"ejemplo.jav"),"utf8");
  await click('[data-jav-home] button[aria-label="Sistemas de diseño"]');
  await wait("typeof window.resume==='function'");
  await compare("loading");
  await p.evaluate("window.resume()");
  await present("[data-system-tile=folio]");
  await check("document.querySelectorAll('[data-specimen]').length===7&&document.querySelectorAll('[data-specimen^=arc]').length===1&&window.kits===1&&window.renders===0","Siete muestras, un solo Arc, una consulta y cero vistas de lienzo");
  await check("document.querySelector('[data-specimen=jav] small i').getBoundingClientRect().height<=20&&document.querySelector('[data-specimen=shadcn] i').getBoundingClientRect().width===30","Las muestras mantienen sus medidas tras la carga");
  await check("document.querySelector('[data-system-preview=jav]').getBoundingClientRect().y===271&&document.querySelector('[data-system-tile=folio]').getBoundingClientRect().y===619","Coordenadas de las filas del catálogo en Pen");
  await compare("catalog");
  await click("[data-system-filter=complete]");
  await check("document.querySelectorAll('[data-system-tile]').length===3&&!document.querySelector('[data-system-filter=arc]')","Tres kits completos adicionales sin duplicar Arc");
  await click("[data-system-filter=all]");
  await click("[data-system-preview=arc]");
  await present("dialog [role=switch]");
  await compare("drawer");
  const downloadPath = resolve(session.docsDir,"downloads");
  await mkdir(downloadPath);
  await p.send("Page.setDownloadBehavior", { behavior:"allow", downloadPath });
  await click('dialog button[aria-label="Descargar Arc.jav"]');
  const file = await until(() => readFile(resolve(downloadPath,"Arc.jav"),"utf8"),12000);
  const arcDoc = parseHomeSystem(file,"Arc");
  assert.equal(libraryUnits(arcDoc).length,398);
  assert.equal(inspectHomeSystem(arcDoc).groups.find(group => group.disabled)?.count,9);
  assert.equal(await count(),2);
  console.log("Arc.jav descargado con 398 componentes y 9 ejemplos sin crear proyectos");
  await click("dialog [role=switch]");
  await check("document.querySelector('dialog [role=switch]').getAttribute('aria-checked')==='false'","Muestra de Arc interactiva");
  await click("dialog button[draggable=true]");
  await present('dialog [aria-label="Cambiar estado de la muestra"]');
  await click('dialog [aria-label="Cambiar estado de la muestra"]');
  await click("dialog footer button:first-child");
  await present("dialog input[type=checkbox]");
  await check("document.querySelectorAll('dialog input:checked').length===9&&document.querySelector('dialog button[type=submit]').textContent.includes('398')","Duplicar Arc selecciona sus nueve secciones completas");
  await click("dialog input[type=checkbox]");
  await check("document.querySelector('dialog button[type=submit]').textContent.includes('318')","Desmarcar un grupo recalcula el total");
  await size(960,600);
  await shot("compact");
  await check("document.querySelector('dialog footer').getBoundingClientRect().bottom<=innerHeight","Pie de importación visible a 960 × 600");
  await escape();
  await size(1440,900);
  assert.equal(await count(),2);
  assert.equal((await session.rpc("listDocuments")).active,before.active);
  await prepare();
  await attach("incorrecto","roto.jav");
  await present("dialog [role=alert]");
  await click("dialog [aria-pressed]:nth-child(2)");
  await attach(figFile(fig.message(),{fileName:"Librería"}),"ejemplo.fig");
  await present("dialog input[type=checkbox]");
  console.log("El worker de Figma preparó un componente");
  await click("dialog [aria-pressed]:nth-child(3)");
  await click("[data-system-project=ejemplo]");
  await present("dialog input[type=checkbox]");
  await escape();
  for (const mode of ["skip","file","arc"]) {
    await prepare();
    await attach(JSON.stringify(sample),"Lumen.jav");
    await present("dialog input[type=checkbox]");
    await check("document.querySelectorAll('dialog input:disabled[type=checkbox]').length===1","Las pantallas de ejemplo se excluyen");
    if (mode==="arc") await compare("import");
    await click(submit);
    await present("dialog input[value=arc]");
    assert.equal(await count(),2);
    if (mode==="arc") await compare("missing");
    await click("dialog input[value="+mode+"]");
    // En headless el diálogo nativo se cancela antes de que podamos entregar el archivo de prueba.
    if (mode==="file") await p.send("Page.setInterceptFileChooserDialog", { enabled:true });
    await click(submit);
    if (mode==="file") {
      const extra = blankDocument("Origen");
      extra.pages[0]!.children = [{id:arc.id,type:"frame",width:40,height:20,reusable:true}];
      await attach(JSON.stringify(extra),"extra.jav");
      await p.send("Page.setInterceptFileChooserDialog", { enabled:false });
    }
    await present("[data-home-library]");
    await check("document.querySelector('[data-home-library]').textContent.includes('"+(mode==="skip" ? "5" : "7")+" componentes')","Total publicado con "+mode);
    assert.equal(await count(),3);
    if (mode!=="arc") await undo();
  }
  await compare("success");
  await click("[data-system-success] footer button:first-child");
  await wait("!document.querySelector('[data-jav-home]')");
  const result = await session.rpc("listDocuments");
  assert.equal(result.documents.length,4);
  const linked = JSON.parse(await readFile(resolve(session.docsDir,result.active+".jav"),"utf8")) as JavDocument;
  assert.equal(linked.libraries?.length,1);
  assert.equal(await readFile(resolve(session.docsDir,"ejemplo.jav"),"utf8"),original);
  assert.deepEqual(p.errors,[]);
  console.log("Proyecto vinculado, originales intactos y cero errores JS");
} catch (error) {
  console.error(error,p.errors,await p.evaluate(`document.querySelector('${modal}')?.innerText`));
  await shot("failure");
  throw error;
} finally { await session.close(); }
