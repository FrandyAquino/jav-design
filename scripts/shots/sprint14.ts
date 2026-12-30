import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
async function input(p: Page, selector: string, value: string) {
  await p.eval(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw new Error('Campo no encontrado');Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
export function statesSprint14({ rpc, expect, shotAs, out }: S8Ctx): Record<string, S8State> {
  async function seed(p: Page) {
    const { id } = await rpc<{ id: string }>('createDocument', { name: 'Sprint 14 aislado', template: 'blank' });
    await rpc('batch', { docId: id, ops: [
      { op: 'insert', node: { id: 'data-table', type: 'table', name: 'Inventario', x: 0, y: 0, width: 480, height: 160, table: { columns: [2, 1], rows: [['Producto', 'Cantidad'], ['Cuaderno', '24'], ['Lápiz', '60']], header: true } } },
      { op: 'insert', node: { id: 'data-chart', type: 'frame', name: 'Balance', x: 520, y: 0, width: 560, height: 320, fill: '#ffffff', chart: { format: 'csv', source: 'Mes,Total\nEnero,20\nFebrero,-10\nMarzo,35', label: 'Mes', values: ['Total'], kind: 'bar' } } },
      { op: 'insert', node: { id: 'data-path', type: 'path', name: 'Texto curvo', x: 40, y: 230, width: 400, height: 150, paths: 'M0 120 C100 0 300 0 400 120', stroke: { color: '#a5b4fc', width: 2 }, pathText: { text: 'Diseña con libertad', size: 24, font: 'Inter', color: '#4338ca', offset: 40 } } },
      { op: 'insert', node: { id: 'data-far', type: 'frame', name: 'Fuera de pantalla', x: 5000, y: 1000, width: 300, height: 200, fill: '#14b8a6' } },
    ] });
    await p.reload(); await p.wait(700); await p.tab('Diseño');
    return id;
  }
  const node = async (docId: string, id: string) => (await rpc<{ nodes: Record<string, unknown>[] }>('getNodes', { docId, ids: [id], depth: 1 })).nodes[0]!;
  return {
    's14-data': { about: 'Tabla y gráfico editables, conflictos, datos y exportación real', timeout: 120000, run: async p => {
      const name = 's14-data', docId = await seed(p);
      await p.click('[data-layer-id="data-table"]'); await p.keyMod("@", "Digit2", 50, 8); await p.wait(400);
      await input(p, '[aria-label="Fila 2, columna 1"]', 'Libreta');
      await p.clickText('Añadir fila'); await p.clickText('Añadir columna'); await p.clickText('Guardar tabla'); await p.wait(400);
      const table = (await node(docId, 'data-table')).table as { rows: string[][]; columns: number[] };
      expect(name, table.rows.length === 4 && table.columns.length === 3 && table.rows[1]?.[0] === 'Libreta', 'edición de celdas/filas/columnas persistida');
      await shotAs(p, 's14-table');
      await input(p, '[aria-label="Fila 2, columna 1"]', 'Borrador local');
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'data-table', props: { table: { ...table, header: false } } }] }); await p.wait(250);
      expect(name, await p.eval<boolean>(`document.body.textContent.includes('La fuente cambió')&&document.querySelector('[aria-label="Fila 2, columna 1"]').value==='Borrador local'`), 'conflicto conserva borrador');
      await p.click('[data-layer-id="data-chart"]'); await p.keyMod("@", "Digit2", 50, 8); await p.wait(300);
      await input(p, '[aria-label="Datos del gráfico"]', 'Mes,Total\nAbril,0\nMayo,-30\nJunio,50'); await p.clickText('Guardar gráfico'); await p.wait(300);
      expect(name, String(((await node(docId, 'data-chart')).chart as { source: string }).source).includes('Junio,50'), 'fuente enlazada actualizada');
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-id="data-chart"]').textContent.includes('Junio')`), 'renderer refleja fuente actual');
      await shotAs(p, 's14-chart');
      await p.viewport(760, 850); await shotAs(p, 's14-data-narrow'); await p.viewport();
    } },
    's14-draw': { about: 'Trazo por puntero, cancelación, texto en trayecto y undo', timeout: 120000, run: async p => {
      const name = 's14-draw', docId = await seed(p);
      await p.click('[data-layer-id="data-path"]'); await p.keyMod("@", "Digit2", 50, 8); await p.wait(250);
      await input(p, '[aria-label="Contenido del trayecto"]', 'Texto editable sobre una curva'); await p.eval(`(()=>{const el=document.querySelector('[aria-label="Contenido del trayecto"]');el.focus();el.blur();})()`); await p.wait(250);
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-id="data-path"] textPath')?.textContent==='Texto editable sobre una curva'`), 'textPath renderizado');
      await shotAs(p, 's14-path-text');
      await p.click('button[aria-label="Dibujar"]'); await p.click('[role="menuitemradio"][aria-label="Pincel"]'); await p.wait(250);
      const rect = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[aria-label="Dibujar con pincel"]').getBoundingClientRect();return {x:r.left+150,y:r.top+250}})()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: rect.x, y: rect.y, button: 'left', clickCount: 1 });
      for (let i = 1; i <= 12; i++) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: rect.x + i * 15, y: rect.y + Math.sin(i / 2) * 35, button: 'left', buttons: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: rect.x + 180, y: rect.y, button: 'left', clickCount: 1 }); await p.wait(350);
      await p.key('Escape');
      expect(name, await p.eval<boolean>(`[...document.querySelectorAll('[data-layer-id]')].some(el=>el.textContent.includes('Pincel'))`), 'gesto crea path nativo');
      await shotAs(p, 's14-freehand');
      await rpc('undo', { docId }); await p.wait(200);
      expect(name, !await p.eval<boolean>(`[...document.querySelectorAll('[data-layer-id]')].some(el=>el.textContent.includes('Pincel'))`), 'un undo quita el trazo');
      await p.click('button[aria-label="Dibujar"]'); await p.click('[role="menuitemradio"][aria-label="Lápiz"]'); await p.wait(200); await p.key('Escape');
      expect(name, !await p.eval<boolean>(`!!document.querySelector('[aria-label="Dibujar con lápiz"]')`), 'Escape cancela modo sin escribir');
    } },
    's14-export': { about: 'Exportaciones reales PNG/PDF/PPTX conservan tablas, gráficos y texto curvo', timeout: 120000, run: async p => {
      const name = 's14-export', docId = await seed(p);
      for (const id of ['data-table', 'data-chart', 'data-path']) {
        const png = await rpc<{ data: string; width: number; height: number }>('exportImage', { docId, id, format: 'png', scale: 1 });
        expect(name, png.width > 0 && png.height > 0 && png.data.length > 200, `${id}: PNG con contenido`);
        await writeFile(join(out, `${id}.png`), Buffer.from(png.data, 'base64'));
      }
      const pdf = await rpc<{ pdf: string }>('exportImage', { docId, id: 'data-table', format: 'pdf', scale: 1 });
      expect(name, Buffer.from(pdf.pdf, 'base64').subarray(0, 4).toString() === '%PDF', 'PDF real');
      await rpc('batch', { docId, ops: [{ op: 'insert', node: { id: 'slide', type: 'frame', width: 1100, height: 700, fill: '#ffffff' } }, ...['data-table', 'data-chart', 'data-path'].map(id => ({ op: 'move', id, parent: 'slide' })), { op: 'delete', id: 'data-far' }] });
      const pptx = await rpc<{ pptx: string; warnings: string[] }>('exportPresentation', { docId, format: 'pptx' });
      expect(name, Buffer.from(pptx.pptx, 'base64').subarray(0, 2).toString() === 'PK', 'PPTX real');
      for (const label of ['Inventario', 'Balance', 'Texto curvo']) expect(name, pptx.warnings.some(w => w.includes(label) && w.includes('rasterizado')), `PPTX conserva ${label} como imagen con aviso`);
      await writeFile(join(out, 's14.pptx'), Buffer.from(pptx.pptx, 'base64'));
      await writeFile(join(out, 's14.pdf'), Buffer.from(pdf.pdf, 'base64'));
      await shotAs(p, 's14-export-canvas');
    } },
    's14-overview': { about: 'Minimapa, navegación a raíz desmontada y vista general', timeout: 120000, run: async p => {
      // El minimapa está oculto por defecto: este estado lo activa con su preferencia local.
      await p.eval(`localStorage.setItem('jav.minimap','1')`);
      const name = 's14-overview', docId = await seed(p);
      expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Minimapa"] rect')!==null`), 'minimapa muestra raíces');
      await p.clickText('Vista general'); await shotAs(p, 's14-overview-open');
      await p.click('[aria-label="Vista general del documento"] button:last-child'); await p.wait(400);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-id="data-far"]')`), 'navegar materializa raíz distante');
      await p.click('[aria-label="Minimapa"]'); await shotAs(p, 's14-minimap');
      // #20: la rueda sobre la lista desplaza la lista, no la cámara; ⌘/Ctrl sigue siendo zoom del lienzo.
      await rpc('batch', { docId, ops: Array.from({ length: 20 }, (_, i) => ({ op: 'insert', node: { id: `ov-${i}`, type: 'frame', name: `Raíz ${i + 1}`, x: i * 40, y: 600, width: 30, height: 30, fill: '#cbd5e1' } })) }); await p.wait(300);
      await p.clickText('Vista general'); await p.wait(200);
      const world = `new DOMMatrix(getComputedStyle(document.querySelector('[data-jav-world]')).transform)`;
      const list = `document.querySelector('[aria-label="Vista general del documento"]')`;
      const at = await p.eval<{ x: number; y: number; before: string; scale: number }>(`(()=>{const r=${list}.getBoundingClientRect(),m=${world};return{x:r.x+r.width/2,y:r.y+r.height/2,before:m.toString(),scale:m.a}})()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 116 }); await p.wait(250);
      expect(name, await p.eval<number>(`${list}.scrollTop`) > 0, 'rueda sobre «Vista general» desplaza la lista');
      expect(name, await p.eval<string>(`${world}.toString()`) === at.before, 'rueda sobre «Vista general» no mueve la cámara');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: 120, modifiers: 2 }); await p.wait(250);
      expect(name, await p.eval<number>(`${world}.a`) < at.scale, 'Ctrl + rueda sobre la lista sigue haciendo zoom del lienzo');
      // #19: con la ventana baja, la rueda sobre el menú contextual lo desplaza sin cerrarlo; fuera de él lo cierra.
      await p.key('Escape'); await p.viewport(1240, 344); await p.wait(300);
      // Fila visible de Capas: tras navegar a la raíz lejana, las raíces cercanas pueden estar desmontadas del lienzo.
      const target = await p.eval<{ x: number; y: number }>(`(()=>{const el=[...document.querySelectorAll('[data-layer-id]')].find(e=>{const r=e.getBoundingClientRect();return r.height>0&&r.top>0&&r.bottom<innerHeight});const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'right', clickCount: 1 });
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y, button: 'right', clickCount: 1 }); await p.wait(300);
      const menu = `document.querySelector('[role="menu"]')`;
      const m = await p.eval<{ x: number; y: number } | null>(`(()=>{const el=${menu};if(!el)return null;const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`);
      expect(name, m !== null, 'menú contextual abierto');
      if (m) {
        await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: m.x, y: m.y, deltaX: 0, deltaY: 116 }); await p.wait(250);
        expect(name, await p.eval<boolean>(`!!${menu}&&[${menu},...${menu}.querySelectorAll('*')].some(e=>e.scrollTop>0)`), 'rueda sobre el menú lo desplaza y sigue abierto');
        await shotAs(p, 's14-context-menu-wheel');
        await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 1200, y: 320, deltaX: 0, deltaY: 60 }); await p.wait(250);
        expect(name, await p.eval<boolean>(`!${menu}`), 'rueda fuera del menú lo cierra');
      }
      await p.viewport();
    }, after: async p => { await p.eval(`localStorage.removeItem('jav.minimap')`); } },
  };
}
