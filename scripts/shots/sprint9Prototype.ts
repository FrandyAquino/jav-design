/** Isolated Sprint 9 fixtures. Run only through ui-shots --blank-docs; no user documents/providers. */
import { clickHeaderAction } from "./headerActions.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./page.ts";
import type { S8Ctx, S8State } from "./sprint8Present.ts";
const PLAYER = '[aria-label="Reproducir prototipo"]';
const ACTIVE = `${PLAYER} [data-active="true"]`;
export function statesSprint9Prototype(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs, notes } = ctx;
  async function seed(p: Page): Promise<string> {
    const { id } = await rpc<{ id: string }>("createDocument", { name: "S9 Prototipo aislado", template: "blank" });
    await rpc("batch", { docId: id, ops: [
      { op: "insert", node: { id: "proto-a", name: "Inicio", type: "frame", width: 800, height: 600, fill: "#eff6ff", children: [
        { id: "proto-title", type: "text", x: 40, y: 30, text: "Inicio · clic en fondo para navegar", fontSize: 26 },
        { id: "proto-open", name: "Abrir overlay", type: "frame", x: 40, y: 140, width: 240, height: 80, fill: "#60a5fa", prototype: [{ trigger: "click", action: "overlay", targetId: "proto-c" }], children: [{ type: "text", text: "Abrir overlay", x: 24, y: 24 }] },
      ] } },
      { op: "insert", node: { id: "proto-b", name: "Destino", type: "frame", x: 900, width: 800, height: 600, fill: "#dcfce7", prototype: [{ trigger: "afterDelay", action: "navigate", targetId: "proto-a", delayMs: 1500 }], children: [
        { id: "proto-hover", type: "frame", x: 40, y: 40, width: 250, height: 120, fill: "#86efac", prototype: [{ trigger: "hover", action: "overlay", targetId: "proto-c" }], children: [{ type: "text", text: "Hover abre overlay", x: 15, y: 40 }] },
      ] } },
      { op: "insert", node: { id: "proto-c", name: "Overlay", type: "frame", x: 1800, width: 420, height: 240, fill: "#fef3c7", prototype: [{ trigger: "click", action: "back" }], children: [{ type: "text", text: "Overlay · clic para volver", x: 30, y: 70, fontSize: 22 }] } },
    ] });
    await p.reload(); await p.wait(400); await p.eval(ctx.watchOps); return id;
  }
  const active = (p: Page, id: string) => p.eval<boolean>(`!!document.querySelector(${JSON.stringify(`${ACTIVE} [data-jav-id="${id}"]`)})`);
  async function setSelect(p: Page, label: string, value: string) {
    await p.eval(`(()=>{const e=document.querySelector('select[aria-label="${label}"]');e.value=${JSON.stringify(value)};e.dispatchEvent(new Event('change',{bubbles:true}));})()`);
    await p.wait(80);
  }
  async function openInspector(p: Page) {
    await p.eval(`(()=>{const button=[...document.querySelectorAll('aside[aria-label="Panel derecho"] button[aria-expanded]')].find(b=>b.textContent.trim()==='Prototipo');if(!button)throw Error('No apareció la sección Prototipo');button.dataset.prototypeDisclosure='';})()`);
    await p.click('[data-prototype-disclosure]');
  }
  return {
    "prototype-draft-conflict": {
      about: "Un borrador antiguo no sobrescribe un enlace cambiado por otro agente",
      timeout: 60000,
      run: async (p) => {
        const name = "prototype-draft-conflict", id = await seed(p);
        await p.tab("Diseño"); await p.click('[data-layer-id="proto-open"]'); await openInspector(p); await p.wait(350);
        await p.clickText("Clic → Overlay");
        const links = [{ trigger: "hover", action: "navigate", targetId: "proto-b" }];
        await rpc("setPrototypeLinks", { docId: id, id: "proto-open", links, agent: "Otro agente" });
        await p.wait(200); await ctx.takeOps(p);
        await p.clickText("Guardar enlace"); await p.wait(200);
        const result = await rpc<{ nodes: { links: unknown[] }[] }>("getPrototypeLinks", { docId: id, id: "proto-open" });
        expect(name, JSON.stringify(result.nodes[0]?.links) === JSON.stringify(links), "conserva el cambio concurrente");
        expect(name, (await ctx.takeOps(p)).length === 0, "guardar borrador obsoleto no emite ops");
        expect(name, await p.eval<boolean>(`document.body.textContent.includes('Los enlaces cambiaron mientras editabas') && !!document.querySelector('select[aria-label="Evento del prototipo"]')`), "avisa y conserva el borrador");
        await shotAs(p, "prototype-draft-conflict");
      },
    },
    "prototype-editor-player": {
      about: "Crear enlace UI a 320 px, click/hover/delay/overlay/back, teclado, reinicio y cero ops al jugar",
      timeout: 90000,
      run: async (p) => {
        const name = "prototype-editor-player", id = await seed(p);
        await p.tab("Diseño"); await p.click('[data-layer-id="proto-a"]'); await openInspector(p); await p.wait(350);
        await p.clickText("Añadir enlace"); await setSelect(p, "Acción del prototipo", "navigate"); await setSelect(p, "Destino del prototipo", "proto-b");
        await p.eval(`document.querySelector('[role="separator"][aria-label="Ancho del panel derecho"]').focus()`);
        await p.key("Home", "Home", 36); await p.wait(120);
        await p.eval(`document.querySelector('select[aria-label="Destino del prototipo"]').scrollIntoView({block:'center'})`);
        expect(name, await p.eval<boolean>(`(()=>{const a=document.querySelector('select[aria-label="Destino del prototipo"]'),panel=document.querySelector('aside[aria-label="Panel derecho"]');return !!a&&Math.round(panel.getBoundingClientRect().width)===330&&a.getBoundingClientRect().right<=panel.getBoundingClientRect().right;})()`), "selector cabe dentro del panel");
        await shotAs(p, "prototype-inspector-draft");
        await p.clickText("Guardar enlace"); await p.wait(350);
        const read = await rpc<{ nodes: { links: { targetId: string }[] }[] }>("getPrototypeLinks", { docId: id, id: "proto-a" });
        expect(name, read.nodes[0]?.links[0]?.targetId === "proto-b", "UI confirma enlace real por WS/batch");
        await ctx.takeOps(p);
        const before = JSON.stringify(await rpc("getNodes", { docId: id, ids: ["proto-a", "proto-b", "proto-c"], depth: 8 }));
        await clickHeaderAction(p, "Diseñar", "Reproducir prototipo"); await p.wait(400);
        expect(name, await active(p, "proto-a"), "inicio desde seleccionado");
        await p.click(`${ACTIVE} [data-jav-id="proto-open"]`); await p.wait(100);
        expect(name, await active(p, "proto-c"), "hijo click prevalece; overlay activo"); await shotAs(p, "prototype-overlay");
        await p.key("Enter", "Enter", 13); await p.wait(100);
        expect(name, await active(p, "proto-a"), "hotspot por teclado vuelve al estado previo");
        await p.click(`${ACTIVE} [data-jav-id="proto-a"]`); await p.wait(100);
        expect(name, await active(p, "proto-b"), "navigate por clic");
        await p.hover(`${ACTIVE} [data-jav-id="proto-hover"]`); await p.wait(100);
        expect(name, await active(p, "proto-c"), "entrada hover abre overlay");
        await p.wait(1700); expect(name, await active(p, "proto-c"), "delay de base inactiva cancelado");
        await p.clickText("Reiniciar"); await p.move(2, 2); await p.wait(100);
        await p.click(`${ACTIVE} [data-jav-id="proto-a"]`); await p.move(2, 2); await p.wait(1700);
        expect(name, await active(p, "proto-a"), "delay navega tras entrada");
        await p.clickText("Salir");
        expect(name, (await ctx.takeOps(p)).length === 0, "reproducción no emite ops");
        expect(name, before === JSON.stringify(await rpc("getNodes", { docId: id, ids: ["proto-a", "proto-b", "proto-c"], depth: 8 })), "documento sin mutaciones");
        notes[name] = "Fixture temporal; fullscreen y aceptación independiente quedan al padre.";
      },
    },
    "prototype-invalidation": {
      about: "Cambio de revisión/documento cancela sesión/timers; rechazo fullscreen simulado y foco/cámara/selección conservados",
      timeout: 60000,
      run: async (p) => {
        const name = "prototype-invalidation", id = await seed(p);
        await rpc("setPrototypeLinks", { docId: id, id: "proto-a", links: [{ trigger: "click", action: "navigate", targetId: "proto-b" }] });
        await p.wait(200); await ctx.takeOps(p);
        const camera = await p.eval<string>(`document.querySelector('[data-jav-world]').style.transform`);
        const selection = JSON.stringify((await rpc<{ selection: string[] }>("getState", { docId: id })).selection);
        await clickHeaderAction(p, "Diseñar", "Reproducir prototipo"); await p.wait(250);
        await p.eval(`document.querySelector(${JSON.stringify(PLAYER)}).requestFullscreen=()=>Promise.reject(new Error('fixture: fullscreen denied'))`);
        await p.clickText("Pantalla completa"); await p.wait(100);
        expect(name, await p.eval<boolean>(`document.querySelector(${JSON.stringify(PLAYER)})?.textContent.includes('Pantalla completa no disponible')`), "rechazo fullscreen mantiene reproductor y aviso/reintento");
        await shotAs(p, "prototype-fullscreen-rejection-simulated");
        await p.clickText("Salir");
        expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute('aria-label')==='Más acciones'`), "restaura foco");
        expect(name, camera === await p.eval<string>(`document.querySelector('[data-jav-world]').style.transform`), "cámara conservada");
        expect(name, selection === JSON.stringify((await rpc<{ selection: string[] }>("getState", { docId: id })).selection), "selección conservada");
        await clickHeaderAction(p, "Diseñar", "Reproducir prototipo"); await p.wait(200);
        await p.click(`${ACTIVE} [data-jav-id="proto-a"]`); await p.move(2, 2);
        await rpc("batch", { docId: id, ops: [{ op: "update", id: "proto-title", props: { text: "Revisión nueva" } }] });
        await p.wait(1700);
        expect(name, !await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(PLAYER)})`), "revisión cierra sesión y timer pendiente");
        await clickHeaderAction(p, "Diseñar", "Reproducir prototipo"); await p.wait(200);
        await rpc("createDocument", { name: "S9 Otro documento aislado", template: "blank" }); await p.wait(250);
        expect(name, !await p.eval<boolean>(`!!document.querySelector(${JSON.stringify(PLAYER)})`), "cambio de documento cierra sesión");
        expect(name, (await ctx.takeOps(p)).length === 0, "reproducir/cerrar/invalidate no envía ops");
        notes[name] = "Rechazo de fullscreen SIMULADO por función del fixture; no acredita fullscreen nativo.";
      },
    },
    "prototype-overview": {
      about: "U7: resumen del flujo con enlaces rotos/ocultos, localizar por teclado, capacidades por salida, claro/oscuro y 320 px, cero ops",
      timeout: 90000,
      run: async (p) => {
        const name = "prototype-overview", id = await seed(p);
        await rpc("batch", { docId: id, ops: [
          { op: "insert", node: { id: "proto-hidden", name: "Oculto", type: "frame", x: 2400, width: 300, height: 200, visible: false } },
          { op: "insert", node: { id: "proto-orphan", name: "Suelto", type: "frame", x: 2800, width: 300, height: 200 } },
        ] });
        await rpc("setPrototypeLinks", { docId: id, id: "proto-a", links: [{ trigger: "click", action: "navigate", targetId: "proto-b" }] });
        // Un enlace válido al escribirlo cuyo destino se oculta después: el editor ya no podría crearlo.
        await rpc("setPrototypeLinks", { docId: id, id: "proto-hover", links: [{ trigger: "hover", action: "navigate", targetId: "proto-orphan" }] });
        await rpc("batch", { docId: id, ops: [{ op: "update", id: "proto-orphan", props: { visible: false } }] });
        await rpc("batch", { docId: id, ops: [{ op: "insert", node: { id: "proto-orphan2", name: "Suelto", type: "frame", x: 3200, width: 300, height: 200 } }] });
        // La recarga del arnés a veces deja «Sin documento»: se abre el fixture de forma explícita.
        await rpc("openDocument", { id }); await p.wait(900); await ctx.takeOps(p);
        const flowText = () => p.eval<string>(`document.querySelector('[aria-label="Flujo del prototipo"]')?.textContent ?? ''`);
        const isDark = () => p.eval<boolean>(`(()=>{const m=getComputedStyle(document.body).backgroundColor.match(/\\d+/g)?.map(Number)??[0,0,0];return m[0]+m[1]+m[2]<384;})()`);
        async function theme(dark: boolean) {
          for (let i = 0; i < 3 && await isDark() !== dark; i++) { await p.eval(`document.querySelector('[data-jav-theme-toggle]')?.click()`); await p.wait(700); }
          expect(name, await isDark() === dark, `tema ${dark ? "oscuro" : "claro"} aplicado`);
        }
        async function openFlow(layer: string) {
          await p.click(`[data-layer-id="${layer}"]`); await p.wait(400);
          // El botón queda bajo el pliegue del inspector: se activa sin depender de coordenadas.
          await p.eval(`(()=>{const b=[...document.querySelectorAll('aside[aria-label="Panel derecho"] button[aria-expanded]')].find(b=>b.textContent.trim()==='Prototipo');if(b.getAttribute('aria-expanded')!=='true')b.click();})()`);
          await p.wait(600);
          await p.eval(`document.querySelector('[aria-label="Flujo del prototipo"]')?.scrollIntoView({block:'start'})`); await p.wait(150);
        }
        // Contraste WCAG de cada texto del resumen (flujo + capacidades abiertas) contra su fondo opaco efectivo.
        const minContrast = () => p.eval<string>(`(()=>{const parse=c=>{const m=c.match(/[\\d.]+/g)?.map(Number)??[0,0,0,0];return {r:m[0],g:m[1],b:m[2],a:m.length>3?m[3]:1};};
          const lum=({r,g,b})=>{const f=v=>{v/=255;return v<=0.03928?v/12.92:Math.pow((v+0.055)/1.055,2.4);};return 0.2126*f(r)+0.7152*f(g)+0.0722*f(b);};
          const bg=el=>{for(let e=el;e;e=e.parentElement){const c=parse(getComputedStyle(e).backgroundColor);if(c.a>=0.99)return c;}return parse(getComputedStyle(document.body).backgroundColor);};
          const root=document.querySelector('[aria-label="Flujo del prototipo"]').parentElement;let worst=99,who='';
          for(const el of root.querySelectorAll('*')){if(![...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;const r=el.getBoundingClientRect();if(!r.width||!r.height)continue;
            const fg=parse(getComputedStyle(el).color),b=bg(el);const L1=lum(fg),L2=lum(b);const ratio=(Math.max(L1,L2)+0.05)/(Math.min(L1,L2)+0.05);if(ratio<worst){worst=ratio;who=el.textContent.trim().slice(0,40);}}
          return worst.toFixed(2)+' '+who;})()`);
        await theme(false); await p.tab("Diseño"); await openFlow("proto-a");
        const flow = await flowText();
        expect(name, flow.includes("Inicio:") && flow.includes("1 enlace no funciona") && flow.includes("El destino está oculto"), "explica el destino oculto");
        expect(name, flow.includes("Sin camino desde el inicio") && flow.includes("Suelto"), "lista frames sin camino");
        await p.eval(`document.querySelector('aside[aria-label="Panel derecho"] details summary')?.click()`); await p.wait(150);
        expect(name, await p.eval<boolean>(`(()=>{const t=document.querySelector('aside[aria-label="Panel derecho"] details')?.textContent??'';return t.includes('HTML interactivo')&&t.includes('React + Tailwind')&&t.includes('Sitio estático')&&t.includes('Enlaces del prototipo')&&t.includes('Revisado: todos los frames')&&t.includes('orientativo');})()`), "capacidades por salida con alcance");
        await p.eval(`document.querySelector('[aria-label="Flujo del prototipo"]').scrollIntoView({block:'start'})`); await p.wait(150);
        await shotAs(p, `${name}-light`);
        const light = await minContrast(); console.log(`u7 contraste mínimo claro: ${light}`);
        expect(name, parseFloat(light) >= 4.5, `contraste ≥ 4,5:1 en claro (${light})`);
        // Teclado: foco visible y Enter real (con texto) sobre «Ir» localiza el destino sin editar.
        await p.eval(`document.querySelector('button[aria-label="Ir al destino Destino"]').focus()`);
        expect(name, await p.eval<boolean>(`document.activeElement?.getAttribute('aria-label')==='Ir al destino Destino'&&getComputedStyle(document.activeElement).outlineStyle!=='none'`), "foco visible con --focus-outline");
        for (const type of ["keyDown", "keyUp"]) await p.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
        await p.wait(800);
        const sel = (await rpc<{ selection: string[] }>("getState", { docId: id })).selection;
        expect(name, JSON.stringify(sel) === '["proto-b"]', `Ir selecciona el destino (${JSON.stringify(sel)})`);
        await theme(true); await openFlow("proto-a");
        await p.eval(`(()=>{const d=document.querySelector('aside[aria-label="Panel derecho"] details');if(d)d.open=true;})()`); await p.wait(150);
        const dark = await minContrast(); console.log(`u7 contraste mínimo oscuro: ${dark}`);
        expect(name, parseFloat(dark) >= 4.5, `contraste ≥ 4,5:1 en oscuro (${dark})`);
        await p.eval(`document.querySelector('[aria-label="Flujo del prototipo"]')?.scrollIntoView({block:'start'})`); await p.wait(150);
        await shotAs(p, `${name}-dark`);
        // 320 px es el ancho mínimo y predeterminado del panel derecho: se comprueba que nada se sale.
        expect(name, await p.eval<boolean>(`(()=>{const s=document.querySelector('[aria-label="Flujo del prototipo"]'),panel=document.querySelector('aside[aria-label="Panel derecho"]');const r=panel.getBoundingClientRect();return !!s&&r.width<=330&&s.scrollWidth<=s.clientWidth&&s.getBoundingClientRect().right<=r.right+0.5;})()`), "cabe en el panel de 320 px");
        await shotAs(p, `${name}-narrow-dark`);
        await theme(false); await openFlow("proto-a");
        await shotAs(p, `${name}-narrow-light`);
        // Revisión nueva: un destino borrado aparece como inexistente sin recargar.
        await rpc("batch", { docId: id, ops: [{ op: "delete", id: "proto-b" }] }); await p.wait(500);
        expect(name, (await flowText()).includes("El destino ya no existe"), "estado obsoleto tras borrar el destino");
        await shotAs(p, `${name}-stale`);
        expect(name, (await ctx.takeOps(p)).length === 0, "el resumen y localizar no emiten ops");
        notes[name] = "Fixture temporal aislado; localizar solo cambia página/selección/cámara.";
      },
    },
    "prototype-html-offline": {
      about: "HTML generado sin conexión al servidor: click/overlay/back/restart/delay; sin API ni mutaciones",
      timeout: 60000,
      run: async (p) => {
        const name = "prototype-html-offline", id = await seed(p);
        await rpc("setPrototypeLinks", { docId: id, id: "proto-a", links: [{ trigger: "click", action: "navigate", targetId: "proto-b" }] });
        const { html, warnings } = await rpc<{ html: string; warnings: string[] }>("exportHtml", { docId: id, id: "proto-a", prototype: true });
        writeFileSync(join(ctx.out, "prototype-export.html"), html);
        await p.send("Network.enable", {});
        await p.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
        await p.send("Page.navigate", { url: `data:text/html;base64,${Buffer.from(html).toString("base64")}` }); await p.wait(400);
        expect(name, await p.eval<boolean>(`!!document.querySelector('#stage [data-jav-id="proto-a"]')`), "HTML abre sin Jav");
        await p.click('#stage [data-jav-id="proto-open"]'); await p.wait(100);
        expect(name, await p.eval<boolean>(`document.querySelectorAll('#stage .prototype-layer').length===2`), "overlay conserva base");
        await p.key("Enter", "Enter", 13); await p.wait(100);
        expect(name, await p.eval<boolean>(`document.querySelectorAll('#stage .prototype-layer').length===1`), "back por teclado");
        await p.click('#stage [data-jav-id="proto-a"]'); await p.move(2, 2); await p.wait(1700);
        expect(name, await p.eval<boolean>(`!!document.querySelector('#stage [data-jav-id="proto-a"]')`), "delay funciona offline");
        await shotAs(p, name); notes[name] = warnings.join(" ");
      },
      after: async (p) => {
        await p.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        await p.send("Page.navigate", { url: `http://localhost:${ctx.port}` }); await p.wait(500);
      },
    },
  };
}
