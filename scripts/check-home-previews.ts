/** Home gallery previews: real read-only renders, bounded loading and browser isolation on private fixtures. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { blankDocument } from "../src/core/library/starter.ts";
import type { JavDocument } from "../src/core/model/types.ts";
import { assertSafePorts } from "./safePorts.ts";
import { freePort, sleep, startSession, until, type Session } from "./benchmark/harness.ts";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i < 0 ? undefined : process.argv[i + 1]; };
const out = resolve(arg("out") ?? ".factory/home-previews");
await mkdir(out, { recursive: true });
const trapPort = await freePort();
assertSafePorts({ previewNetworkTrap: trapPort });
let networkHits = 0;
const trap = createServer((_request, response) => { networkHits++; response.writeHead(204); response.end(); });
await new Promise<void>((resolve, reject) => { trap.once("error", reject); trap.listen(trapPort, "127.0.0.1", resolve); });
const forbiddenUrl = `http://127.0.0.1:${trapPort}/preview-must-not-fetch`;
const docs: Record<string, JavDocument> = {};
for (let i = 0; i < 16; i++) {
  const n = String(i).padStart(2, "0"), doc = blankDocument(`Diseño ${n}`);
  doc.pages[0]!.children = [{ id: `frame-${n}`, type: "frame", name: `Pantalla ${n}`, width: 640, height: 400, fill: i % 2 ? "#153c46" : "#663b31", children: [
    { id: `title-${n}`, type: "text", name: "Título real", text: `Vista real ${n}`, x: 32, y: 32, width: 560, height: 60, fontSize: 36, color: "#ffffff" },
    { id: `block-${n}`, type: "rect", x: 32, y: 140, width: 576, height: 210, fill: i % 2 ? "#73b7bc" : "#ed997d", radius: 12 },
    ...(i === 15 ? [{ id: "remote-image", type: "image" as const, name: "Recurso externo", src: forbiddenUrl, x: 400, y: 200, width: 160, height: 100 }] : []),
  ] }];
  docs[`doc-${n}`] = doc;
}
docs["empty-project"] = blankDocument("Lienzo vacío QA");
docs["error-project"] = blankDocument("Vista con error QA");
let session: Session | undefined;
const report: Record<string, unknown> = { assertions: [] };
const passed = report.assertions as string[];

try {
  session = await startSession({ docs, distDir: arg("dist"), width: 1440, height: 900 });
  const p = session.page;
  const wait = (expression: string) => until(() => p.evaluate<boolean>(expression), 20_000, 60);
  const check = async (expression: string, label: string) => { assert.equal(await p.evaluate<boolean>(expression), true, label); passed.push(label); };
  const shot = async (name: string) => { await sleep(250); await writeFile(join(out, `${name}.png`), Buffer.from((await p.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
  const click = async (selector: string) => {
    const point = await p.evaluate<{ x: number; y: number }>(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||e.closest('[inert]'))throw Error('Control no disponible');e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;if(!r.width||!r.height||!e.contains(document.elementFromPoint(x,y)))throw Error('Control cubierto');return{x,y}})()`);
    for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    await sleep(160);
  };
  const search = async (value: string) => {
    await p.evaluate(`(()=>{const e=document.querySelector('[data-jav-home] input[aria-label="Buscar documentos"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    await sleep(150);
  };
  await session.rpc("openDocument", { id: "doc-00" });
  const before = new Map(await Promise.all(Object.keys(docs).map(async id => [id, await readFile(join(session!.docsDir, `${id}.jav`), "utf8")] as const)));
  await p.send("Page.addScriptToEvaluateOnNewDocument", { source: `(()=>{
    const original=window.fetch;window.__previewRequests=[];window.__previewActive=0;window.__previewMaxActive=0;window.__previewMessages=0;
    addEventListener('message',e=>{if(e.data==='qa-preview-escape')window.__previewMessages++});
    window.fetch=async(...args)=>{let body;try{body=JSON.parse(args[1]?.body||'null')}catch{}if(body?.method!=='getHomePreview')return original(...args);
      window.__previewRequests.push(body.params);window.__previewActive++;window.__previewMaxActive=Math.max(window.__previewMaxActive,window.__previewActive);let counted=true;
      const signal=args[1]?.signal;const finish=()=>{if(counted){counted=false;window.__previewActive--}};signal?.addEventListener('abort',finish,{once:true});
      try{await new Promise((resolve,reject)=>{const signal=args[1]?.signal;const abort=()=>{clearTimeout(timer);reject(signal.reason)};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve()},120);if(signal?.aborted)abort();else signal?.addEventListener('abort',abort,{once:true});});
        if(body.params.docId==='error-project')return Response.json({ok:false,error:'Preview indisponible por fixture'},{status:503});return await original(...args);
      }finally{signal?.removeEventListener('abort',finish);finish()}
    };
  })();` });
  await p.send("Page.navigate", { url: `http://127.0.0.1:${session.port}/` });
  await wait("!!document.querySelector('[data-jav-home] [data-home-preview]')");
  await wait("!!document.querySelector('[data-home-preview] iframe[data-preview-loaded=true]')");
  await shot("gallery-dark");
  await check("JSON.parse(localStorage.getItem('jav.recentDocuments')||'[]').length===0", "Preview loading does not invent recent visits");
  await click('[data-jav-home] button[aria-label="Proyectos"]');
  await wait("document.querySelectorAll('[data-home-document]').length===18");
  await sleep(600);
  const initialRequests = await p.evaluate<{ docId?: string; kitId?: string }[]>("window.__previewRequests");
  assert.ok(new Set(initialRequests.map(item => item.docId).filter(Boolean)).size < Object.keys(docs).length, "Offscreen gallery previews stay deferred");
  passed.push("Offscreen gallery previews stay deferred");
  await check("window.__previewMaxActive<=2", "At most two preview requests run concurrently");
  await p.evaluate("document.querySelector('[data-home-document=\"doc-15\"]').scrollIntoView({block:'center'})");
  await wait("!!document.querySelector('[data-home-preview=\"doc-15\"] iframe[data-preview-loaded=true]')&&!document.querySelector('[data-home-preview=\"doc-00\"] iframe')");
  await check("document.querySelectorAll('[data-jav-home] iframe').length<12", "Scrolling releases departed previews instead of retaining every iframe");

  await search("Diseño 00");
  await wait("!!document.querySelector('[data-home-preview=\"doc-00\"] iframe[data-preview-loaded=true]')");
  await check(`(()=>{const f=document.querySelector('[data-home-preview="doc-00"] iframe');return f.srcdoc.includes('Vista real 00')&&f.getAttribute('sandbox')===''&&f.tabIndex===-1&&f.inert&&f.getAttribute('aria-hidden')==='true'&&getComputedStyle(f).pointerEvents==='none'&&f.contentDocument===null})()`, "Actual source frame renders in an opaque, inert, non-focusable preview");
  await check(`(()=>{const host=document.querySelector('[data-home-preview="doc-00"]'),frame=host.querySelector('iframe'),a=host.getBoundingClientRect(),b=frame.getBoundingClientRect();return Math.abs(a.height-b.height)<1&&Math.abs(a.width-b.width)<1})()`, "Scaled preview viewport fills the allocated gallery surface");
  await check(`(()=>{const html=document.querySelector('[data-home-preview="doc-00"] iframe').srcdoc;return /default-src ['"]?none/.test(html)&&/img-src data:/.test(html)&&/font-src data:/.test(html)&&(!/connect-src/.test(html)||/connect-src ['"]?none/.test(html))&&!html.toLowerCase().includes('<script')})()`, "Preview source declares no scripts or network capabilities");
  const active = await session.rpc("listDocuments");
  assert.equal(active.active, "doc-00", "Rendering previews never activates another document");
  passed.push("Rendering previews never activates another document");
  await assert.rejects(session.rpc("getHomePreview", { docId: "doc-00", HOME_PREVIEW_EDITOR: true }), "A JSON flag cannot grant the editor-only preview capability");
  passed.push("A JSON flag cannot grant the editor-only preview capability");
  await shot("real-frame-preview");

  // Check actual browser enforcement using the same iframe policy, not a relaxed test surrogate.
  await p.evaluate(`(()=>{const f=document.querySelector('[data-home-preview="doc-00"] iframe');window.__originalPreview=f.srcdoc;const policy=f.srcdoc.match(/<meta[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i)?.[0];if(!policy)throw Error('Missing CSP meta');f.srcdoc='<!doctype html><html><head>'+policy+'</head><body><script>parent.postMessage("qa-preview-escape","*")</script><img src="'+${JSON.stringify(forbiddenUrl)}+'"></body></html>'})()`);
  await sleep(500);
  await check("window.__previewMessages===0", "Sandbox prevents injected preview script execution");
  assert.equal(networkHits, 0, "CSP prevents preview network loads");
  passed.push("CSP prevents preview network loads");
  await p.evaluate("document.querySelector('[data-home-preview=\"doc-00\"] iframe').srcdoc=window.__originalPreview");
  await p.evaluate(`(()=>{const raw=JSON.parse(localStorage.getItem('jav.editorPrefs')||'{}');localStorage.setItem('jav.editorPrefs',JSON.stringify({...raw,theme:'light',motion:'reduce'}));dispatchEvent(new StorageEvent('storage',{key:'jav.editorPrefs'}))})()`);
  await wait("document.body.dataset.javTheme==='light'&&document.body.dataset.javMotion==='reduce'");
  await check("document.querySelector('[data-home-preview=\"doc-00\"] iframe').srcdoc===window.__originalPreview", "Chrome theme and reduced motion preserve the source design preview");
  await shot("real-frame-light");
  await p.evaluate(`(()=>{const raw=JSON.parse(localStorage.getItem('jav.editorPrefs')||'{}');localStorage.setItem('jav.editorPrefs',JSON.stringify({...raw,theme:'dark',motion:'system'}));dispatchEvent(new StorageEvent('storage',{key:'jav.editorPrefs'}))})()`);

  await search("Diseño 15");
  await wait("!!document.querySelector('[data-home-preview=\"doc-15\"] iframe[data-preview-loaded=true]')");
  await check(`(()=>{const e=document.querySelector('[data-home-preview="doc-15"]');const f=e?.querySelector('iframe');return !!f&&!f.srcdoc.includes(${JSON.stringify(forbiddenUrl)})})()`, "External image URLs are omitted from real project preview HTML");
  assert.equal(networkHits, 0);
  await search("Lienzo vacío QA");
  await wait("document.querySelector('[data-home-preview=\"empty-project\"]')?.getAttribute('data-preview-status')==='empty'");
  await check("document.querySelector('[data-home-preview=\"empty-project\"]').textContent.includes('Lienzo vacío')&&!document.querySelector('[data-home-preview=\"empty-project\"] iframe')", "Empty documents show an honest blank-canvas state");
  await shot("blank-preview");
  await search("Vista con error QA");
  await wait("document.querySelector('[data-home-preview=\"error-project\"]')?.getAttribute('data-preview-status')==='error'");
  await check("document.querySelector('[data-home-preview=\"error-project\"]').textContent.includes('no disponible')", "Preview failure is distinct from an empty document");
  await shot("error-preview");

  await click('[data-jav-home] button[aria-label="Sistemas de diseño"]');
  await wait("!!document.querySelector('[data-home-kit=\"jav\"]')&&!!document.querySelector('[data-jav-home] details')");
  await p.evaluate("document.querySelector('[data-home-kit=\"jav\"]').scrollIntoView({block:'center'})");
  await wait("!!document.querySelector('[data-home-preview=\"jav\"] iframe[data-preview-loaded=true]')");
  await check(`(()=>{const visible=[...document.querySelectorAll('ul[aria-label="Kits de diseño disponibles"] [data-home-kit]')].map(e=>e.getAttribute('data-home-kit'));return !document.querySelector('[data-jav-home] details').open&&window.__previewRequests.filter(r=>r.kitId).every(r=>visible.includes(r.kitId))})()`, "Collapsed additional systems do not eagerly fetch kit previews");
  await shot("systems-previews");
  const hiddenKit = await p.evaluate<string>("document.querySelector('[data-jav-home] details [data-home-kit]').getAttribute('data-home-kit')");
  await click('[data-jav-home] details > summary');
  await p.evaluate(`document.querySelector('[data-home-kit=${JSON.stringify(hiddenKit)}]').scrollIntoView({block:'center'})`);
  await wait(`window.__previewRequests.some(r=>r.kitId===${JSON.stringify(hiddenKit)})`);
  passed.push("An additional kit preview is requested after disclosure and scrolling into view");
  await check("window.__previewMaxActive<=2", "Kit and document preview work share the two-request budget");
  const afterSystems = await session.rpc("listDocuments");
  assert.equal(afterSystems.documents.length, Object.keys(docs).length);
  assert.equal(afterSystems.active, "doc-00");
  passed.push("Kit previews create no documents and preserve the active project");

  for (const [id, source] of before) assert.equal(await readFile(join(session.docsDir, `${id}.jav`), "utf8"), source, `Preview leaves ${id} bytes unchanged`);
  passed.push("All source files remain byte-identical after preview generation");
  await check("document.querySelector('[data-jav-home] main').scrollTop>0", "Systems fixture reaches a scrolled position before changing section");
  await click('[data-jav-home] button[aria-label="Proyectos"]');
  await check("document.querySelector('[data-jav-home] main').scrollTop===0", "Changing workspace sections does not inherit another section's scroll position");
  await search("");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 600, deviceScaleFactor: 1, mobile: false });
  await check("[...document.querySelectorAll('[data-jav-home] [data-home-document]')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1})", "Project actions fit a 960px workspace");
  await shot("gallery-960");
  await p.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await search("Diseño 00");
  await wait("!!document.querySelector('[data-home-preview=\"doc-00\"] iframe[data-preview-loaded=true]')");
  const thumbnailPoint = await p.evaluate<{ x: number; y: number }>(`(()=>{const preview=document.querySelector('[data-home-preview="doc-00"]');preview.scrollIntoView({block:'center'});const r=preview.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;const hit=document.elementFromPoint(x,y);if(hit?.closest('[data-home-document]')?.getAttribute('data-home-document')!=='doc-00')throw Error('Thumbnail does not reach the project action');return{x,y}})()`);
  for (const type of ["mousePressed", "mouseReleased"]) await p.send("Input.dispatchMouseEvent", { type, ...thumbnailPoint, button: "left", clickCount: 1 });
  await wait("!document.querySelector('[data-jav-home]')");
  passed.push("Pointer activation crosses the preview surface and opens the project");
  report.requests = await p.evaluate("window.__previewRequests");
  report.maxConcurrent = await p.evaluate("window.__previewMaxActive");
  report.networkHits = networkHits;
  report.ok = true;
  assert.deepEqual(p.errors, []);
} catch (error) {
  report.ok = false;
  report.failure = error instanceof Error ? error.stack : String(error);
  if (session) await writeFile(join(out, "failure.png"), Buffer.from((await session.page.send("Page.captureScreenshot", { format: "png" })).data, "base64")).catch(() => undefined);
  throw error;
} finally {
  report.errors = session?.page.errors ?? [];
  await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2));
  await session?.close();
  await new Promise<void>((resolve, reject) => trap.close(error => error ? reject(error) : resolve()));
}
