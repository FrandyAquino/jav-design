import { starterDocument } from '../../src/core/library/starter.ts';
import type { JavDocument } from '../../src/core/model/types.ts';
import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';

/**
 * U6 · Comparar anchos y temas. Fixture sembrada: una raíz responsive con una banda fija de 700 px (desborda en
 * Móvil) y un texto `$tinta` que en Oscuro queda casi del color del fondo; y una raíz fija de 1200 px.
 */
export function compareFixture(): JavDocument {
  const doc = starterDocument();
  doc.name = 'QA anchos';
  doc.themes = [{ id: 'modo', name: 'Modo', modes: [{ id: 'claro', name: 'Claro' }, { id: 'oscuro', name: 'Oscuro' }] }];
  doc.variables = {
    tinta: { type: 'color', value: '#111827', axis: 'modo', values: { oscuro: '#2a2a2a' } },
    fondo: { type: 'color', value: '#ffffff', axis: 'modo', values: { oscuro: '#1c1c1c' } },
    peso: { type: 'number', value: 400, axis: 'modo', values: { oscuro: 900 } },
  };
  doc.pages[0]!.children = [
    { id: 'c-web', type: 'frame', name: 'Landing responsive', x: 0, y: 0, responsive: { enabled: true }, width: 1440, height: 'hug', layout: 'vertical', gap: 24, padding: 48, fill: '$fondo',
      breakpoints: { tablet: { padding: 24 }, mobile: { padding: 16, gap: 12 } },
      children: [
        { id: 'c-title', type: 'text', name: 'Titular', text: 'Comparar sin editar', width: 'fill', height: 'hug', fontSize: 48, fontWeight: 700, color: '$tinta', fontFamily: 'Arial', breakpoints: { mobile: { fontSize: 28 } } },
        { id: 'c-body', type: 'text', name: 'Cuerpo', text: 'El mismo árbol a tres anchos y dos modos.', width: 'fill', height: 'hug', fontSize: 16, color: '$tinta', fontFamily: 'Arial' },
        { id: 'c-band', type: 'frame', name: 'Banda fija', width: 700, height: 40, fill: '#2563eb' },
        // Negro al 10 %: sin modelar la opacidad daría 21:1; debe salir no evaluable.
        { id: 'c-faded', type: 'text', name: 'Texto tenue', text: 'Casi invisible', fontSize: 16, color: '#000000', opacity: 0.1, fontFamily: 'Arial' },
        // Fuente que el lienzo no ha usado (oculta en Desktop): la comparación no debe pedirla.
        // Imagen (omitida al comparar) con blanco detrás: el texto negro encima no puede darse por bueno.
        { id: 'c-imgbox', type: 'frame', name: 'Caja con imagen', width: 300, height: 'hug', padding: 8, fill: [{ type: 'image', src: '/u6-fondo.png' }, { type: 'solid', color: '#ffffff' }] as never,
          children: [{ id: 'c-imgtext', type: 'text', name: 'Sobre imagen', text: 'Sobre imagen', fontSize: 16, color: '#000000', fontFamily: 'Arial' }] },
        // Solo en Móvil: peso variable por modo de una familia web y texto en trazado con otra familia no usada.
        { id: 'c-weight', type: 'text', name: 'Peso variable', text: 'Peso por modo', fontSize: 18, color: '$tinta', fontFamily: 'Roboto', fontWeight: '$peso', visible: false, breakpoints: { mobile: { visible: true } } },
        { id: 'c-pathbox', type: 'frame', name: 'Caja trazado', width: 300, height: 60, visible: false, breakpoints: { mobile: { visible: true } }, children: [{ id: 'c-path', type: 'path', name: 'Texto en trazado', width: 300, height: 60, paths: [{ points: [{ x: 0, y: 50 }, { x: 150, y: 5 }, { x: 300, y: 50 }] }], viewBox: [0, 0, 300, 60], pathText: { text: 'Curva Pacifico', size: 18, font: 'Pacifico', color: '#0f172a', offset: 0 } }] },
        { id: 'c-font', type: 'text', name: 'Fuente nueva', text: 'Ωmega Lobster', fontSize: 20, color: '$tinta', fontFamily: 'Lobster', visible: false, breakpoints: { mobile: { visible: true } } },
      ] },
    { id: 'c-fixed', type: 'frame', name: 'Pantalla fija', x: 1600, y: 0, width: 1200, height: 600, fill: '#f1f5f9', layout: 'vertical', padding: 40,
      children: [{ id: 'c-fixed-title', type: 'text', name: 'Título fijo', text: 'Geometría diseñada', fontSize: 40, color: '#0f172a', fontFamily: 'Arial' }] },
  ];
  return doc;
}

