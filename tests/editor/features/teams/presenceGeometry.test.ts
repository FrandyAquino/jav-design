import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { blankDocument } from '../../../../src/core/library/starter.ts';
import { clipPolygon, overlayRootKind, presenceLabels, rootFlashes } from '../../../../src/editor/features/teams/presenceGeometry.ts';
import { framePresenceModel } from '../../../../src/editor/features/teams/teamModel.ts';
import { PresenceMarks } from '../../../../src/editor/features/teams/TeamPresenceOverlay.tsx';

const rect = (x: number, y: number, w: number, h: number) =>
  [{x,y}, {x:x+w,y}, {x:x+w,y:y+h}, {x,y:y+h}];

test('etiquetas externas sin colisiones, incluidas las bandas de título y las reglas', () => {
  const frames = Array.from({ length: 5 }, (_, i) => ({ id: 'f'+i, points: rect(28 + i*168, 80, 144, 240) }));
  const labels = presenceLabels(frames, 900, 440, 24);
  assert.equal(labels.size, 5);
  for (const [id, a] of labels) {
    assert.ok(a.left >= 24 && a.top >= 24 && a.left+a.width <= 896 && a.top+a.height <= 436);
    const bounds = rect(a.left, a.top, a.width, a.height);
    for (const { points: [p] } of frames) assert.deepEqual(clipPolygon(bounds, rect(p.x, p.y-20, 144, 260)), []);
    for (const [other, b] of labels) if (id !== other) {
      assert.deepEqual(clipPolygon(bounds, rect(b.left, b.top, b.width, b.height)), []);
    }
  }
});

test('rotación, recorte y scroll desplazan el contorno en px CSS y la etiqueta cambia de lado', () => {
  for (const dpr of [1, 2]) {
    const rotated = [{x:160,y:80}, {x:280,y:200}, {x:160,y:320}, {x:40,y:200}];
    for (const dy of [0, 100]) {
      const points = clipPolygon(rotated.map(p => ({x:p.x*dpr, y:(p.y-dy)*dpr})), rect(0, 0, 300*dpr, 300*dpr))
        .map(p => ({x:p.x/dpr,y:p.y/dpr}));
      const label = presenceLabels([{id:'a',points}], 300, 360, 4).get('a')!;
      assert.equal(label.top, dy ? 224 : 32);
      assert.deepEqual(clipPolygon(points, rect(label.left, label.top, label.width, label.height)), []);
    }
  }
});

const entry = {
  agent: 'Nova · Diseñador', docId: 'd', pageId: 'p', action: 'Capturando', frameId: 'f0', nodeIds: ['f0'],
  at: 50, expiresAt: 100, reading: true, scan: { id: 'c', method: 'screenshot', phase: 'start' } as const,
};
const geometry = { frames: [{ id: 'f0', points: rect(0,0,128,96) }], width: 128, height: 96, missing: [] };
const visible = framePresenceModel([], {}, { other: { ...entry, agent: 'Sol', reading: false }, reader: entry }, {}, 'd', 'p', 90);

test('sin espacio se conserva el nombre accesible y el color del lector, sin relleno ni movimiento en reduce', () => {
  const draw = (reduce: boolean) => renderToStaticMarkup(createElement(PresenceMarks, { geometry, visible, reduce, inset: 4 }));
  const reduced = draw(true);
  assert.match(reduced, /data-presence-label="hidden"/);
  assert.match(reduced, /data-agent-scan="f0"/);
  assert.match(reduced, /stroke:var\(--color-role-ui\)/);
  assert.match(reduced, /stroke-width="1"/);
  assert.match(reduced, /fill="none"/);
  assert.match(reduced, /Nova · Diseñador/);
  assert.match(reduced, /Sol/);
  assert.doesNotMatch(reduced, /animate|gradient/i);
  assert.match(reduced, /lucide-scan-eye/, 'la lectura conserva una señal estática');
  assert.match(draw(false), /<animate attributeName="stroke-opacity"/);
});

test('fin de lectura, renovación, caducidad, desconexión y cambio de página retiran solo lo obsoleto', () => {
  const done = { ...entry, expiresAt: 120, scan: { ...entry.scan, phase: 'done' as const } };
  for (const [now, page, connected, expected] of [[100,'p',true,1],[120,'p',true,0],[110,'q',true,0],[110,'p',false,0]] as const) {
    const current = framePresenceModel([], {}, connected ? { reader: done, expired: entry } : {}, {}, 'd', page, now);
    const html = renderToStaticMarkup(createElement(PresenceMarks, { geometry, visible: current, reduce: false, inset: 4 }));
    assert.equal((html.match(/data-agent-frame/g) ?? []).length, expected);
    assert.doesNotMatch(html, /data-agent-scan|animate/);
  }
});

