import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';

// U14 · presets de entrega: guardar, cargar en otro frame (revisión obligatoria), aplicar checklist confirmado,
// almacén dañado, claro/oscuro y ancho/estrecho.
const setValue = (p: Page, sel: string, v: string) => p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(v)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`).then(() => p.wait(80));
const choose = (p: Page, sel: string, text: string) => p.eval(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});const o=[...e.options].find(o=>o.textContent===${JSON.stringify(text)});e.value=o.value;e.dispatchEvent(new Event('change',{bubbles:true}));e.scrollIntoView({block:'center'});})()`).then(() => p.wait(150));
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
      await p.click('[data-jav-preset-write]'); await p.click('[data-jav-preset-apply]'); await p.wait(400);
      const read = await rpc<{ nodes: { devRequirements?: { text: string; layer?: string }[] }[] }>('getNodes', { docId, ids: ['pb'] });
      expect(name, read.nodes[0]?.devRequirements?.length === 2 && read.nodes[0].devRequirements.every((r) => !r.layer), 'checklist escrito con op confirmada en la raíz actual');
      expect(name, await p.eval<boolean>(`document.querySelector('[aria-label="Formato dev"] [aria-checked="true"], [aria-label="Formato dev"] [aria-pressed="true"]')?.textContent?.includes('React')??true`), 'formato local aplicado');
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
