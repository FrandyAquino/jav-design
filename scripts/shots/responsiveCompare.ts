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
        { id: 'c-table', type: 'table', name: 'Tabla de precios', width: 300, height: 80, fontFamily: 'Roboto', fontWeight: 700, visible: false, breakpoints: { mobile: { visible: true } }, table: { columns: [1, 1], rows: [['Plan', 'Precio'], ['Base', '10']], header: true } },
        // Casos del revisor: familia con otra caja, mayúsculas por textTransform, espacios tipográficos y tabla larga con Ω al final.
        { id: 'c-case', type: 'text', name: 'Caja distinta', text: 'pacifico en minúsculas', fontSize: 16, color: '$tinta', fontFamily: 'pacifico', visible: false, breakpoints: { mobile: { visible: true } } },
        { id: 'c-upper', type: 'text', name: 'Mayúsculas', text: 'transformado ǆ', textTransform: 'uppercase', fontWeight: 650, fontSize: 16, color: '$tinta', fontFamily: 'Lobster', visible: false, breakpoints: { mobile: { visible: true } } },
        { id: 'c-spaces', type: 'text', name: 'Espacios', text: 'a\u00a0b\u2009c\u202fd', fontSize: 16, color: '$tinta', fontFamily: 'NoExiste', visible: false, breakpoints: { mobile: { visible: true } } },
        { id: 'c-longtable', type: 'table', name: 'Tabla larga', width: 300, height: 40, fontFamily: 'Roboto', visible: false, breakpoints: { mobile: { visible: true } }, table: { columns: [1], rows: [['x'.repeat(1900)], ['x'.repeat(1900)], ['x'.repeat(1900)], ['Ω final']], header: false } },
        { id: 'c-font', type: 'text', name: 'Fuente nueva', text: 'Lobster nuevo', fontSize: 20, color: '$tinta', fontFamily: 'Lobster', visible: false, breakpoints: { mobile: { visible: true } } },
      ] },
    // Familia inexistente con glifos cirílicos: su cadena cae a "Inter Variable", cuyo subconjunto no está cargado.
    { id: 'c-glyph', type: 'frame', name: 'Glifo sin cargar', x: 0, y: 2600, responsive: { enabled: true }, width: 600, height: 'hug', padding: 24, fill: '#ffffff', layout: 'vertical',
      children: [{ id: 'c-glyph-t', type: 'text', name: 'Texto cirílico', text: 'Жизнь и слово', fontSize: 24, color: '#000000', fontFamily: 'NoExiste', visible: false, breakpoints: { mobile: { visible: true } } }, { id: 'c-glyph-base', type: 'text', name: 'Base', text: 'Visible en todos', fontSize: 16, color: '#000000', fontFamily: 'Arial' }] },
    // Raíz fija alta: la miniatura queda limitada por el alto y el sombreado debe medirse sobre la imagen pintada.
    { id: 'c-tall', type: 'frame', name: 'Pantalla alta', x: 3000, y: 0, width: 1200, height: 3000, fill: '#e2e8f0', layout: 'vertical', padding: 40,
      children: [{ id: 'c-tall-title', type: 'text', name: 'Título alto', text: 'Raíz fija alta', fontSize: 48, color: '#0f172a' }] },
    // Más alta que el tope de raster (4000 px): el bloque rojo alineado abajo no debe aparecer en la franja recortada.
    { id: 'c-huge', type: 'frame', name: 'Pantalla enorme', x: 4400, y: 0, width: 1200, height: 6000, fill: '#e2e8f0', layout: 'vertical', justify: 'end', padding: 40,
      children: [{ id: 'c-huge-foot', type: 'frame', name: 'Pie rojo', width: 'fill', height: 300, fill: '#ff0000' }] },
    // 41 tablas visibles: la lista de no evaluables se acota a 40 pero el total se informa.
    { id: 'c-tables', type: 'frame', name: 'Muchas tablas', x: 5800, y: 0, width: 400, height: 'hug', layout: 'vertical', gap: 2, fill: '#ffffff',
      children: Array.from({ length: 41 }, (_, i) => ({ id: `c-t${i}`, type: 'table', width: 300, height: 30, table: { columns: [1], rows: [[`Fila ${i}`]], header: false } })) },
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
  const loadedFaces = (p: Page) => p.eval<string[]>(`[...document.fonts].filter(f => f.status !== 'unloaded').map(f => f.family + '|' + f.weight + '|' + f.style + '|' + f.unicodeRange).sort()`);
  const newRequests = (p: Page) => p.eval<string[]>(`performance.getEntriesByType('resource').slice(window.__u6Before).map(e => e.name).filter(n => !n.startsWith('blob:') && !n.startsWith('data:'))`);
  /** Cajas de miniatura y sombreado por tarjeta, en px de pantalla. */
  const thumbGeometry = (p: Page) => p.eval<{ label: string; img: number[]; box: number[]; shade: number[] | null; natural: number[] }[]>(`[...document.querySelectorAll('${dialog} section')].filter(s => s.querySelector('[data-jav-compare-thumb]')).map(s => { const r = e => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom]; }; const img = s.querySelector('[data-jav-compare-thumb] img'); const shade = s.querySelector('[data-jav-compare-viewport]'); return { label: s.getAttribute('aria-label'), img: r(img), box: r(s.querySelector('[data-jav-compare-thumb]')), shade: shade ? r(shade) : null, natural: [img.naturalWidth, img.naturalHeight] }; })`);
  /** La imagen llena su caja sin bandas, con su proporción, y el sombreado empieza en ancho/1200 de la imagen y acaba en su borde. */
  const checkTall = (geometry: Awaited<ReturnType<typeof thumbGeometry>>) => geometry.map((g) => {
    const [l, t, r, b] = g.img, w = r - l, h = b - t;
    const close = (a: number, c: number, tol = 1.5) => Math.abs(a - c) <= tol;
    const fills = g.box.every((v, i) => close(v, g.img[i]!));
    const ratio = close(w / h, g.natural[0]! / g.natural[1]!, 0.02);
    const width = Number(/(\d+) px/.exec(g.label)![1]);
    const shadeOk = width >= 1200 ? g.shade === null : !!g.shade && close(g.shade[0]!, l + (w * width) / 1200, 2.5) && close(g.shade[2]!, r) && close(g.shade[1]!, t) && close(g.shade[3]!, b);
    return { label: g.label, ok: fills && ratio && shadeOk && h <= 321, fills, ratio, shadeOk, h: Math.round(h) };
  });
  /** Clic en una capa del panel tras desplazarla a la vista (la lista crece con las fixtures). */
  const pick = async (p: Page, id: string) => {
    // Lista virtualizada: se recorre su contenedor desde arriba hasta que la fila existe.
    const found = await p.eval<boolean>(`(async () => { const any = document.querySelector('[data-layer-id]'); let box = any?.parentElement; while (box && !(box.scrollHeight > box.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement; if (box) box.scrollTop = 0; for (let i = 0; i < 60; i++) { const el = document.querySelector('[data-layer-id="${id}"]'); if (el) { el.scrollIntoView({ block: 'center' }); return true; } if (!box) return false; box.scrollTop += box.clientHeight * 0.8; await new Promise(r => requestAnimationFrame(() => r(null))); } return false; })()`);
    await p.wait(150);
    return found && p.click(`[data-layer-id="${id}"]`);
  };
  const statusIs = (re: string) => `/${re}/.test(document.querySelector('${dialog} [role="status"]')?.textContent ?? '')`;
  const toggleTheme = async (p: Page) => { await p.click('[data-jav-theme-toggle]'); await p.wait(500); };
  return {
    'responsive-compare': { about: 'U6: three profile widths × two modes, overflow/contrast, fixed viewport clip, cancel/stale/doc switch, zero ops', timeout: 240000, run: async (p) => {
      const name = 'responsive-compare';
      const { id: docId } = await rpc<{ id: string }>('importDocument', { content: JSON.stringify(compareFixture()), name: 'QA anchos', strict: true, open: true });
      const baseline = JSON.stringify(await rpc('exportHtml', { docId }));
      await p.reload(); await p.wait(600); await p.eval(ctx.watchOps); await p.tab('Diseño');
      await pick(p, 'c-web'); await p.wait(300);
      expect(name, await p.clickText('Comparar anchos y temas'), 'entry button in responsive section');
      expect(name, await waitFor(p, `!!document.querySelector('${dialog}')`, 5000), 'lazy dialog opens');
      expect(name, await p.eval<boolean>(`document.activeElement?.type==='checkbox'`), 'focus lands on first mode');
      await shotAs(p, 'compare-open');
      await p.eval(`performance.setResourceTimingBufferSize(100000); window.__u6Before = performance.getEntriesByType('resource').length`);
      const facesBefore = await loadedFaces(p);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación (lista|parcial)')), 'six previews finish');
      await p.wait(500);
      const requests = await newRequests(p);
      expect(name, requests.length === 0, `no new requests during comparison ${JSON.stringify(requests.slice(0, 5))}`);
      // Segunda prueba, independiente de la caché HTTP: ninguna cara de fuente pasa a cargando o cargada.
      const facesAfter = await loadedFaces(p);
      expect(name, JSON.stringify(facesAfter) === JSON.stringify(facesBefore), `no font face loaded by the comparison ${JSON.stringify(facesAfter.filter(f => !facesBefore.includes(f)).slice(0, 5))}`);
      expect(name, (await p.eval<number>(`document.querySelectorAll('style[data-jav-compare-fonts]').length`)) === 0, 'system font rule removed after the run');
      expect(name, /fuentes genéricas del sistema[\s\S]*fidelidad tipográfica desconocida/.test(await text(p)), 'typographic approximation disclosed on cards');
      const body = await text(p);
      expect(name, (await p.eval<number>(`document.querySelectorAll('${dialog} img[alt^="Vista previa"]').length`)) === 6, 'six images');
      const overflowCards = await p.eval<string[]>(`[...document.querySelectorAll('${dialog} section')].filter(s=>/Banda fija sale \\d+ px/.test(s.textContent)).map(s=>s.getAttribute('aria-label'))`);
      expect(name, JSON.stringify(overflowCards) === JSON.stringify(['Móvil · 390 px · Claro', 'Móvil · 390 px · Oscuro']), `seeded narrow overflow only at Móvil ${JSON.stringify(overflowCards)}`);
      expect(name, /Oscuro[\s\S]*Contraste insuficiente/.test(body), 'alternate mode contrast failure detected');
      expect(name, /Desktop · 1440 px · Claro[\s\S]*?Contraste AA: \d+ textos? evaluados? sin fallos/.test(body), 'light mode passes');
      const fadedCard = await p.eval<string>(`[...document.querySelectorAll('${dialog} section')].find(s => s.getAttribute('aria-label') === 'Desktop · 1440 px · Claro')?.textContent ?? ''`);
      expect(name, /No evaluable: \d+ textos? \(opacidad/.test(fadedCard) && !/Texto tenue/.test(fadedCard.split('No evaluable')[0] ?? ''), `opacity text is not evaluable, not a pass: ${fadedCard.slice(0, 300)}`);
      expect(name, /fondo de imagen omitido/.test(fadedCard) && !/Sobre imagen/.test(fadedCard.split('No evaluable')[0] ?? ''), 'text over omitted image is unknown, not a pass');
      const mobileCard = await p.eval<string>(`[...document.querySelectorAll('${dialog} section')].find(s => s.getAttribute('aria-label') === 'Móvil · 390 px · Claro')?.textContent ?? ''`);
      expect(name, /tabla: contraste no medido/.test(mobileCard) && /texto en trazado: contraste no medido/.test(mobileCard), `table/path text listed as not evaluated ${mobileCard.slice(0, 400)}`);
      await p.eval(`[...document.querySelectorAll('${dialog} section')].find(s => s.getAttribute('aria-label') === 'Móvil · 390 px · Claro')?.scrollIntoView({ block: 'start' })`);
      await p.wait(200);
      await shotAs(p, 'compare-mobile-cards');
      // El nombre de cada captura sale del tema real del editor, no del orden de los clics.
      const uiTheme = () => p.eval<string>(`document.body.dataset.javTheme ?? 'desconocido'`);
      await shotAs(p, `compare-responsive-${await uiTheme()}-ui`);
      await toggleTheme(p); await shotAs(p, `compare-responsive-${await uiTheme()}-ui`); await toggleTheme(p);
      // Teclado: Escape cierra y devuelve el foco al disparador.
      await p.key('Escape', 'Escape', 27); await p.wait(600);
      const after = await p.eval<string>(`JSON.stringify({open:!!document.querySelector('${dialog}'),focus:document.activeElement?.outerHTML.slice(0,120)})`);
      expect(name, /"open":false/.test(after) && after.includes('Comparar anchos y temas'), `Escape closes, focus returns ${after}`);
      expect(name, (await ctx.takeOps(p)).length === 0, 'zero ops');
      expect(name, JSON.stringify(await rpc('exportHtml', { docId })) === baseline, 'baseline export unchanged');
      expect(name, await p.eval<boolean>(`getComputedStyle(document.querySelector('[data-jav-world] [data-jav-id="c-web"]')).width==='1440px'`), 'canvas edit profile untouched');

      // Glifo de un subconjunto web sin cargar con familia inexistente: se rechaza o va a la reserva local, sin pedir nada.
      await pick(p, 'c-glyph'); await p.wait(300);
      // Un glifo de una cara de "Inter Variable" declarada pero sin cargar (el primer punto de su unicode-range).
      const glyphChar = await p.eval<string>(`(() => { for (const f of document.fonts) { if (f.family.replace(/["']/g, '') !== 'Inter Variable' || f.status !== 'unloaded') continue; const m = /U\\+([0-9A-F]+)/i.exec(f.unicodeRange); if (m) { const c = String.fromCodePoint(parseInt(m[1], 16)); if (!document.fonts.check('400 16px "Inter Variable"', c)) return c; } } return ''; })()`);
      expect(name, glyphChar !== '', 'precondition: an unloaded Inter Variable subset exists');
      await rpc('batch', { docId, ops: [{ op: 'update', id: 'c-glyph-t', props: { text: `Glifo ${glyphChar}${glyphChar}` } }] }); await p.wait(400);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await p.eval(`window.__u6Before = performance.getEntriesByType('resource').length`);
      const glyphFacesBefore = await loadedFaces(p);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación lista')), 'glyph previews finish');
      expect(name, JSON.stringify(await loadedFaces(p)) === JSON.stringify(glyphFacesBefore), 'no font face loaded by the glyph run');
      const glyphRequests = await newRequests(p);
      expect(name, glyphRequests.length === 0, `no requests for uncached glyph subset ${JSON.stringify(glyphRequests.slice(0, 5))}`);
      const outcome = await p.eval<Record<string, string>>(`Object.fromEntries([...document.querySelectorAll('${dialog} section')].map(s => [s.getAttribute('aria-label'), s.querySelector('img') ? 'capturada' : 'sin imagen']))`);
      expect(name, Object.keys(outcome).length === 6 && Object.values(outcome).every((v) => v === 'capturada'), `uncached glyph: all six previews render with system fonts ${JSON.stringify(outcome)}`);
      ctx.notes[`${name}-glyph`] = `glifo U+${glyphChar.codePointAt(0)!.toString(16).toUpperCase()}`;
      expect(name, await p.eval<boolean>(`!document.fonts.check('400 16px "Inter Variable"', ${JSON.stringify(glyphChar)})`), 'subset still not loaded afterwards');
      await shotAs(p, 'compare-uncached-glyph');
      await p.key('Escape', 'Escape', 27); await p.wait(300);
      expect(name, (await ctx.takeOps(p)).length === 0, 'zero ops after glyph run');

      // Raíz fija: no se redimensiona, el recorte del viewport se muestra.
      await pick(p, 'c-fixed'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación (lista|parcial)')), 'fixed previews finish');
      const fixed = await text(p);
      expect(name, fixed.includes('Recorte del viewport: 810 px fuera (geometría diseñada)') && fixed.includes('Recorte del viewport: 432 px fuera'), 'fixed viewport clip explicit');
      expect(name, fixed.includes('Fija: geometría diseñada, sin redimensionar.'), 'fixed retains geometry');
      await shotAs(p, 'compare-fixed');
      await p.key('Escape', 'Escape', 27); await p.wait(300);
      // Raíz fija alta en ventana ancha y estrecha: geometría del sombreado sobre la imagen real.
      await pick(p, 'c-tall'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación lista')), 'tall fixed previews finish');
      for (const [label, size] of [['wide', null], ['narrow', [900, 900]]] as const) {
        if (size) { await p.viewport(size[0], size[1]); await p.wait(400); }
        const checks = checkTall(await thumbGeometry(p));
        expect(name, checks.length === 6 && checks.every((c) => c.ok), `tall fixed shade matches rendered image (${label}) ${JSON.stringify(checks.filter((c) => !c.ok))}`);
        await p.eval(`[...document.querySelectorAll('${dialog} section')].find(s => s.getAttribute('aria-label')?.startsWith('Tablet'))?.scrollIntoView({ block: 'start' })`);
        await p.wait(200);
        await shotAs(p, `compare-tall-fixed-${label}`);
      }
      await p.viewport(); await p.wait(300);
      await p.key('Escape', 'Escape', 27); await p.wait(300);
      // Raíz de 6000 px: la franja de 4000 se recorta sin relayout (el pie rojo de abajo queda fuera).
      await pick(p, 'c-huge'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación lista')), 'huge fixed previews finish');
      const redShare = await p.eval<number[]>(`Promise.all([...document.querySelectorAll('${dialog} [data-jav-compare-thumb] img')].map(async (img) => { await img.decode(); const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d'); x.drawImage(img, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let red = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] < 60 && d[i + 2] < 60) red++; return red / (d.length / 4); }))`);
      expect(name, redShare.length === 6 && redShare.every((r) => r === 0), `bottom-aligned content stays outside the 4000 px crop ${JSON.stringify(redShare)}`);
      expect(name, /Miniatura recortada a 4000 px de alto de 6000/.test(await text(p)), 'crop disclosed');
      await shotAs(p, 'compare-huge-fixed');
      await p.key('Escape', 'Escape', 27); await p.wait(300);
      await pick(p, 'c-tables'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      expect(name, await waitFor(p, statusIs('Comparación lista')), 'tables previews finish');
      const tablesCard = await p.eval<string>(`[...document.querySelectorAll('${dialog} section')][0]?.textContent ?? ''`);
      expect(name, /No evaluable: 40 textos/.test(tablesCard) && /Contraste no medido en 1 superficie más/.test(tablesCard), `41 tables: 40 listed and 1 more disclosed ${tablesCard.slice(0, 300)}`);
      await p.key('Escape', 'Escape', 27); await p.wait(300);
      await pick(p, 'c-fixed'); await p.wait(300);
      await p.clickText('Comparar anchos y temas'); await p.wait(300);
      await inDialog(p, 'Comparar');
      await waitFor(p, statusIs('Comparación lista'));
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
      await pick(p, 'c-web'); await p.wait(200);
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