test('una marca sin geometría informa de la incidencia sin dibujar y desaparece al recuperar el destino', () => {
  const draw = (missing: string[]) => renderToStaticMarkup(createElement(PresenceMarks, {
    geometry: missing.length ? { ...geometry, frames: [], missing } : geometry, visible, reduce: false, inset: 4,
  }));
  assert.match(draw(['f0']), /Sin ubicación/);
  assert.doesNotMatch(draw(['f0']), /polygon/);
  assert.doesNotMatch(draw([]), /Sin ubicación/);
});

test('cinco escrituras, instancias y varias páginas dan un destello por raíz vigente', () => {
  const doc = blankDocument('Prueba');
  const children = Array.from({ length: 5 }, (_, i) => ({ type: 'rect' as const, id: 'n'+i }));
  doc.pages[0].children = [{ type:'frame', id:'a', children: [{ type:'frame', id:'b', children }] },
    { type:'instance', id:'inst', ref:'a' }];
  doc.pages.push({ id:'other', name:'Otra', children:[{type:'rect',id:'off'}] });
  const flash = Object.fromEntries([...children.map(n => n.id), 'inst/b/n0', 'off', 'deleted'].map((id, i) => [id, { agent: id, until: 100+i }]));
  assert.deepEqual([...rootFlashes(doc, doc.pages[0].id, flash, 90)], [
    ['a', { agent:'n4', until:104 }], ['inst', { agent:'inst/b/n0', until:105 }],
  ]);
  assert.deepEqual([...rootFlashes(doc, doc.pages[0].id, flash, 105)], []);
});

test('la etiqueta de una única lectura respeta el primer texto de un vecino sin actividad', () => {
  const a = { id:'a', points:rect(30,200,260,200) };
  const roots = [{ r:{x:30,y:140,w:260,h:48} }];
  const label = presenceLabels([a], 320, 500, 4, roots).get('a')!;
  assert.equal(label.top, 404);
  assert.deepEqual(clipPolygon(rect(30,140,260,48),rect(label.left,label.top,label.width,label.height)), []);
});

test('texto suelto y nota reservan su espacio solo durante la presencia, sin crear títulos', () => {
  const frame = { id:'f', points:rect(30,200,260,200) };
  const content = [{ type:'text' as const }, { type:'frame' as const, note:true }];
  assert.equal(overlayRootKind({type:'frame'}, true), 'label');
  assert.deepEqual(content.map(n=>overlayRootKind(n, false)), ['skip', 'skip']);
  const obstacles = content.filter(n=>overlayRootKind(n, true)==='obstacle')
    .map((_,i)=>({r:{x:30,y:i?404:140,w:260,h:48}}));
  assert.equal(obstacles.length, 2);
  assert.equal(presenceLabels([frame],320,500,4,obstacles).size,0);
});

test('cinco destinos anidados comparten una banda exterior en orden visual y se adaptan a la anchura', () => {
  const frames = Array.from({length:5}, (_,i)=>({id:'s'+i,rootId:'f',points:rect(94+i*24,190,20,18)})).reverse();
  const roots = [{id:'f',r:{x:80,y:100,w:148,h:160}}];
  for(const width of [778,298]){
    const labels=presenceLabels(frames,width,532,24,roots);
    assert.deepEqual([...labels.keys()],['s0','s1','s2','s3','s4']);
    for(const [id,a] of labels){
      assert.ok(a.left>=68 && a.left+a.width<=width && a.top>=24 && a.top+a.height<=532);
      const box=rect(a.left,a.top,a.width,a.height);
      assert.deepEqual(clipPolygon(box,rect(80,80,148,180)),[]);
      for (const [other,b] of labels) if(id!==other)assert.deepEqual(clipPolygon(box,rect(b.left,b.top,b.width,b.height)),[]);
    }
  }
});

test('la banda anidada respeta otras raíces y el título incluso si hay sitio arriba', () => {
  const roots=[{id:'f',r:{x:120,y:120,w:160,h:240}},{id:'neighbour',r:{x:100,y:60,w:200,h:40}}];
  const frames=[{id:'child',rootId:'f',points:rect(160,180,64,32)}];
  assert.equal(presenceLabels(frames,500,500,4,roots).get('child')?.top,364);
});

test('un viewport colapsado no genera columnas negativas ni marcas fuera de los límites', () => {
  const roots=[{id:'f',r:{x:0,y:100,w:60,h:100}}];
  const child={id:'child',rootId:'f',points:rect(10,110,40,40)};
  for(const width of [0, 10, 60, 68, 80])assert.equal(presenceLabels([child],width,400,24,roots).size,0);
});
