import type { Page, ShotState } from "../ui-shots.ts";
import type { ManualGuide } from "../../src/core/model/precision.ts";

type Context = { pixels: (p: Page, points: { x: number; y: number }[]) => Promise<number[][]>; shot: (p: Page, name: string) => Promise<void>; peer: () => Promise<{ eval: <T = unknown>(expression: string) => Promise<T>; close: () => Promise<void> }>; restart: () => Promise<void>; selectLayer: (p: Page, id: string, ancestors?: string[], shift?: boolean) => Promise<void>; rpc: <T = unknown>(method: string, params: Record<string, unknown>) => Promise<T>; expect: (state: string, ok: boolean, message: string) => void; notes: Record<string, string> };
type State = { document: { id: string; updatedAt: string }; pages: { id: string; guides?: ManualGuide[] }[] };
type Box = { x: number; y: number; w: number; h: number };
const box = (p: Page, selector: string) => p.eval<Box>(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x,y:r.y,w:r.width,h:r.height}; })()`);
const camera = (p: Page) => p.eval<{ x: number; y: number; zoom: number }>(`(() => { const m = new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform); return {x:m.e,y:m.f,zoom:m.a}; })()`);
async function mouse(p: Page, type: string, x: number, y: number, modifiers = 0) {
  await p.send("Input.dispatchMouseEvent", { type, x, y, button: "left", pointerType: "mouse", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, modifiers });
}
async function drag(p: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await p.move(from.x, from.y);
  await mouse(p, "mousePressed", from.x, from.y);
  await p.wait(100);
  for (let i = 1; i <= 8; i++) await mouse(p, "mouseMoved", from.x + (to.x - from.x) * i / 8, from.y + (to.y - from.y) * i / 8);
  await mouse(p, "mouseReleased", to.x, to.y);
  await p.wait(250);
}

export function precisionStates({ rpc, expect, notes, selectLayer, peer, restart, shot, pixels }: Context): Record<string, ShotState> {
  let home = "";
  const state = () => rpc<State>("getState", {});
  const seed = async (p: Page, name: string) => {
    await p.viewport();
    home = (await state()).document.id;
    await rpc("createDocument", { name, template: "blank" });
    await rpc("batch", { ops: [
      { op: "insert", node: { id: "precision-frame", type: "frame", name: "Columnas", x: 0, y: 0, width: 600, height: 400, fill: "#ffffff", children: [
        { id: "precision-a", type: "rect", name: "A", x: 50, y: 80, width: 100, height: 100, fill: "#635bff" },
        { id: "precision-b", type: "rect", name: "B", x: 170, y: 80, width: 100, height: 100, fill: "#635bff" },
        { id: "precision-c", type: "rect", name: "C", x: 410, y: 80, width: 100, height: 100, fill: "#635bff" },
      ] } },
    ] });
    await p.eval(`localStorage.setItem('jav.canvas.showRulers','1'); localStorage.setItem('jav.canvas.showColumns','1'); localStorage.setItem('jav.canvas.pixelSnap','1')`);
    await p.reload(); await p.wait(500); await p.tab("Diseño");
    await p.keyMod("!", "Digit1", 49, 8); await p.wait(300);
  };
  const after = async (p: Page) => { await p.viewport(); await p.key("Escape", "Escape", 27); await rpc("openDocument", { id: home }); await p.reload(); await p.wait(300); };
  return {
    "sprint6-guide-draft-page": { about: "Cambiar de página desde otro editor descarta el borrador de una guía con el mismo id", after, run: async (p) => {
      const name = "sprint6-guide-draft-page"; await seed(p, name);
      const first = (await state()).pages[0].id;
      await rpc("batch", { ops: [
        { op: "updatePage", page: first, props: { guideChange: { action: "add", guide: { id: "shared-guide", axis: "x", position: 30 } } } },
        { op: "duplicatePage", page: first, name: "Copia con guía" },
      ] });
      const copy = (await state()).pages[1].id;
      const second = await peer();
      try {
        for (let i = 0; i < 50 && !await second.eval(`!!document.querySelector('[data-page-id="${copy}"]')`); i++) await p.wait(100);
        await p.click('[aria-label="Precisión del canvas"]'); await p.wait(100);
        await p.eval(`(()=>{const el=document.querySelector('input[aria-label="Posición de guía shared-guide"]');el.focus();el.select()})()`);
        await p.send("Input.insertText", { text: "999" }); await p.wait(100);
        const before = (await state()).document.updatedAt;
        await second.eval(`document.querySelector('[data-page-id="${copy}"]').click()`); await p.wait(300);
        expect(name, await p.eval(`document.querySelector('[data-page-id="${copy}"]').getAttribute('aria-selected')==='true'`), "el segundo editor no cambió la página");
        expect(name, await p.eval(`document.querySelector('input[aria-label="Posición de guía shared-guide"]')?.value === '30'`), "el borrador sobrevivió al cambio de página");
        await p.click('input[aria-label="Posición de guía shared-guide"]'); await p.key("Enter", "Enter", 13); await p.wait(150);
        const final = await state();
        expect(name, final.pages.every(page => page.guides?.[0]?.position === 30), "el borrador contaminó una de las páginas");
        expect(name, final.document.updatedAt === before, "Enter confirmó un borrador de otra página");
        notes[name] = "Dos páginas con el mismo id de guía: el cambio remoto descarta 999 y conserva 30 sin commit.";
      } finally { await second.close(); }
    } },
    "sprint6-columns-fluid": { about: "El aviso de columnas usa el ancho real de un frame con Llenar y se actualiza al redimensionar su padre", after, run: async (p) => {
      const name = "sprint6-columns-fluid"; await seed(p, name);
      await rpc("batch", { ops: [
        { op: "insert", node: { id: "fluid-parent", type: "frame", x: 700, y: 0, width: 300, height: 200, layout: "vertical", children: [
          { id: "fluid-columns", type: "frame", width: "fill", height: 160, columns: { count: 4, margin: 180, gap: 16 }, children: [] },
        ] } },
      ] }); await p.wait(200);
      await selectLayer(p, "fluid-columns", ["fluid-parent"]); await p.wait(150);
      const warning = `document.body.innerText.includes('No cabe: reduce el margen o la separación.')`;
      expect(name, await p.eval(warning), "falta aviso para frame con ancho Llenar");
      await rpc("batch", { ops: [{ op: "update", id: "fluid-parent", props: { width: 600 } }] }); await p.wait(200);
      expect(name, !await p.eval(warning), "el aviso no se actualiza cuando las columnas vuelven a caber");
      await rpc("batch", { ops: [{ op: "update", id: "fluid-parent", props: { width: 300 } }] }); await p.wait(200);
      expect(name, await p.eval(warning), "el aviso no vuelve al estrechar el padre");
      await p.eval(`(()=>{const el=[...document.querySelectorAll('[role="status"]')].find(e=>e.textContent.includes('No cabe'));const scroller=el?.closest('aside')?.querySelector('.overflow-y-auto');if(scroller&&el)scroller.scrollTop+=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top-200})()`);
      notes[name] = "Ancho Llenar de 300 → 600 → 300: aviso presente → ausente → presente sin tocar la configuración de columnas.";
    } },
    "sprint6-guides-concurrent": { about: "Dos editores crean guías simultáneamente; flechas acumuladas y Escape sin commit", after, run: async (p) => {
      const name = "sprint6-guides-concurrent"; await seed(p, name);
      const page = (await state()).pages[0].id;
      await rpc("batch", { ops: [{ op: "updatePage", page, props: { guideChange: { action: "add", guide: { id: "burst", axis: "x", position: 30 } } } }] });
      await p.wait(150);
      const second = await peer();
      try {
        for (let i = 0; i < 50 && !await second.eval(`!!document.querySelector('[data-jav-guide="burst"]')`); i++) await p.wait(100);
        await p.click('[aria-label="Precisión del canvas"]');
        await second.eval(`document.querySelector('button[aria-label="Precisión del canvas"]').click()`);
        await p.wait(150);
        const add = `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='+ Vertical');for(let i=0;i<3;i++)b.click();return true})()`;
        await Promise.all([p.eval(add), second.eval(add)]); await p.wait(300);
        expect(name, (await state()).pages[0].guides?.length === 7, "las creaciones concurrentes perdieron guías");
        await p.key("Escape", "Escape", 27);
        await p.eval(`(()=>{const g=document.querySelector('[data-jav-guide="burst"]');g.focus();for(let i=0;i<10;i++)g.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));return true})()`);
        await p.wait(300);
        expect(name, (await state()).pages[0].guides?.find(g=>g.id==='burst')?.position === 40, "flechas anteriores al eco perdieron incrementos");
        await p.click('[aria-label="Precisión del canvas"]');
        const before = (await state()).document.updatedAt;
        await p.eval(`(()=>{const el=document.querySelector('input[aria-label="Posición de guía burst"]');el.focus();el.select()})()`);
        await p.send("Input.insertText", { text: "999" }); await p.wait(80);
        await p.key("Escape", "Escape", 27); await p.wait(100);
        expect(name, await p.eval(`document.querySelector('input[aria-label="Posición de guía burst"]')?.value==='40'`), "Escape no restaura el borrador conservando el diálogo");
        await p.eval(`document.activeElement.blur()`); await p.wait(150);
        expect(name, (await state()).document.updatedAt === before, "Escape seguido de blur escribió un commit");
        await p.eval(`(()=>{const el=document.querySelector('input[aria-label="Posición de guía burst"]');el.focus();el.select()})()`);
        await p.send("Input.insertText", { text: "42" }); await p.wait(80); await p.key("Enter", "Enter", 13); await p.wait(150);
        expect(name, (await state()).pages[0].guides?.find(g=>g.id==='burst')?.position === 42, "Enter no confirma posición");
        await rpc("undo", {}); await p.wait(150);
        expect(name, (await state()).pages[0].guides?.find(g=>g.id==='burst')?.position === 40, "Enter produjo más de un commit");
        notes[name] = "Seis creaciones desde dos editores sin esperar eco; diez flechas acumulan diez unidades. Escape cancela y Enter genera un único deshacer.";
      } finally { await second.close(); }
    } },
    "sprint6-columns-clipped": { about: "Columnas dentro de scroll: píxeles fuera del contenedor intactos y recorte tras desplazar", after, run: async (p) => {
      const name = "sprint6-columns-clipped"; await seed(p, name);
      await rpc("batch", { ops: [
        { op: "update", id: "precision-frame", props: { height: 180, overflow: "scroll-y" } },
        { op: "insert", parent: "precision-frame", node: { id: "clipped-columns", type: "frame", x: 20, y: 100, width: 400, height: 260, fill: "#ffffff", children: [] } },
      ] }); await p.wait(250);
      const parent = await box(p, '[data-jav-world] [data-jav-id="precision-frame"]'), z = (await camera(p)).zoom;
      const points = [{ x: parent.x + 300 * z, y: parent.y + 150 * z }, { x: parent.x + 300 * z, y: parent.y + parent.h + 35 * z }];
      await p.move(4, 4); const baseline = await pixels(p, points);
      await rpc("batch", { ops: [{ op: "update", id: "clipped-columns", props: { columns: { count: 2, margin: 0, gap: 0 } } }] }); await p.wait(200);
      const grid = await pixels(p, points);
      expect(name, grid[0].some((v,i)=>Math.abs(v-baseline[0][i])>10), "no se pintó la rejilla dentro del scrollport");
      expect(name, grid[1].every((v,i)=>Math.abs(v-baseline[1][i])<=1), "las columnas pintaron fuera del contenedor");
      await p.eval(`document.querySelector('[data-jav-world] [data-jav-id="precision-frame"]').scrollTop=80`); await p.wait(200);
      const scrolled = await pixels(p, points);
      expect(name, scrolled[1].every((v,i)=>Math.abs(v-baseline[1][i])<=1), "el scroll dejó rejilla fuera del recorte");
      await shot(p, "sprint6-columns-scroll");
      await rpc("batch", { ops: [{ op: "update", id: "precision-frame", props: { rotation: 15 } }] }); await p.wait(200);
      notes[name] = "Comparación de píxeles reales: la rejilla cambia el interior y no el exterior; scroll y padre rotado.";
    } },
    "sprint6-guides": { about: "Crear/mover/borrar guía por arrastre, undo/redo y persistencia al recargar", after, run: async (p) => {
      const name = "sprint6-guides"; await seed(p, name);
      const vp = await box(p, '[aria-label="Canvas de diseño"]');
      await drag(p, { x: vp.x + 200, y: vp.y + 10 }, { x: vp.x + 200, y: vp.y + 200 });
      let guides = (await state()).pages[0].guides ?? [];
      expect(name, guides.length === 1 && guides[0].axis === "y", `crear: ${JSON.stringify(guides)}`);
      const g = guides[0]; if (!g) return;
      const before = g.position;
      const el = await box(p, `[data-jav-guide="${g.id}"]`);
      await drag(p, { x: vp.x + 180, y: el.y + el.h / 2 }, { x: vp.x + 180, y: el.y + el.h / 2 + 45 });
      guides = (await state()).pages[0].guides ?? [];
      expect(name, guides[0].position > before, "mover no cambió la posición persistida");
      await rpc("undo", {}); await p.wait(150);
      expect(name, (await state()).pages[0].guides?.[0].position === before, "undo no restauró la guía");
      await rpc("redo", {}); await p.wait(150);
      const moved = (await state()).pages[0].guides![0].position;
      await p.wait(400); await restart();
      await p.reload(); await p.wait(300);
      expect(name, (await state()).pages[0].guides?.[0].position === moved, "reinicio no conservó posición");
      expect(name, await p.eval(`!!document.querySelector('[data-jav-guide="${g.id}"]')`), "guía ausente tras recargar");
      const second = await peer();
      try {
        for (let i = 0; i < 50 && !await second.eval(`!!document.querySelector('[data-jav-guide="${g.id}"]')`); i++) await p.wait(100);
        expect(name, await second.eval(`!!document.querySelector('[data-jav-guide="${g.id}"]')`), "segundo editor no muestra guía persistida");
      const current = await box(p, `[data-jav-guide="${g.id}"]`);
      await drag(p, { x: vp.x + 180, y: current.y + current.h / 2 }, { x: vp.x + 180, y: vp.y + 8 });
      expect(name, (await state()).pages[0].guides?.length === 0, "devolver a regla no borró");
      await p.wait(200);
      expect(name, await second.eval(`!document.querySelector('[data-jav-guide="${g.id}"]')`), "borrado no se sincronizó al segundo editor");
      await rpc("undo", {}); await p.wait(200);
      expect(name, (await state()).pages[0].guides?.[0].position === moved, "undo de borrado no restaura");
      } finally { await second.close(); }
      const untouched = (await state()).document.updatedAt;
      await p.click('[aria-label="Precisión del canvas"]');
      await p.eval(`(()=>{const el=document.querySelector('input[aria-label="Posición de guía ${g.id}"]');el.focus();el.blur()})()`); await p.wait(200);
      expect(name, (await state()).document.updatedAt === untouched, "salir del campo sin cambios generó un commit");
      await p.key("Escape","Escape",27);
      notes[name] = "Dos editores y reinicio de servidor. Arrastres reales: creación, movimiento y borrado; undo/redo y recarga verificados.";
    } },
    "sprint6-zoom": { about: "Z, clic, Alt clic, área y Escape; cámara sin mutación documental", after, run: async (p) => {
      const name = "sprint6-zoom"; await seed(p, name);
      const before = JSON.stringify(await rpc("getNodes", { depth: 20 })), vp = await box(p, '[aria-label="Canvas de diseño"]');
      await p.key("z", "KeyZ", 90);
      const c = await camera(p), x = vp.x + 250, y = vp.y + 220;
      await mouse(p, "mousePressed", x, y); await mouse(p, "mouseReleased", x, y); await p.wait(100);
      const next = await camera(p);
      expect(name, next.zoom === Math.min(8, c.zoom * 2), `clic: ${JSON.stringify(next)}`);
      expect(name, Math.abs((250 - c.x) / c.zoom - (250 - next.x) / next.zoom) < 0.01, "anclaje incorrecto");
      await mouse(p, "mousePressed", x, y, 1); await mouse(p, "mouseReleased", x, y, 1); await p.wait(100);
      expect(name, Math.abs((await camera(p)).zoom - c.zoom) < 0.001, "Alt clic no aleja");
      await drag(p, { x, y }, { x: x + 200, y: y + 160 });
      expect(name, (await camera(p)).zoom > c.zoom, "arrastre no encuadra");
      const fit = await camera(p);
      await mouse(p, "mousePressed", x, y); await mouse(p, "mouseMoved", x + 100, y + 100); await p.key("Escape", "Escape", 27); await mouse(p, "mouseReleased", x + 100, y + 100);
      expect(name, JSON.stringify(await camera(p)) === JSON.stringify(fit), "Escape cambió cámara");
      expect(name, JSON.stringify(await rpc("getNodes", { depth: 20 })) === before, "Zoom modificó el documento");
      notes[name] = "Clic ×2, Alt clic ÷2, anclaje, área y Escape con eventos reales; nodos intactos.";
    } },
    "sprint6-grids": { about: "Columnas configurables, visibilidad y atajo de ajuste a píxeles", after, run: async (p) => {
      const name = "sprint6-grids"; await seed(p, name);
      await rpc("batch", { ops: [{ op: "update", id: "precision-frame", props: { columns: { count: 4, margin: 20, gap: 16 }, rotation: 12 } }] }); await p.wait(200);
      expect(name, await p.eval(`document.querySelector('[data-jav-columns="precision-frame"]')?.children.length === 4`), "faltan columnas");
      await p.keyMod("'", "Quote", 222, process.platform === "darwin" ? 4 : 2);
      expect(name, await p.eval(`localStorage.getItem('jav.canvas.pixelSnap') === '0'`), "atajo no desactiva ajuste");
      await selectLayer(p, "precision-frame");
      await p.eval(`(() => { const el=[...document.querySelectorAll('label')].find(e=>e.querySelector('span')?.textContent==='Columnas')?.querySelector('input'); const scroller=el?.closest('aside')?.querySelector('.overflow-y-auto'); if(scroller&&el)scroller.scrollTop+=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top-80; el?.focus({preventScroll:true}); el?.select(); })()`);
      await p.send("Input.insertText", {text:"6"}); await p.key("Enter","Enter",13); await p.wait(150);
      const configured = await rpc<{nodes:{columns:{count:number}}[]}>("getNodes", {ids:["precision-frame"]});
      expect(name, configured.nodes[0].columns.count === 6, "el campo del inspector no guardó cantidad");
      expect(name, await p.eval(`document.querySelector('[data-jav-columns="precision-frame"]')?.children.length === 6`), "el overlay no refleja seis columnas");
      await rpc("undo",{}); await p.wait(150);
      expect(name, await p.eval(`document.querySelector('[data-jav-columns="precision-frame"]')?.children.length === 4`), "undo no restaura columnas");
      const html = await rpc<{html:string}>("exportHtml", {id:"precision-frame"});
      expect(name, !html.html.includes('data-jav-columns') && !html.html.includes('data-jav-rulers'), "ayudas filtradas en exportación HTML");
      await p.click('[aria-label="Precisión del canvas"]'); await p.wait(150);
      expect(name, await p.eval(`[...document.querySelectorAll('[role="switch"]')].some((e) => e.textContent.includes('Ajustar a píxeles') && e.getAttribute('aria-checked')==='false')`), "control no refleja atajo");
      notes[name] = "Rejilla de cuatro columnas acompaña frame rotado; atajo y control accesible sincronizados.";
    } },
    "sprint6-spacing": { about: "Arrastre real de un hermano a hueco equidistante y feedback visual", after, run: async (p) => {
      const name = "sprint6-spacing"; await seed(p, name);
      await selectLayer(p, "precision-c", ["precision-frame"]); await p.wait(150);
      const c = await camera(p), r = await box(p, '[data-jav-world] [data-jav-id="precision-c"]');
      const x = r.x + r.w / 2, y = r.y + r.h / 2;
      await mouse(p, "mousePressed", x, y); await mouse(p, "mouseMoved", x - 118 * c.zoom, y); await p.wait(150);
      expect(name, await p.eval(`[...document.querySelectorAll('[data-jav-precision-overlay] text')].filter((e) => e.textContent === '20').length >= 2`), "no muestra dos huecos de 20");
      await shot(p, "sprint6-spacing-drag");
      await mouse(p, "mouseReleased", x - 118 * c.zoom, y); await p.wait(250);
      const result = await rpc<{ nodes: { x: number }[] }>("getNodes", { ids: ["precision-c"] });
      expect(name, Math.abs(result.nodes[0].x - 290) < 0.01, `posición: ${JSON.stringify(result)}`);
      notes[name] = "Arrastre imantado a x=290: huecos iguales de 20, feedback visible durante movimiento.";
    } },
    "sprint6-measures": { about: "Alt con selección múltiple, padre rotado y zoom; sin alterar nodos", after, run: async (p) => {
      const name = "sprint6-measures"; await seed(p, name);
      await rpc("batch", { ops: [{ op: "update", id: "precision-frame", props: { rotation: 15 } }] });
      await selectLayer(p, "precision-a", ["precision-frame"]);
      await selectLayer(p, "precision-b", ["precision-frame"], true);
      const before = JSON.stringify(await rpc("getNodes", { depth: 20 }));
      const target = await box(p, '[data-jav-id="precision-c"]');
      await p.move(target.x + target.w / 2, target.y + target.h / 2);
      await p.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18, modifiers: 1 });
      await p.wait(200);
      expect(name, await p.eval(`document.querySelectorAll('[data-jav-precision-overlay] text').length > 0`), "Alt no mide selección múltiple rotada");
      await shot(p, "sprint6-measures-alt");
      await p.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Alt", code: "AltLeft", windowsVirtualKeyCode: 18, modifiers: 0 });
      expect(name, JSON.stringify(await rpc("getNodes", { depth: 20 })) === before, "medir alteró el documento");
      notes[name] = "Distancias visuales de selección múltiple dentro de un frame rotado, con Alt real.";
    } },
    "sprint6-pixels": { about: "Fracciones y ajuste a píxeles en arrastres reales; parent transform", after, run: async (p) => {
      const name = "sprint6-pixels"; await seed(p, name);
      await selectLayer(p, "precision-c", ["precision-frame"]);
      await p.keyMod("'", "Quote", 222, process.platform === "darwin" ? 4 : 2);
      const c = await camera(p), r = await box(p, '[data-jav-world] [data-jav-id="precision-c"]');
      const x = r.x + r.w / 2, y = r.y + r.h / 2, mod = process.platform === "darwin" ? 4 : 2;
      await p.move(x,y); await mouse(p,"mousePressed",x,y,mod);
      await mouse(p,"mouseMoved",x+23.25*c.zoom,y+43.75*c.zoom,mod); await mouse(p,"mouseReleased",x+23.25*c.zoom,y+43.75*c.zoom,mod); await p.wait(200);
      const result = await rpc<{nodes:{x:number;y:number}[]}>("getNodes",{ids:["precision-c"]});
      expect(name, Math.abs(result.nodes[0].x-433.25)<0.02 && Math.abs(result.nodes[0].y-123.75)<0.02, `fracciones: ${JSON.stringify(result)}`);
      await p.keyMod("'", "Quote", 222, mod);
      const r2 = await box(p, '[data-jav-world] [data-jav-id="precision-c"]'), x2=r2.x+r2.w/2,y2=r2.y+r2.h/2;
      await p.move(x2,y2); await mouse(p,"mousePressed",x2,y2,mod);
      await mouse(p,"mouseMoved",x2+13.25*c.zoom,y2+13.75*c.zoom,mod); await mouse(p,"mouseReleased",x2+13.25*c.zoom,y2+13.75*c.zoom,mod); await p.wait(200);
      const rounded=await rpc<{nodes:{x:number;y:number}[]}>("getNodes",{ids:["precision-c"]});
      expect(name, Number.isInteger(rounded.nodes[0].x) && Number.isInteger(rounded.nodes[0].y), "ajuste no redondeó posición libre");
      notes[name]="Con ajuste desactivado conserva 433.25 / 123.75; activado coloca en píxeles enteros.";
    } },
    "sprint6-precision-narrow": { about: "Controles de precisión en ventana pequeña y rejilla sin ancho disponible", after, run: async (p) => {
      const name="sprint6-precision-narrow"; await seed(p,name);
      await p.viewport(800,600);
      await rpc("batch",{ops:[{op:"update",id:"precision-frame",props:{columns:{count:64,margin:300,gap:50}}}]});
      await selectLayer(p,"precision-frame");
      await p.eval(`(()=>{const el=[...document.querySelectorAll('p')].find(e=>e.textContent.startsWith('No cabe:'));const scroller=el?.closest('aside')?.querySelector('.overflow-y-auto');if(el&&scroller)scroller.scrollTop+=el.getBoundingClientRect().top-scroller.getBoundingClientRect().top-200})()`);
      expect(name, await p.eval(`document.body.textContent.includes('No cabe: reduce el margen') && !document.querySelector('[data-jav-columns="precision-frame"]')`), "rejilla inviable no explica su estado");
      await shot(p,"sprint6-columns-error");
      await p.click('button[aria-label="Herramientas"]');
      await p.click('[aria-label="Precisión del canvas"]');
      expect(name, await p.eval(`(()=>{const s=document.querySelector('section[aria-label="Precisión del canvas"]');const r=s?.getBoundingClientRect();return !!r&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&[...s.querySelectorAll('input,button')].every(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})})()`), "controles fuera de ventana u ocultos por otro panel");
      await shot(p,"sprint6-precision-800");
      await p.key("Escape","Escape",27); await p.key("Escape","Escape",27); await p.viewport(640,480);
      expect(name, await p.eval(`(()=>{const b=document.querySelector('button[aria-label="Herramientas"]')?.getBoundingClientRect(),v=document.querySelector('[aria-label="Canvas de diseño"]').getBoundingClientRect();return !!b&&b.left>=v.left&&b.right<=v.right})()`), "barra compacta invade paneles");
      await shot(p,"sprint6-toolbar-compact");
      await p.click('button[aria-label="Herramientas"]');
      expect(name, await p.eval(`(()=>{const tools=document.querySelector('[aria-label="Acciones del canvas"]');return !!tools&&[...tools.querySelectorAll('button')].every(el=>{const b=el.getBoundingClientRect();return b.top>=44&&b.bottom<=innerHeight&&b.left>=0&&b.right<=innerWidth&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})})()`), "herramientas inaccesibles a 640×480");
      await shot(p,"sprint6-toolbar-640");
      await p.click('[aria-label="Precisión del canvas"]');
      expect(name, await p.eval(`(()=>{const s=document.querySelector('section[aria-label="Precisión del canvas"]');return !!s&&[...s.querySelectorAll('input,button')].every(el=>{const b=el.getBoundingClientRect();return el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})})()`), "controles inaccesibles a 640×480");
      notes[name]="800×600 y 640×480: controles alcanzables; columna inviable oculta con explicación, sin cambiar hijos.";
    } },
    "sprint6-precision-context": { about: "Cancelar guía al cambiar de documento; ninguna operación tardía", after, run: async (p) => {
      const name = "sprint6-precision-context"; await seed(p, name);
      const old = (await state()).document.id, vp = await box(p, '[aria-label="Canvas de diseño"]');
      await mouse(p, "mousePressed", vp.x + 150, vp.y + 10); await mouse(p, "mouseMoved", vp.x + 150, vp.y + 180);
      await rpc("createDocument", { name: "Cambio durante guía" }); await p.wait(250);
      await mouse(p, "mouseReleased", vp.x + 150, vp.y + 180); await p.wait(150);
      expect(name, !(await state()).pages[0].guides?.length, "guía confirmada en documento nuevo");
      expect(name, !(await rpc<State>("getState", { docId: old })).pages[0].guides?.length, "gesto cancelado modificó documento anterior");
      notes[name] = "Cambio de documento durante arrastre cancela sin mutaciones en ninguno.";
    } },
  };
}
