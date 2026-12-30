import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';

// U14 · presets de entrega: guardar, cargar en otro frame (revisión obligatoria), aplicar checklist confirmado,
// almacén dañado, claro/oscuro y ancho/estrecho.
const setValue = (p: Page, sel: string, v: string) => p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`).then(() => p.wait(80));
const choose = (p: Page, sel: string, text: string) => p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const o=[...e.options].find(o=>o.textContent===${JSON.stringify(text)});e.value=o.value;e.dispatchEvent(new Event('change',{bubbles:true}));e.scrollIntoView({block:'center'});})()`).then(() => p.wait(150));
// Tecla real con texto (activa botones y casillas como el teclado físico).
const press = async (p: Page, key: 'Enter' | ' ' | 'Tab', code: string, vk: number) => {
  const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
  await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, ...(text && { text }) });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk });
  await p.wait(150);
};
const theme = async (p: Page, t: 'light' | 'dark') => {
  await p.eval(`(()=>{const b=document.querySelector('[aria-label^="Cambiar a tema"]');if(document.body.getAttribute("data-jav-theme")!==${JSON.stringify(t)})b?.click();})()`);
  await p.wait(900);
};

export function statesU14HandoffPresets(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  return {
    'handoff-presets': { about: 'U14: presets locales de entrega con revisión antes de aplicar', timeout: 120000, run: async (p) => {
      const name = 'handoff-presets';
      const { id: docId } = await rpc<{ id: string }>('createDocument', { name: 'U14 presets aislado', template: 'blank' });
      await rpc('batch', { docId, ops: [
        { op: 'insert', node: { id: 'pa', name: 'Checkout', type: 'frame', width: 480, height: 360, fill: '#f8fafc', devRequirements: [{ id: 'r1', text: 'El botón principal se ve sin desplazar' }, { id: 'r2', text: 'Foco visible en todos los controles' }] } },
        { op: 'insert', node: { id: 'pb', name: 'Perfil', type: 'frame', x: 560, width: 480, height: 360, fill: '#f1f5f9' } },
      ] });
      await p.eval(`localStorage.removeItem('jav.handoff.presets')`);
      await p.reload(); await p.wait(600); await p.eval(ctx.watchOps);
      await p.move(0, 0); await p.tab('Dev'); await p.click('[data-layer-id="pa"]'); await p.wait(200);
      await p.click('[data-jav-handoff-pick]'); await p.wait(500);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets]')`), 'sección de presets visible con destino fijado');
      await p.clickText('React + Tailwind');
      await setValue(p, '[data-jav-handoff-presets] input', 'Checkout web');
      await p.click('[data-jav-preset-save]'); await p.wait(150);
      const stored = await p.eval<string>(`localStorage.getItem('jav.handoff.presets')`);
      expect(name, !!stored && stored.includes('Foco visible') && !/module|receipt|accepted|consumer/.test(stored), 'preset guardado sin autoridad');
      await theme(p, 'light'); await shotAs(p, 'handoff-presets-saved-light');
      // Otro frame: cargar solo revisa, nada se escribe hasta confirmar.
      await p.clickText('HTML + CSS');
      await p.click('[data-layer-id="pb"]'); await p.wait(150); await p.click('[data-jav-handoff-pick]'); await p.wait(500);
      await ctx.takeOps(p);
      await choose(p, '[data-jav-preset-select]', 'Checkout web');
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-preset-root]')?.dataset.javPresetRoot==='other'`), 'raíz distinta señalada; se usa la actual');
      expect(name, (await ctx.takeOps(p)).length === 0, 'cargar el preset no envía ops');
      await shotAs(p, 'handoff-presets-review-light');
      await theme(p, 'dark'); await shotAs(p, 'handoff-presets-review-dark');
      const codeIs = (fmt: 'react' | 'html') => p.eval<boolean>(`(()=>{const t=document.querySelector('[data-jav-dev-panel] pre[aria-label="Código de la capa"]')?.textContent??'';const react=/export default|className=|style=\\{\\{/.test(t);return ${JSON.stringify(fmt)}==='react'?react:(t.startsWith('<')&&!react)})()`);
      const waitCode = async (fmt: 'react' | 'html') => { for (let i = 0; i < 30; i++) { if (await codeIs(fmt)) return true; await p.wait(100); } return false; };
      expect(name, await waitCode('html'), `formato actual exacto: HTML + CSS antes de aplicar`);
      // Teclado: Cancelar devuelve el foco al selector y conserva el formato.
      await p.eval(`[...document.querySelectorAll('[data-jav-preset-review] button')].find(b=>b.textContent==='Cancelar').focus()`);
      await press(p, 'Enter', 'Enter', 13); await p.wait(150);
      expect(name, await p.eval<boolean>(`document.activeElement===document.querySelector('[data-jav-preset-select]')`), `Cancelar devuelve el foco al selector (${await p.eval<string>(`document.activeElement?.outerHTML.slice(0,80)`)})`);
      await choose(p, '[data-jav-preset-select]', 'Checkout web');
      await p.eval(`document.querySelector('[data-jav-preset-write]').focus()`); await press(p, ' ', 'Space', 32); await p.wait(80);
      await press(p, 'Tab', 'Tab', 9); await p.wait(80);
      expect(name, await p.eval<boolean>(`document.activeElement?.hasAttribute('data-jav-preset-apply')&&document.querySelector('[data-jav-preset-write]').checked`), 'Espacio marca la casilla y Tab lleva a Aplicar');
      await shotAs(p, 'handoff-presets-focus-dark');
      // Rechazo del servidor: el formato no cambia (sin aplicar a medias) y el error se conserva.
      await p.eval(`(()=>{const o=WebSocket.prototype.send;window.__u14Send=o;WebSocket.prototype.send=function(d){try{const m=JSON.parse(d);if(m.type==='ops'&&m.intent==='Aplicar preset de entrega'){m.ops[0].expectedRequirements='"x"';return o.call(this,JSON.stringify(m));}}catch{}return o.call(this,d)};})()`);
      await press(p, 'Enter', 'Enter', 13); await p.wait(900);
      await p.eval(`WebSocket.prototype.send=window.__u14Send`);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets] [role="alert"]')?.textContent.includes('No se aplicó')&&!!document.querySelector('[data-jav-preset-review]')`), 'rechazo visible y la revisión sigue abierta');
      expect(name, await waitCode('html'), 'rechazo: el formato sigue en HTML + CSS');
      const rejected = await rpc<{ nodes: { devRequirements?: unknown[] }[] }>('getNodes', { docId, ids: ['pb'] });
      expect(name, !rejected.nodes[0]?.devRequirements, 'rechazo: el frame no cambió');
      await shotAs(p, 'handoff-presets-error-dark');
      await p.click('[data-jav-preset-apply]'); await p.wait(500);
      const read = await rpc<{ nodes: { devRequirements?: { text: string; layer?: string }[] }[] }>('getNodes', { docId, ids: ['pb'] });
      expect(name, read.nodes[0]?.devRequirements?.length === 2 && read.nodes[0].devRequirements.every((r) => !r.layer), 'checklist escrito con op confirmada en la raíz actual');
      expect(name, await waitCode('react'), 'formato exacto React + Tailwind tras la confirmación');
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-handoff-presets] [role="status"]')?.textContent.includes('Preset aplicado')&&document.activeElement===document.querySelector('[data-jav-preset-select]')`), `aviso de éxito conservado y foco devuelto (${await p.eval<string>(`(document.querySelector('[data-jav-handoff-presets] [role="status"]')?.textContent??'-')+' | '+document.activeElement?.outerHTML.slice(0,90)`)})`);
      // Obsoleto: otro actor cambia los requisitos durante la revisión.
      await p.clickText('HTML + CSS'); await choose(p, '[data-jav-preset-select]', 'Checkout web');
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'pb', props: { devRequirements: [{ id: 'r9', text: 'Cambio ajeno' }] } }] }); await p.wait(500);
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-preset-apply]')?.disabled===true&&document.querySelector('[data-jav-preset-review] [role="alert"]')?.textContent.includes('cambiaron')`), 'revisión obsoleta bloquea Aplicar');
      await shotAs(p, 'handoff-presets-stale-dark');
      await p.clickText('Cancelar');
      // Borrar con almacenamiento que falla: el preset sigue y el error no se borra.
      await choose(p, '[data-jav-preset-select]', 'Checkout web');
      await p.eval(`(()=>{const s=Storage.prototype;window.__u14Set=[s.setItem,s.removeItem];s.setItem=s.removeItem=function(){throw new Error('cuota')};})()`);
      await p.click('[data-jav-handoff-presets] button[aria-label^="Borrar el preset"]'); await p.wait(150);
      await p.eval(`(()=>{const s=Storage.prototype;[s.setItem,s.removeItem]=window.__u14Set;})()`);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets] [role="alert"]')?.textContent.includes('No se pudo guardar')&&!!document.querySelector('[data-jav-preset-review]')&&[...document.querySelector('[data-jav-preset-select]').options].some(o=>o.textContent==='Checkout web')`), 'fallo al borrar: preset conservado y error visible');
      await p.clickText('Cancelar');
      // Confirmación retrasada: la elección manual (ABA) o el cambio de destino mientras espera mandan sobre el preset.
      const holdAck = (ms: number) => p.eval(`(()=>{const o=WebSocket.prototype.send;window.__u14Hold=o;WebSocket.prototype.send=function(d){try{const m=JSON.parse(d);if(m.type==='ops'&&m.intent==='Aplicar preset de entrega'){setTimeout(()=>o.call(this,d),${ms});return;}}catch{}return o.call(this,d)};})()`);
      const release = () => p.eval(`WebSocket.prototype.send=window.__u14Hold`);
      const resetPb = () => rpc('batch', { docId, ops: [{ op: 'update', id: 'pb', props: { devRequirements: null } }] }).then(() => p.wait(400));
      const startApply = async () => { await choose(p, '[data-jav-preset-select]', 'Checkout web'); await p.click('[data-jav-preset-write]'); await p.click('[data-jav-preset-apply]'); await p.wait(100); };
      await resetPb(); await holdAck(1200); await startApply();
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-preset-apply]')?.textContent==='Aplicando…'`), 'pendiente: Aplicando…');
      await p.clickText('React + Tailwind'); await p.clickText('HTML + CSS'); // ABA manual
      await p.wait(1600); await release();
      expect(name, await waitCode('html'), 'ABA manual durante la espera: el formato elegido a mano se conserva');
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets] [role="status"]')?.textContent.includes('El formato no cambió')`), 'aviso honesto: checklist aplicado sin cambiar formato');
      const abaRead = await rpc<{ nodes: { devRequirements?: unknown[] }[] }>('getNodes', { docId, ids: ['pb'] });
      expect(name, abaRead.nodes[0]?.devRequirements?.length === 2, 'el checklist confirmado sí se escribió (sin reintento)');
      await shotAs(p, 'handoff-presets-manual-wins-dark');
      await resetPb(); await holdAck(1200); await startApply();
      await p.click('[data-layer-id="pa"]'); await p.wait(150); await p.click('[data-jav-handoff-pick]'); // cambio de destino: desmonta el anterior
      await p.wait(1700); await release();
      expect(name, await waitCode('html'), 'cambio de destino durante la espera: el formato de la nueva entrega no cambia');
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-handoff-flow] p')?.textContent.includes('Checkout')`), 'la navegación no se bloquea: la entrega nueva es Checkout');
      await p.click('[data-layer-id="pb"]'); await p.wait(150); await p.click('[data-jav-handoff-pick]'); await p.wait(400);
      await resetPb(); await holdAck(600); await startApply(); await p.wait(1000); await release();
      expect(name, await waitCode('react'), 'mismo destino y sin elección manual: la confirmación retrasada aplica el formato');
      await p.clickText('HTML + CSS');
      // Plegar y volver a abrir mientras espera: manda la petición más reciente, en los dos órdenes.
      const toggleBlock = () => p.click('section[aria-label="Entregar al proyecto"] > h3 button').then(() => p.wait(400));
      await setValue(p, '[data-jav-handoff-presets] input', 'Solo HTML'); await p.click('[data-jav-preset-save]'); await p.wait(150);
      await resetPb(); await holdAck(5000); await startApply();
      await toggleBlock(); await toggleBlock();
      await release(); // la petición nueva sale ya; la antigua sigue retenida y llega después
      await choose(p, '[data-jav-preset-select]', 'Solo HTML');
      expect(name, await p.eval<boolean>(`document.querySelector('[data-jav-preset-apply]')?.disabled===true`), 'sin cambios marcados no hay nada que aplicar');
      await p.click('[data-jav-preset-write]'); await p.click('[data-jav-preset-apply]'); await p.wait(500);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets] [role="status"]')?.textContent.includes('Preset aplicado')`), `petición actual con formato igual: éxito veraz a través de la puerta (${await p.eval<string>(`[...document.querySelectorAll('[data-jav-handoff-presets] [role]')].map(e=>e.getAttribute('role')+':'+e.textContent).join(' || ')`)})`);
      await p.wait(4500);
      expect(name, await waitCode('html'), 'la confirmación antigua tras la nueva no cambia el formato a React');
      await p.wait(100); const latestRead = await rpc<{ nodes: { devRequirements?: unknown[] }[] }>('getNodes', { docId, ids: ['pb'] });
      expect(name, latestRead.nodes[0]?.devRequirements?.length === 2, 'checklist de la petición nueva escrito una vez; la antigua no lo reescribe');
      await resetPb(); await holdAck(800); await startApply();
      await toggleBlock(); await p.wait(1300); await release(); await toggleBlock();
      expect(name, await waitCode('html'), 'confirmación llegada con la sección plegada: el formato no cambia');
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets]')&&!document.querySelector('[data-jav-preset-review]')`), 'al reabrir no queda una revisión pendiente');
      await shotAs(p, 'handoff-presets-collapse-dark');
      await p.viewport(900, 760); await p.wait(250);
      await choose(p, '[data-jav-preset-select]', 'Checkout web');
      expect(name, await p.eval<boolean>(`(()=>{const panel=document.querySelector('[aria-label="Panel derecho"]');return !panel||panel.scrollWidth<=panel.clientWidth+1})()`), 'sin desborde en estrecho');
      await shotAs(p, 'handoff-presets-narrow-dark');
      await theme(p, 'light'); await shotAs(p, 'handoff-presets-narrow-light'); await p.viewport();
      // Almacén dañado: se ignora y se ofrece restablecer.
      await p.eval(`localStorage.setItem('jav.handoff.presets','{"version":1,"presets":[{"id":"x","name":"x","format":"sh"}]}')`);
      await p.reload(); await p.wait(600);
      await p.tab('Dev'); await p.click('[data-layer-id="pa"]'); await p.wait(150); await p.click('[data-jav-handoff-pick]'); await p.wait(500);
      expect(name, await p.eval<boolean>(`!!document.querySelector('[data-jav-handoff-presets] [role="alert"]')&&!document.querySelector('[data-jav-preset-select]')`), 'almacén dañado avisado y no aplicado');
      await shotAs(p, 'handoff-presets-corrupt-light');
      await p.eval(`localStorage.removeItem('jav.handoff.presets')`);
    } },
  };
}