export function statesResponsiveCompare(ctx: S8Ctx): Record<string, S8State> {
  const { rpc, expect, shotAs } = ctx;
  const dialog = `[data-jav-responsive-compare]`;
  const text = (p: Page) => p.eval<string>(`document.querySelector('${dialog}')?.textContent ?? ''`);
  const waitFor = async (p: Page, pred: string, ms = 60000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { if (await p.eval<boolean>(pred)) return true; await p.wait(150); }
    return false;
  };
  const inDialog = (p: Page, label: string) => p.eval<boolean>(`(()=>{const b=[...document.querySelectorAll('${dialog} button')].find(b=>b.textContent?.trim()===${JSON.stringify(label)});b?.click();return !!b;})()`);
  const statusIs = (re: string) => `/${re}/.test(document.querySelector('${dialog} [role="status"]')?.textContent ?? '')`;
  const toggleTheme = async (p: Page) => { await p.click('[data-jav-theme-toggle]'); await p.wait(500); };
  return {
    'responsive-compare': { about: 'U6: three profile widths × two modes, overflow/contrast, fixed viewport clip, cancel/stale/doc switch, zero ops', timeout: 240000, run: async (p) => {
      const name = 'responsive-compare';
      const { id: docId } = await rpc<{ id: string }>('importDocument', { content: JSON.stringify(compareFixture()), name: 'QA anchos', strict: true, open: true });
      const baseline = JSON.stringify(await rpc('exportHtml', { docId }));
      await p.reload(); await p.wait(600); await p.eval(ctx.watchOps); await p.tab('Diseño');
      await p.click('[data-layer-id="c-web"]'); await p.wait(300);
      expect(name, await p.clickText('Comparar anchos y temas'), 'entry button in responsive section');
      expect(name, await waitFor(p, `!!document.querySelector('${dialog}')`, 5000), 'lazy dialog opens');
      expect(name, await p.eval<boolean>(`document.activeElement?.type==='checkbox'`), 'focus lands on first mode');
      await shotAs(p, 'compare-open');
      await p.eval(`performance.setResourceTimingBufferSize(100000); window.__u6Before = performance.getEntriesByType('resource').length`);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación (lista|parcial)')), 'six previews finish');
      await p.wait(500);
      const requests = await p.eval<string[]>(`performance.getEntriesByType('resource').slice(window.__u6Before).map(e => e.name).filter(n => !n.startsWith('blob:') && !n.startsWith('data:'))`);
      expect(name, requests.length === 0, `no new requests during comparison ${JSON.stringify(requests.slice(0, 5))}`);
      const body = await text(p);
      expect(name, (await p.eval<number>(`document.querySelectorAll('${dialog} img[alt^="Vista previa"]').length`)) === 6, 'six images');
      const overflowCards = await p.eval<string[]>(`[...document.querySelectorAll('${dialog} section')].filter(s=>/Banda fija sale \\d+ px/.test(s.textContent)).map(s=>s.getAttribute('aria-label'))`);
      expect(name, JSON.stringify(overflowCards) === JSON.stringify(['Móvil · 390 px · Claro', 'Móvil · 390 px · Oscuro']), `seeded narrow overflow only at Móvil ${JSON.stringify(overflowCards)}`);
      expect(name, /Oscuro[\s\S]*Contraste insuficiente/.test(body), 'alternate mode contrast failure detected');
      expect(name, /Desktop · 1440 px · Claro[\s\S]*?Contraste AA: \d+ textos? evaluados? sin fallos/.test(body), 'light mode passes');
      const fadedCard = await p.eval<string>(`[...document.querySelectorAll('${dialog} section')].find(s => s.getAttribute('aria-label') === 'Desktop · 1440 px · Claro')?.textContent ?? ''`);
      expect(name, /No evaluable: \d+ textos? \(opacidad/.test(fadedCard) && !/Texto tenue/.test(fadedCard.split('No evaluable')[0] ?? ''), `opacity text is not evaluable, not a pass: ${fadedCard.slice(0, 300)}`);
      expect(name, /Móvil · 390 px · Claro[\s\S]*Fuente no cargada, medida con la reserva \(fidelidad desconocida\): [^.]*Lobster/.test(body), 'unused font falls back explicitly');
      expect(name, !fadedCard.includes('Lobster'), 'hidden text at Desktop is not reported as a fallback');
      expect(name, /fondo de imagen omitido/.test(fadedCard) && !/Sobre imagen/.test(fadedCard.split('No evaluable')[0] ?? ''), 'text over omitted image is unknown, not a pass');
      expect(name, /Móvil · 390 px · Claro[\s\S]*Fuente no cargada[^.]*Pacifico/.test(body), 'path text font gated');
      // El nombre de cada captura sale del tema real del editor, no del orden de los clics.
      const uiTheme = () => p.eval<string>(`document.body.dataset.javTheme ?? 'desconocido'`);
      await shotAs(p, `compare-responsive-${await uiTheme()}-ui`);
      await toggleTheme(p); await shotAs(p, `compare-responsive-${await uiTheme()}-ui`); await toggleTheme(p);
      // Sin fuente local de reserva: las vistas que la necesitan fallan de forma segura y no piden nada.
      await p.eval(`window.__javCompareNoLocalFallback = true; window.__u6Before = performance.getEntriesByType('resource').length`);
      await inDialog(p, 'Volver a comparar');
      expect(name, await waitFor(p, statusIs('Comparación (lista|parcial)')), 'no-fallback run finishes');
      const noFallback = await p.eval<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('${dialog} section')].map(s => [s.getAttribute('aria-label'), s.textContent]))`);
      expect(name, /No hay fuente local para la reserva/.test(noFallback['Móvil · 390 px · Claro'] ?? '') && /No hay fuente local/.test(noFallback['Móvil · 390 px · Oscuro'] ?? ''), 'mobile previews fail safely without local fallback');
      await shotAs(p, 'compare-no-local-fallback');
      const noFallbackRequests = await p.eval<string[]>(`performance.getEntriesByType('resource').slice(window.__u6Before).map(e => e.name).filter(n => !n.startsWith('blob:') && !n.startsWith('data:'))`);
      expect(name, noFallbackRequests.length === 0, `no requests without local fallback ${JSON.stringify(noFallbackRequests.slice(0, 5))}`);
      await p.eval(`delete window.__javCompareNoLocalFallback`);
      // Teclado: Escape cierra y devuelve el foco al disparador.
      await p.key('Escape', 'Escape', 27); await p.wait(600);
      const after = await p.eval<string>(`JSON.stringify({open:!!document.querySelector('${dialog}'),focus:document.activeElement?.outerHTML.slice(0,120)})`);
      expect(name, /"open":false/.test(after) && after.includes('Comparar anchos y temas'), `Escape closes, focus returns ${after}`);
      expect(name, (await ctx.takeOps(p)).length === 0, 'zero ops');
      expect(name, JSON.stringify(await rpc('exportHtml', { docId })) === baseline, 'baseline export unchanged');
      expect(name, await p.eval<boolean>(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="c-web"]')).width==='1440px'`), 'canvas edit profile untouched');

      // Raíz fija: no se redimensiona, el recorte del viewport se muestra.
      await p.click('[data-layer-id="c-fixed"]'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación (lista|parcial)')), 'fixed previews finish');
      const fixed = await text(p);
      expect(name, fixed.includes('Recorte del viewport: 810 px fuera (geometría diseñada)') && fixed.includes('Recorte del viewport: 432 px fuera'), 'fixed viewport clip explicit');
      expect(name, fixed.includes('Fija: geometría diseñada, sin redimensionar.'), 'fixed retains geometry');
      await shotAs(p, 'compare-fixed');
      // Narrow window: the grid stays usable.
      await p.viewport(900, 900); await p.wait(300); await shotAs(p, 'compare-fixed-narrow'); await p.viewport();

      // Cancelar en curso.
      await inDialog(p, 'Volver a comparar'); await p.wait(60);
      await inDialog(p, 'Cancelar');
      expect(name, await waitFor(p, statusIs('cancelada'), 15000), 'cancel ends run');
      expect(name, (await text(p)).includes('No capturada'), 'remaining marked not captured');
      await shotAs(p, 'compare-cancelled');

      // Obsoleto: una revisión ajena durante la comparación.
      await inDialog(p, 'Volver a comparar'); await p.wait(60);
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'c-fixed-title', props: { fontSize: 41 } }] });
      expect(name, await waitFor(p, statusIs('ya no corresponden'), 20000), 'revision change marks stale');
      await shotAs(p, 'compare-stale');
      await p.key('Escape', 'Escape', 27); await p.wait(200);

      // Cambio de documento con la hoja abierta: se cierra y cancela sin errores.
      await p.click('[data-layer-id="c-web"]'); await p.wait(200);
      await p.clickText('Comparar anchos y temas'); await p.wait(300); await inDialog(p, 'Comparar'); await p.wait(60);
      const other = await rpc<{ id: string }>('importDocument', { content: JSON.stringify(starterDocument()), name: 'Otro', strict: true, open: false });
      await rpc('openDocument', { id: other.id }); await p.wait(1200);
      expect(name, await p.eval<boolean>(`!document.querySelector('${dialog}')`), 'doc switch unmounts and cancels');
      expect(name, await p.eval<boolean>(`!document.querySelector('[data-jav-stage]')`), 'stage released');
      expect(name, (await ctx.takeOps(p)).length === 0, 'zero ops after all flows');
      ctx.notes[name] = 'Real Chrome, isolated docs. Overflow/contrast measured in stage DOM; images/gradients reported as not evaluable. Not native Electron acceptance.';
    } },
  };
}
