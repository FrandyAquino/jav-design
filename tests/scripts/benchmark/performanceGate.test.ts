import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSelectionReport, validatePromptReport, validateDragReport, validateTimingBudgets } from '../../../scripts/benchmark/performanceGate.ts';
const runtime = { kind: 'chrome', version: 'Chrome/Test' };
const ids = (n: number) => Array.from({ length: n }, (_, i) => `perf-root-${i}`);
function selection() {
  const phase = (n: number) => ({ wallMs: 100, cpuMs: 20, scriptMs: 10, layoutMs: 5, heapMB: 40, maxFrameMs: 20, framesOver33: 0, frameSamples: 10, mounted: 100, selectionBoxes: n + 5, selectionIds: ids(n) });
  return { complete: true, count: 20, selected: 5, dev: false, profile: false, runtime, errors: [], results: { 'select-subset': phase(5), 'selected-idle': phase(5), 'selected-hover': phase(5), marquee: phase(20) } };
}
function prompt() { return { completed: true, selected: 5, capture: true, changeSelection: false, agentSelection: false, runtime, errors: [], selectionResult: { wallMs: 100, cpuMs: 20 }, result: { ref: "test-ref", diagnostics: { ref: "test-ref", status: "accepted", captureMs: 10, uploadMs: 5, preparationMs: 5, sentMs: 20, ackMs: 30, responseObservedMs: 40, server: { preparationMs: 1, queueWaitMs: 0, providerStartupMs: 2, firstResponseMs: 3 } }, click: 10, sent: 30, ack: 40, clickToSendMs: 20, clickToAckMs: 30, cpuMs: 20, scriptMs: 10, layoutMs: 5, attachments: 1, fakeInvocations: 1, styles: 100, clones: 100, canvasEncodeMs: 0, frames: [16, 17], longTasks: [], captureImage: { bytes: 200, width: 100, height: 100 } } }; }
const checkNames = ['preserva el frame al presionar sobre su contenido', 'observa al menos diez cuadros en movimiento', 'borde alineado antes de pintar cada cuadro del arrastre', 'mueve el frame completo', 'contorno y frame permanecen unidos', 'un clic sin arrastrar sigue eligiendo el hijo', 'revisión ajena conserva la posición provisional', 'soltar después del cambio ajeno guarda el movimiento', 'un deshacer revierte solo el movimiento', 'deshacer conserva el cambio ajeno', 'Escape cancela sin guardar', 'sin errores JavaScript', 'sin advertencias de sincronización React'];
function drag() { return { completed: true, ok: true, targetZoom: 1, cpuRate: 1, runtime, errors: [], checks: checkNames.map(name => ({ name, passed: true })), motionSamples: Array.from({ length: 12 }, (_, i) => ({ time: i * 16, root: { x: i, y: i, w: 100, h: 100 }, overlay: { x: i, y: i, w: 100, h: 100 }, error: 0 })) }; }
test('acepta evidencia completa de entrada real, captura y movimiento', () => { validateSelectionReport(selection(), 5); validatePromptReport(prompt(), 5); validateDragReport(drag()); });
test('rechaza selección parcial, fases ausentes, IDs ajenos y métricas inválidas', () => {
  for (const mutate of [(r: ReturnType<typeof selection>) => { r.complete = false; }, (r: ReturnType<typeof selection>) => { delete (r.results as Record<string, unknown>).marquee; }, (r: ReturnType<typeof selection>) => { r.results['select-subset'].selectionIds[0] = 'other'; }, (r: ReturnType<typeof selection>) => { r.results.marquee.frameSamples = 0; }, (r: ReturnType<typeof selection>) => { r.results['selected-idle'].cpuMs = NaN; }, (r: ReturnType<typeof selection>) => { r.results.marquee.selectionBoxes = 5; }]) { const r = selection(); mutate(r); assert.throws(() => validateSelectionReport(r, 5)); }
  assert.throws(() => validateSelectionReport(selection(), 10));
});
test('rechaza envío sin captura, sin ack, proveedor falso duplicado o medidas vacías', () => {
  for (const mutate of [(r: ReturnType<typeof prompt>) => { r.capture = false; }, (r: ReturnType<typeof prompt>) => { r.completed = false; }, (r: ReturnType<typeof prompt>) => { r.result.attachments = 0; }, (r: ReturnType<typeof prompt>) => { r.result.captureImage.bytes = 0; }, (r: ReturnType<typeof prompt>) => { r.result.fakeInvocations = 2; }, (r: ReturnType<typeof prompt>) => { r.result.ack = -1; }, (r: ReturnType<typeof prompt>) => { r.result.frames = []; }, (r: ReturnType<typeof prompt>) => { r.result.cpuMs = Infinity; }]) { const r = prompt(); mutate(r); assert.throws(() => validatePromptReport(r, 5)); }
});
test('rechaza drag con ok engañoso, checks ausentes, muestras inmóviles o borde atrasado', () => {
  for (const mutate of [(r: ReturnType<typeof drag>) => { r.checks[0]!.passed = false; }, (r: ReturnType<typeof drag>) => { r.checks = []; }, (r: ReturnType<typeof drag>) => { r.motionSamples = []; }, (r: ReturnType<typeof drag>) => { r.motionSamples.forEach(s => { s.root.x = 0; s.root.y = 0; }); }, (r: ReturnType<typeof drag>) => { r.motionSamples[1]!.error = 2; }, (r: ReturnType<typeof drag>) => { r.motionSamples[1]!.overlay.x = 99; }]) { const r = drag(); mutate(r); assert.throws(() => validateDragReport(r)); }
});
test('presupuesto explícito rechaza regresión, límite inválido y métrica ausente', () => {
  validateTimingBudgets({ selectionCpuMs: 20, promptAckMs: 30 }, { selectionCpuMs: 25, promptAckMs: 40 });
  assert.throws(() => validateTimingBudgets({ selectionCpuMs: 30 }, { selectionCpuMs: 25 }));
  assert.throws(() => validateTimingBudgets({}, { selectionCpuMs: 25 }));
  assert.throws(() => validateTimingBudgets({ selectionCpuMs: 20 }, { selectionCpuMs: 0 }));
  assert.throws(() => validateTimingBudgets({ selectionCpuMs: NaN }, { selectionCpuMs: 25 }));
});

test('diagnóstico exige ref del envío y fases completas hasta respuesta real del CLI falso', () => {
  for (const mutate of [(r: ReturnType<typeof prompt>) => { r.result.diagnostics.ref = 'other'; }, (r: ReturnType<typeof prompt>) => { r.result.diagnostics.captureMs = -1; }, (r: ReturnType<typeof prompt>) => { r.result.diagnostics.server.firstResponseMs = NaN; }, (r: ReturnType<typeof prompt>) => { delete (r.result.diagnostics.server as Record<string, unknown>).providerStartupMs; }]) { const r = prompt(); mutate(r); assert.throws(() => validatePromptReport(r, 5)); }
});
