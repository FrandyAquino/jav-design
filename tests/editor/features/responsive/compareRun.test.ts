import assert from 'node:assert/strict';
import { test } from 'node:test';
import { planComparison } from '../../../../src/core/model/responsiveCompare.ts';
import { runComparison, type CellState } from '../../../../src/editor/features/responsive/compareRun.ts';

const themes = [{ id: 'modo', name: 'Modo', modes: [{ id: 'claro', name: 'Claro' }, { id: 'oscuro', name: 'Oscuro' }] }];
const cells = planComparison({ themes }, [{ axisId: 'modo', modeId: 'claro', label: 'Claro' }, { axisId: 'modo', modeId: 'oscuro', label: 'Oscuro' }]);

function harness() {
  const log: [string, CellState<string>['status']][] = [];
  let active = 0, maxActive = 0;
  return {
    log,
    get maxActive() { return maxActive; },
    onCell: (key: string, s: CellState<string>) => { log.push([key, s.status]); },
    capture: async (cell: { key: string }, signal: AbortSignal) => {
      active++; maxActive = Math.max(maxActive, active);
      try {
        await new Promise((r, j) => { const t = setTimeout(r, 2); signal.addEventListener('abort', () => { clearTimeout(t); j(signal.reason); }, { once: true }); });
        return cell.key;
      } finally { active--; }
    },
  };
}

test('seis vistas en serie, nunca dos a la vez', async () => {
  const h = harness();
  const end = await runComparison({ cells, capture: h.capture, onCell: h.onCell, isStale: () => false, signal: new AbortController().signal });
  assert.equal(end, 'done');
  assert.equal(h.maxActive, 1);
  assert.equal(h.log.filter(([, s]) => s === 'done').length, 6);
});

test('cancelar detiene la vista en curso y marca las restantes', async () => {
  const h = harness(), abort = new AbortController();
  const onCell = (key: string, s: CellState<string>) => { h.onCell(key, s); if (s.status === 'done') abort.abort(); };
  const end = await runComparison({ cells, capture: h.capture, onCell, isStale: () => false, signal: abort.signal });
  assert.equal(end, 'cancelled');
  assert.deepEqual(h.log.filter(([, s]) => s === 'cancelled').length, 5);
});

test('cambiar de documento o revisión deja el resultado obsoleto y no publica la vista en curso', async () => {
  const h = harness();
  let docId = 'a';
  const capture = async (cell: { key: string }, signal: AbortSignal) => { const r = await h.capture(cell, signal); if (cell.key === cells[1]!.key) docId = 'b'; return r; };
  const end = await runComparison({ cells, capture, onCell: h.onCell, isStale: () => docId !== 'a', signal: new AbortController().signal });
  assert.equal(end, 'stale');
  assert.deepEqual(h.log.filter(([, s]) => s === 'done').map(([k]) => k), [cells[0]!.key]);
  assert.equal(h.log.filter(([, s]) => s === 'cancelled').length, 5);
});

test('un fallo deja la comparación parcial y el plazo por vista se informa', async () => {
  const h = harness();
  const capture = async (cell: { key: string }, signal: AbortSignal) => {
    if (cell.key === cells[0]!.key) throw new Error('La raíz no llegó a montarse.');
    if (cell.key === cells[1]!.key) return new Promise<string>((_, j) => signal.addEventListener('abort', () => j(signal.reason), { once: true }));
    return h.capture(cell, signal);
  };
  const states: Record<string, CellState<string>> = {};
  const end = await runComparison({ cells, capture, onCell: (k, s) => { states[k] = s; }, isStale: () => false, signal: new AbortController().signal, cellTimeoutMs: 20 });
  assert.equal(end, 'partial');
  assert.deepEqual(states[cells[0]!.key], { status: 'error', message: 'La raíz no llegó a montarse.' });
  assert.deepEqual(states[cells[1]!.key], { status: 'error', message: 'Se agotó el tiempo de esta vista.' });
  assert.equal(states[cells[5]!.key]!.status, 'done');
});

test('el plazo total corta las vistas restantes', async () => {
  const h = harness();
  let t = 0;
  const end = await runComparison({ cells, capture: async (c, s) => { t += 100; return h.capture(c, s); }, onCell: h.onCell, isStale: () => false, signal: new AbortController().signal, totalTimeoutMs: 150, now: () => t });
  assert.equal(end, 'timeout');
  assert.equal(h.log.filter(([, s]) => s === 'done').length, 2);
});

test('un resultado que llega tras cancelar u obsoleto se libera, nunca se publica', async () => {
  const disposed: string[] = [];
  const abort = new AbortController();
  // Captura que ignora la señal y resuelve tarde, como un raster que no se puede interrumpir.
  const late = async (cell: { key: string }) => { if (cell.key === cells[0]!.key) abort.abort(); await new Promise((r) => setTimeout(r, 2)); return cell.key; };
  const states: Record<string, string> = {};
  const end = await runComparison({ cells, capture: late, onCell: (k, s) => { states[k] = s.status; }, dispose: (r) => disposed.push(r), isStale: () => false, signal: abort.signal });
  assert.equal(end, 'cancelled');
  assert.deepEqual(disposed, [cells[0]!.key]);
  assert.ok(Object.values(states).every((s) => s !== 'done'));

  const gone: string[] = [];
  let doc = 1;
  const end2 = await runComparison({ cells, capture: async (c) => { doc = 2; return c.key; }, onCell: () => {}, dispose: (r) => gone.push(r), isStale: () => doc !== 1, signal: new AbortController().signal });
  assert.equal(end2, 'stale');
  assert.deepEqual(gone, [cells[0]!.key]);
});
