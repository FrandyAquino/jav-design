import { registryFontCss } from './runtimeResources.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createCdp, isDirectIframeTarget, type CdpClient, type CdpParams } from '../web/cdp.ts';
import { findChrome, launchChrome, type ChromeProcess } from '../web/chrome.ts';
import { extractExpression } from '../web/extract.ts';
import { parseWebTree, type WebTree } from '../../core/web/webTree.ts';
import type { RegistryCompiled } from './compiler.ts';

const exec=promisify(execFile);
const record=(v:unknown):CdpParams=>v&&typeof v==='object'&&!Array.isArray(v)?v as CdpParams:{};
const frame=(v:CdpParams)=>String(record(record(v.frameTree).frame).id??'');
const escape=(s:string)=>s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
export interface RegistryTokenUse { token:string; property:'fill'|'color'; text:string; x:number;y:number;w:number;h:number;value:string }
export interface RegistryRendered { tree:WebTree; preview:string; tokenUses:RegistryTokenUse[]; tokenValues:Record<string,string>; blocked:number;fontWarnings:string[]; clipped:boolean; slots:{x:number;y:number;w:number;h:number;text:string}[] }
export interface RegistryRenderOptions { signal:AbortSignal; chromePath?:string;tmpRoot?:string;width?:number;height?:number;theme?:'light'|'dark';exportName:string;props:Record<string,unknown>;tokens?:string[]; slotChildren?:boolean; assets?:Record<string,string> }

