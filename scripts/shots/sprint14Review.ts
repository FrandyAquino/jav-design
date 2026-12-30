import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
export function statesSprint14Review({ rpc, expect, shotAs }: S8Ctx): Record<string, S8State> {
  async function seed(p: Page) {
    const { id } = await rpc<{ id: string }>('createDocument', { name: 'Regresiones Editor+', template: 'blank' });
    await rpc('batch', { docId: id, ops: [{ op: 'insert', node: { id: 'anchor', type: 'frame', width: 300, height: 100, fill: '#ffffff' } }] });
    await p.reload(); await p.wait(500); await p.tab('Diseño');
    return id;
  }
  async function begin(p: Page) {
    await p.click('button[aria-label="Dibujar"]'); await p.click('[role="menuitemradio"][aria-label="Lápiz"]'); await p.wait(150);
    const pt = await p.eval<{ x: number; y: number }>(`(()=>{const r=document.querySelector('[aria-label="Dibujar con lápiz"]').getBoundingClientRect();return {x:r.left+200,y:r.top+280}})()`);
    await p.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...pt, button: 'left', clickCount: 1 });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: pt.x + 90, y: pt.y + 20, button: 'left', buttons: 1 });
    return pt;
  }
  const count = async (docId: string) => (await rpc<{ results: unknown[] }>('searchNodes', { docId, type: 'path', query: '' })).results.length;
  return {
    's14-review-drawing': { about: 'Deltas, cancelación activa, rechazo de escritura y recuperación del trazo', timeout: 90000, run: async p => {
      const name = 's14-review-drawing', docId = await seed(p);
      let pt = await begin(p);
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'anchor', props: { name: 'Cambio concurrente' } }] }); await p.wait(150);
      expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Dibujar con lápiz"] polyline').getAttribute('points').length>0`), 'un delta ajeno conserva el gesto');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x + 100, y: pt.y + 30, button: 'left', clickCount: 1 }); await p.wait(400);
      expect(name, await count(docId) === 1, 'el gesto concurrente se guarda una sola vez');
      await p.key('Escape');
      pt = await begin(p); await p.key('Escape');
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pt, button: 'left', clickCount: 1 }); await p.wait(100);
      expect(name, await count(docId) === 1, 'Escape durante gesto no inserta');
      pt = await begin(p);
      await p.eval(`(()=>{const svg=document.querySelector('[aria-label="Dibujar con lápiz"]');svg.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:1}));})()`);
      await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...pt, button: 'left', clickCount: 1 }); await p.wait(100);
      expect(name, await count(docId) === 1, 'pointercancel durante gesto no inserta');
      await p.key('Escape');
      await p.eval(`(()=>{window.__strokeSends=0;const original=WebSocket.prototype.send;WebSocket.prototype.send=function(data){let m;try{m=JSON.parse(data)}catch{}if(m?.type==='ops'&&m.intent==='Dibujar trazo'){window.__strokeSends++;if(window.__strokeSends===1){m.ops[0].node.type='invalid-review-type';data=JSON.stringify(m)}}return original.call(this,data)};window.__restoreStrokeSend=()=>WebSocket.prototype.send=original;})()`);
      try {
        pt = await begin(p);
        await p.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x + 100, y: pt.y + 30, button: 'left', clickCount: 1 }); await p.wait(400);
        expect(name, await p.eval<boolean>(`document.body.textContent.includes('Trazo conservado sin confirmación.')&&document.querySelector('[aria-label="Dibujar con lápiz"] polyline').getAttribute('points').length>0`), 'rechazo conserva puntos y ofrece recuperación');
        expect(name, await count(docId) === 1 && await p.eval<number>('window.__strokeSends') === 1, 'no hay replay automático');
        await shotAs(p, 's14-rejected-stroke');
        await p.clickText('Reintentar guardado'); await p.wait(350);
        expect(name, await count(docId) === 2 && await p.eval<number>('window.__strokeSends') === 2, 'reintento explícito guarda una vez');
      } finally { await p.eval('window.__restoreStrokeSend()'); }
      await p.key('Escape');
    } },
    's14-review-layout': { about: 'Gráficos fill adaptables, hit target agrupado y cambio de herramienta por paleta', timeout: 90000, run: async p => {
      const name = 's14-review-layout', docId = await seed(p);
      await rpc('batch', { docId, ops: [{ op: 'insert', node: { id: 'responsive-root', type: 'frame', width: 800, height: 400, layout: 'vertical', children: [{ id: 'fill-chart', type: 'frame', width: 'fill', height: 300, chart: { format: 'csv', source: 'Mes,Total\nA,1\nB,2', label: 'Mes', values: ['Total'], kind: 'bar' } }] } }, { op: 'insert', node: { id: 'group', type: 'group', x: 900, y: 0, children: [{ id: 'group-table', type: 'table', width: 300, height: 100, table: { columns: [1], rows: [['Seleccionable']], header: false } }] } }] }); await p.wait(200);
      await p.click('[data-layer-id="responsive-root"]'); await p.keyMod('@', 'Digit2', 50, 8); await p.wait(250);
      const widths = () => p.eval<number[]>(`['[data-jav-id="fill-chart"]','[data-jav-id="fill-chart"] svg'].map(s=>document.querySelector(s).getBoundingClientRect().width)`);
      const wide = await widths();
      expect(name, Math.abs(wide[0]!-wide[1]!)<1, 'SVG ocupa ancho fill inicial');
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'responsive-root', props: { width: 400 } }] }); await p.wait(200);
      const narrow = await widths();
      expect(name, Math.abs(narrow[0]!-narrow[1]!)<1 && Math.abs(narrow[0]!/wide[0]!-0.5)<0.02, 'SVG se adapta al cambio real de contenedor');
      await shotAs(p, 's14-fill-resized');
      await p.click('[data-layer-id="group"]'); await p.keyMod('@', 'Digit2', 50, 8); await p.wait(250);
      expect(name, await p.eval<boolean>(`(()=>{const el=document.querySelector('[data-jav-id="group-table"]'),r=el.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.closest('[data-jav-id]')?.getAttribute('data-jav-id')==='group-table'})()`), 'tabla agrupada recibe hit test de navegador');
      await p.click('button[aria-label="Dibujar"]'); await p.click('[role="menuitemradio"][aria-label="Lápiz"]'); await p.wait(150);
      await p.keyMod('k','KeyK',75,4); await p.wait(200);
      await p.click('[data-command="tool:rect"]'); await p.wait(100);
      expect(name, !await p.eval<boolean>(`!!document.querySelector('[aria-label="Dibujar con lápiz"]')`), 'paleta sale del modo dibujo');
      await p.key('Escape');
    } },
    's14-review-file': { about: 'Lectura tardía de archivo no pisa cambios del borrador', timeout: 90000, run: async p => {
      const name = 's14-review-file', docId = await seed(p);
      await rpc('batch', { docId, ops: [{ op: 'insert', node: { id: 'chart-review', type: 'frame', width: 400, height: 250, chart: { format: 'csv', source: 'Mes,Total\nA,1', label: 'Mes', values: ['Total'], kind: 'bar' } } }] }); await p.wait(200);
      await p.click('[data-layer-id="chart-review"]'); await p.wait(250);
      await p.eval(`(()=>{window.__oldFileText=File.prototype.text;File.prototype.text=function(){return new Promise(resolve=>window.__finishFile=resolve)};const dt=new DataTransfer();dt.items.add(new File(['Mes,Total\\nOld,5'],'old.csv'));const el=document.querySelector('input[type="file"][accept=".csv,.json"]');el.files=dt.files;el.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      try {
        await p.eval(`(()=>{const el=document.querySelector('[aria-label="Datos del gráfico"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Mes,Total\\nNuevo,42');el.dispatchEvent(new Event('input',{bubbles:true}));})()`); await p.wait(50);
        await p.eval(`window.__finishFile('Mes,Total\\nViejo,7')`); await p.wait(100);
        expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Datos del gráfico"]').value.includes('Nuevo,42')`), 'lectura tardía no reemplaza texto más reciente');
        await p.clickText('Guardar gráfico'); await p.wait(200);
        const result = await rpc<{ nodes: { chart: { source: string } }[] }>('getNodes', { docId, ids: ['chart-review'] });
        expect(name, result.nodes[0]!.chart.source.includes('Nuevo,42'), 'se persiste el borrador más reciente');
        await shotAs(p, 's14-file-late');
      } finally { await p.eval('File.prototype.text=window.__oldFileText'); }
    } },
  };
}
