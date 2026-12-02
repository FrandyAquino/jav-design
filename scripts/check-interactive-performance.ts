/** Regresión Chrome aislada. Construir dist antes; no permite documentos ni proveedores de la persona. */
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, writeFile, rm, copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { findChrome, chromeVersion } from './benchmark/chrome.ts';
import { ROOT } from './benchmark/harness.ts';
import { performanceFixture } from './benchmark/performanceFixture.ts';
import { validateSelectionReport, validatePromptReport, validateDragReport, validateTimingBudgets } from './benchmark/performanceGate.ts';

const options = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  const key = process.argv[i]!, value = process.argv[i + 1];
  if (!['--out', '--dist', '--budgets'].includes(key) || !value || value.startsWith('--') || options.has(key)) throw new Error('Opciones: --out carpeta --dist carpeta --budgets archivo.json');
  options.set(key, value);
}
if (process.env.JAV_BENCH_DESKTOP || process.env.JAV_DEV) throw new Error('Esta regresión exige Chrome y bundle de producción');
const out = resolve(options.get('--out') ?? `.factory/interactive-performance/${Date.now()}`);
const dist = resolve(options.get('--dist') ?? join(ROOT, 'dist'));
await mkdir(out, { recursive: true });
if ((await readdir(out)).length) throw new Error('La carpeta de salida debe estar vacía para no mezclar evidencia de ejecuciones');
const budgets: Record<string, number> | null = options.has('--budgets') ? JSON.parse(await readFile(resolve(options.get('--budgets')!), 'utf8')) : null;
const temporary = await mkdtemp(join(tmpdir(), 'jav-interactive-ci-'));
const metrics: Record<string, number> = {};
const phases: string[] = [];
let ok = false, failure: string | undefined, browserVersion: string | null = null;
async function run(script: string, args: string[]): Promise<void> {
  console.log(`Ejecutando ${script} ${args.includes('--selected') ? args[args.indexOf('--selected') + 1] : ''}`);
  await new Promise<void>((accept, reject) => {
    let stderr = '';
    const child = spawn(process.execPath, ['--import', 'tsx', join(ROOT, 'scripts', script), '--dist', dist, ...args], { cwd: ROOT, env: { ...process.env, JAV_FONTS_OFFLINE: '1' }, stdio: ['ignore', 'ignore', 'pipe'] });
    child.stderr.on('data', (data: Buffer) => { if (stderr.length < 2048) stderr += data.toString('utf8').slice(0, 2048 - stderr.length); });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      const detail = stderr.split(/\r?\n/).map(line => line.trim()).find(line => /^(?:\w*Error\b|FALLA:)/.test(line))
        ?.replace(/(?:[A-Za-z]:\\|\/)[^\s"'<>]+/g, '[ruta]').slice(0, 400);
      if (code === 0) accept();
      else reject(new Error(`${script}: código ${code}, señal ${signal ?? 'ninguna'}${detail ? ` · ${detail}` : ''}`));
    });
  });
}
async function report(path: string): Promise<unknown> { return JSON.parse(await readFile(path, 'utf8')); }
try {
  const chrome = findChrome(); browserVersion = chromeVersion(chrome);
  if (!browserVersion) throw new Error('No se pudo verificar la versión de Chrome');
  process.env.CHROME_PATH = chrome;
  const fixture = join(temporary, 'fixture.jav');
  await writeFile(fixture, JSON.stringify(performanceFixture()), { mode: 0o600 });
  for (const selected of [5, 10, 20]) {
    const selectionPath = join(temporary, `selection-${selected}.json`);
    await run('benchmark-multi-selection.ts', ['--doc', fixture, '--page', '1', '--selected', String(selected), '--out', selectionPath]);
    Object.assign(metrics, validateSelectionReport(await report(selectionPath), selected));
    phases.push(`selection-${selected}`);
    const promptPath = join(temporary, `prompt-${selected}.json`);
    await run('benchmark-prompt-send.ts', ['--doc', fixture, '--page', '1', '--selected', String(selected), '--capture', 'on', '--save-image', '--require-diagnostics', '--out', promptPath]);
    Object.assign(metrics, validatePromptReport(await report(promptPath), selected));
    await copyFile(join(temporary, `prompt-${selected}.png`), join(out, `capture-${selected}.png`));
    phases.push(`prompt-${selected}`);
  }
  const dragOut = join(temporary, 'drag');
  try {
    await run('qa-canvas-drag.ts', ['--motion', '--zoom', '1', '--cpu', '1', '--out', dragOut]);
  } finally {
    // El fixture es sintético; conservar geometría/checks incluso en rojo, sin rutas de procesos ni consola.
    const raw = await report(join(dragOut, 'report.json')).catch(() => null) as Record<string, unknown> | null;
    if (raw) {
      const runtime = raw.runtime as Record<string, unknown>;
      await writeFile(join(out, 'drag-report.json'), JSON.stringify({ completed: raw.completed, ok: raw.ok, targetZoom: raw.targetZoom, cpuRate: raw.cpuRate,
        checks: raw.checks, states: raw.states, motionSamples: raw.motionSamples,
        runtime: { kind: runtime.kind, version: runtime.version, platform: runtime.platform, arch: runtime.arch, viewport: runtime.viewport } }, null, 2));
    }
  }
  validateDragReport(await report(join(dragOut, 'report.json')));
  await copyFile(join(dragOut, 'arrastre-concurrente.png'), join(out, 'drag.png'));
  phases.push('drag-motion');
  if (budgets) validateTimingBudgets(metrics, budgets);
  ok = true;
} catch (error) {
  failure = error instanceof Error ? error.message : 'Error desconocido';
  process.exitCode = 1;
} finally {
  // Solo métricas y capturas del fixture: sin rutas locales, prompts, IDs de adjuntos ni logs del proveedor.
  try {
    await writeFile(join(out, 'report.json'), JSON.stringify({ version: 1, ok, failure, runtime: { node: process.version, chrome: browserVersion, platform: process.platform, arch: process.arch }, fixture: { roots: 20, instances: 600, selected: [5, 10, 20] }, phases, timingPolicy: budgets ? 'explicit-budgets' : 'diagnostic-only', budgets, metrics }, null, 2));
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
console.log(ok ? `Regresión interactiva completa: ${out}` : `Regresión interactiva fallida: ${failure}`);