/** Proceso por muestra. El watchdog limita RSS agregado observado; no es una cuota dura del SO. */
export async function renderRegistry(compiled:RegistryCompiled,trusted:string,options:RegistryRenderOptions):Promise<RegistryRendered>{
 const size={width:options.width??640,height:options.height??480};
 if(Object.values(size).some(n=>!Number.isInteger(n)||n<1||n>1920))throw Error('Registry: tamaño de muestra inválido');
 const signal=options.signal;signal.throwIfAborted();
 const chromePath=options.chromePath??findChrome(process.env,process.platform);if(!chromePath)throw Error('Registry: Chrome no está disponible');
 let launching:Promise<ChromeProcess>|undefined;let chrome:ChromeProcess|undefined,cdp:CdpClient|undefined;let stopped=false;let cleanup:Promise<void>|undefined;let resourceTimer:ReturnType<typeof setInterval>|undefined;
 let rejectStop!:(reason:Error)=>void;const stopPromise=new Promise<never>((_,reject)=>{rejectStop=reject;});void stopPromise.catch(()=>{});
 const stop=()=>{if(stopped)return;stopped=true;rejectStop(Error('Registry: muestra cancelada o excedió los recursos permitidos'));cdp?.close();};
 const timer=setTimeout(stop,20000);signal.addEventListener('abort',stop,{once:true});
 const run=async():Promise<RegistryRendered>=>{
  launching=launchChrome({chromePath,size,tmpRoot:options.tmpRoot});chrome=await launching;if(stopped){await chrome.kill();throw Error('Registry: cancelado');}
  cdp=createCdp(chrome.input,chrome.output,{onFatal:stop});const client=cdp;
  void chrome.exited.then(stop);
  if(process.platform==='darwin'||process.platform==='linux'){
   let checking=false;
   resourceTimer=setInterval(()=>{if(checking||stopped)return;checking=true;void exec('/bin/ps',['-axo','pid=,ppid=,rss='],{timeout:1000,maxBuffer:1024*1024,env:{PATH:'/usr/bin:/bin'}}).then(({stdout})=>{
    const rows=stdout.trim().split('\n').map(line=>line.trim().split(/\s+/).map(Number));const descendants=new Set([chrome!.child.pid]);let changed=true;while(changed){changed=false;for(const [pid,ppid]of rows)if(descendants.has(ppid)&&!descendants.has(pid)){descendants.add(pid);changed=true;}}
    const rss=rows.reduce((sum,[pid,,kb])=>sum+(descendants.has(pid)?kb:0),0);if(rss>1536*1024||descendants.size>24)stop();
   }).catch(stop).finally(()=>{checking=false;});},250);
  }else throw Error('Registry: vigilancia de recursos no disponible en esta plataforma');
  const context=await client.send('Target.createBrowserContext',{disposeOnDetach:true});
  await client.send('Browser.setDownloadBehavior',{behavior:'deny',browserContextId:context.browserContextId});
  const target=await client.send('Target.createTarget',{url:'about:blank',browserContextId:context.browserContextId});
  const attached=await client.send('Target.attachToTarget',{targetId:target.targetId,flatten:true});const session=String(attached.sessionId);
  const send=(method:string,params:CdpParams={})=>client.send(method,params,session);
  let blocked=0;client.on('Fetch.requestPaused',(p,s)=>{blocked++;void client.send('Fetch.failRequest',{requestId:p.requestId,errorReason:'BlockedByClient'},s).catch(stop);});
  await send('Page.enable');
  // Commit a local document before attaching an opaque iframe: Chromium can crash on the initial about:blank SiteInstance.
  await send('Page.navigate',{url:'data:text/html,%3C!doctype%20html%3E%3Ctitle%3EJav%20isolated%20runtime%3C/title%3E'});
  await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});await send('Emulation.setDeviceMetricsOverride',{...size,deviceScaleFactor:1,mobile:false});
  const parentFrame=frame(await send('Page.getFrameTree'));
  const childHtml=`<html class="${options.theme==='dark'?'dark':''}"><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';script-src 'none';style-src 'unsafe-inline';img-src data:;font-src data:;connect-src 'none';frame-src 'none';object-src 'none';form-action 'none';base-uri 'none'"></head><body style="margin:0"><div id="root" style="display:flow-root;min-width:1px;min-height:1px"></div></body></html>`;
  await send('Page.setDocumentContent',{frameId:parentFrame,html:`<html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none';frame-src about:;img-src data:;font-src data:;style-src 'unsafe-inline';form-action 'none';base-uri 'none'"></head><body style="margin:0;overflow:hidden"><iframe sandbox="allow-scripts" style="border:0;width:${size.width}px;height:${size.height}px;display:block" srcdoc="${escape(childHtml)}"></iframe></body></html>`});
  let childTarget:CdpParams|undefined;
  while(!childTarget){if(stopped)throw Error('Registry: cancelado');const targets=await client.send('Target.getTargets');childTarget=(targets.targetInfos as CdpParams[]).find(t => isDirectIframeTarget(t, context.browserContextId, target.targetId, parentFrame));if(!childTarget)await new Promise(r=>setTimeout(r,10));}
  const child=await client.send('Target.attachToTarget',{targetId:childTarget.targetId,flatten:true});const childSession=String(child.sessionId);
  const childSend=(method:string,params:CdpParams={})=>client.send(method,params,childSession);
  await childSend('Page.enable');await childSend('Runtime.enable');await childSend('Fetch.enable',{patterns:[{urlPattern:'*'}]});
  const childFrame=frame(await childSend('Page.getFrameTree'));
  const codeWorld=await childSend('Page.createIsolatedWorld',{frameId:childFrame,worldName:'jav-registry-code',grantUniveralAccess:false});
  const extractionWorld=await childSend('Page.createIsolatedWorld',{frameId:childFrame,worldName:'jav-registry-extract',grantUniveralAccess:false});
  client.on('Page.frameRequestedNavigation',stop);client.on('Page.frameNavigated',stop);
  const baseline=await client.send('Target.getTargets');const targets=new Set((baseline.targetInfos as CdpParams[]).map(t=>t.targetId));
  client.on('Target.targetCreated',p=>{const info=record(p.targetInfo);if(info.browserContextId===context.browserContextId&&!targets.has(info.targetId))stop();});await client.send('Target.setDiscoverTargets',{discover:true});
  const evaluate=async(expression:string,world:unknown)=>{const result=await childSend('Runtime.evaluate',{expression,contextId:world,returnByValue:true,awaitPromise:true,timeout:7500});if(result.exceptionDetails)throw Error('Registry: la muestra no pudo renderizarse');return record(result.result).value;};
  const code=codeWorld.executionContextId, extraction=extractionWorld.executionContextId;
  const fontCss = await registryFontCss();
  await evaluate(`{const style=document.createElement('style');style.textContent=${JSON.stringify(fontCss+'\n'+compiled.css+'\n*,::before,::after{animation-play-state:paused!important;transition:none!important;caret-color:transparent!important}')} ;document.head.appendChild(style);}`,extraction);
  await evaluate(`${trusted}\nMath.random=()=>0.5;Date.now=()=>0;\n${compiled.js}`,code);
  await evaluate(`globalThis.__JAV_RENDER_ERROR__=false;globalThis.__JAV_ROOT__=__JAV_DOM__.createRoot(document.getElementById('root'),{onUncaughtError:()=>{globalThis.__JAV_RENDER_ERROR__=true}});const javProps=${JSON.stringify(options.props)};${options.slotChildren?`javProps.children=__JAV_REACT__.createElement('span',{'data-jav-registry-slot':'children'},javProps.children??'Contenido');`:''}__JAV_ROOT__.render(__JAV_REACT__.createElement(__JAV_MODULE__[${JSON.stringify(options.exportName)}],javProps));`,code);
  // El reloj y medición pertenecen al mundo limpio; un componente no puede reemplazarlos.
  await evaluate('document.fonts.load("16px Inter").then(()=>document.fonts.ready).then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))',extraction);
  if(await evaluate('globalThis.__JAV_RENDER_ERROR__===true',code))throw Error('Registry: falló el componente');
  if(options.assets&&Object.keys(options.assets).length){
   await evaluate(`(async()=>{const assets=${JSON.stringify(options.assets)};for(const el of document.querySelectorAll('*')){if(el instanceof HTMLImageElement&&assets[el.src])el.src=assets[el.src];const bg=getComputedStyle(el).backgroundImage;if(bg&&bg!=='none'){let next=bg;for(const [url,data]of Object.entries(assets))next=next.replaceAll(url,data);if(next!==bg)el.style.backgroundImage=next;}}await Promise.all([...document.images].map(i=>i.decode().catch(()=>{})));})()`,extraction);
  }
  const selector=await evaluate(`(()=>{const r=document.querySelector('#root');return r.children.length===1&&[...r.childNodes].every(n=>n.nodeType===1||!n.textContent.trim())?'#root > :first-child':'#root'})()`,extraction) as string;
  const slots=await evaluate(`(()=>{const root=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [...document.querySelectorAll('[data-jav-registry-slot="children"]')].slice(0,2).map(el=>{const b=el.getBoundingClientRect();return{x:b.x-root.x,y:b.y-root.y,w:b.width,h:b.height,text:el.textContent??''}})})()`,extraction) as {x:number;y:number;w:number;h:number;text:string}[];
  const raw=await evaluate(extractExpression(selector),extraction);if(typeof raw!=='string'||raw.length>8*1024*1024)throw Error('Registry: extracción excesiva');
  const tree=parseWebTree(JSON.parse(raw));
  const tokenData=await evaluate(`(()=>{const names=${JSON.stringify(options.tokens??[])};const root=document.querySelector(${JSON.stringify(selector)});const box=root.getBoundingClientRect();const values={};for(const token of names){const probe=document.createElement('span');probe.style.color='var(--'+token+')';root.appendChild(probe);values[token]=getComputedStyle(probe).color;probe.remove();}const uses=[];for(const el of [root,...root.querySelectorAll('*')]){const b=el.getBoundingClientRect(),s=getComputedStyle(el);for(const token of names){for(const [prefix,property,css] of [['bg-','fill','backgroundColor'],['text-','color','color']]){if(el.classList.contains(prefix+token)||el.style[css]==='var(--'+token+')')uses.push({token,property,text:el.textContent??'',x:b.x-box.x,y:b.y-box.y,w:b.width,h:b.height,value:s[css]});}}if(uses.length>2000)throw Error('tokens');}return {uses,values};})()`,extraction) as {uses:RegistryTokenUse[];values:Record<string,string>};
  const bounds=await evaluate(`(()=>{const b=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:b.x,y:b.y,width:b.width,height:b.height}})()`,extraction) as {x:number;y:number;width:number;height:number};
  const clipped=bounds.x<0||bounds.y<0||bounds.x+bounds.width>size.width||bounds.y+bounds.height>size.height;
  const clip={x:Math.min(size.width,Math.max(0,bounds.x)),y:Math.min(size.height,Math.max(0,bounds.y)),width:Math.max(1,Math.min(size.width,bounds.width)),height:Math.max(1,Math.min(size.height,bounds.height)),scale:1};
  const fontWarnings = await evaluate(`(()=>{const families=new Set();for(const el of document.querySelectorAll('#root, #root *')){if(!el.textContent?.trim())continue;const family=getComputedStyle(el).fontFamily.split(',')[0].replace(/^["']|["']$/g,'').trim();if(family!=='Inter'&&family!=='Inter Variable')families.add(family);}return families.size?['La muestra usa fuentes no incorporadas; el resultado tipográfico puede diferir.']:[];})()`, extraction) as string[];
  const shot=await send('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip});const data=typeof shot.data==='string'?shot.data:'';if(!data||data.length>4*1024*1024)throw Error('Registry: captura excesiva');
  return{tree,preview:'data:image/png;base64,'+data,tokenUses:tokenData.uses,tokenValues:tokenData.values,blocked,fontWarnings,clipped,slots};
 };
 try{return await Promise.race([run(),stopPromise]);}
 finally{stop();clearTimeout(timer);clearInterval(resourceTimer);signal.removeEventListener('abort',stop);cdp?.close();const owned=chrome??await launching?.catch(()=>undefined);cleanup??=owned?.kill();await cleanup;}
}
