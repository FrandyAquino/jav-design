import assert from 'node:assert/strict';

type Report = Record<string, unknown>;
function object(value: unknown): Report { assert.ok(value && typeof value === 'object' && !Array.isArray(value), 'falta objeto de evidencia'); return value as Report; }
function array(value: unknown): unknown[] { assert.ok(Array.isArray(value), 'falta lista de evidencia'); return value; }
function number(value: unknown, positive = false): number { assert.ok(typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0), 'métrica ausente o inválida'); return value; }
function common(value: unknown): Report {
  const report = object(value), runtime = object(report.runtime);
  assert.equal(runtime.kind, 'chrome'); assert.ok(typeof runtime.version === 'string' && runtime.version.length > 0);
  assert.deepEqual(report.errors, []); return report;
}
export function validatePromptDiagnostics(value: unknown, ref: unknown, capture: boolean): Record<string, number> {
  const diagnostic = object(value), server = object(diagnostic.server);
  assert.ok(typeof ref === 'string' && ref.length > 0); assert.equal(diagnostic.ref, ref); assert.equal(diagnostic.status, 'accepted');
  const metrics: Record<string, number> = {};
  for (const key of ['preparationMs', 'sentMs', 'ackMs', 'responseObservedMs', ...(capture ? ['captureMs', 'uploadMs'] : [])]) metrics[`editor.${key}`] = number(diagnostic[key]);
  for (const key of ['preparationMs', 'queueWaitMs', 'providerStartupMs', 'firstResponseMs']) metrics[`server.${key}`] = number(server[key]);
  assert.ok(Number(diagnostic.ackMs) >= Number(diagnostic.sentMs));
  assert.ok(Number(diagnostic.responseObservedMs) >= Number(diagnostic.sentMs));
  return metrics;
}
export function validateSelectionReport(value: unknown, selected: number): Record<string, number> {
  const report = common(value);
  assert.equal(report.complete, true); assert.equal(report.count, 20); assert.equal(report.selected, selected);
  assert.equal(report.dev, false); assert.equal(report.profile, false);
  const results = object(report.results), metrics: Record<string, number> = {};
  for (const phase of ['select-subset', 'selected-idle', 'selected-hover', 'marquee']) {
    const row = object(results[phase]), count = phase === 'marquee' ? 20 : selected;
    assert.equal(row.selectionBoxes, count + 5);
    assert.deepEqual([...array(row.selectionIds)].sort(), Array.from({ length: count }, (_, i) => `perf-root-${i}`).sort());
    number(row.frameSamples, true); number(row.mounted, true); number(row.heapMB, true); number(row.framesOver33);
    for (const key of ['wallMs', 'cpuMs', 'scriptMs', 'layoutMs', 'maxFrameMs']) metrics[`selection.${selected}.${phase}.${key}`] = number(row[key]);
  }
  return metrics;
}
export function validatePromptReport(value: unknown, selected: number): Record<string, number> {
  const report = common(value), result = object(report.result), selection = object(report.selectionResult);
  assert.equal(report.completed, true); assert.equal(report.selected, selected); assert.equal(report.capture, true);
  assert.equal(report.changeSelection, false); assert.equal(report.agentSelection, false);
  assert.equal(result.error, undefined); assert.equal(result.attachments, 1); assert.equal(result.fakeInvocations, 1);
  const image = object(result.captureImage);
  number(image.bytes, true); number(image.width, true); number(image.height, true);
  assert.ok(number(result.ack) >= number(result.sent) && number(result.sent) >= number(result.click));
  assert.equal(result.clickToSendMs, Number(result.sent) - Number(result.click));
  assert.equal(result.clickToAckMs, Number(result.ack) - Number(result.click));
  const frames = array(result.frames); assert.ok(frames.length > 0); frames.forEach(frame => number(frame, true));
  for (const task of array(result.longTasks)) { number(object(task).start); number(object(task).duration); }
  for (const key of ['styles', 'clones', 'canvasEncodeMs']) number(result[key]);
  number(selection.wallMs); number(selection.cpuMs);
  const metrics: Record<string, number> = {};
  for (const key of ['clickToSendMs', 'clickToAckMs', 'cpuMs', 'scriptMs', 'layoutMs']) metrics[`prompt.${selected}.${key}`] = number(result[key]);
  for (const [key, duration] of Object.entries(validatePromptDiagnostics(result.diagnostics, result.ref, true))) metrics[`prompt.${selected}.${key}`] = duration;
  return metrics;
}
const dragChecks = ['preserva el frame al presionar sobre su contenido', 'observa al menos diez cuadros en movimiento', 'borde alineado antes de pintar cada cuadro del arrastre', 'mueve el frame completo', 'contorno y frame permanecen unidos', 'un clic sin arrastrar sigue eligiendo el hijo', 'revisión ajena conserva la posición provisional', 'soltar después del cambio ajeno guarda el movimiento', 'un deshacer revierte solo el movimiento', 'deshacer conserva el cambio ajeno', 'Escape cancela sin guardar', 'sin errores JavaScript', 'sin advertencias de sincronización React'];
export function validateDragReport(value: unknown): void {
  const report = common(value); assert.equal(report.completed, true); assert.equal(report.ok, true);
  assert.equal(report.targetZoom, 1); assert.equal(report.cpuRate, 1);
  const checks = array(report.checks).map(object);
  for (const name of dragChecks) assert.equal(checks.filter(check => check.name === name && check.passed === true).length, 1, name);
  assert.ok(checks.every(check => check.passed === true));
  const samples = array(report.motionSamples).map(object); let moving = 0;
  samples.forEach((sample, index) => {
    const root = object(sample.root), overlay = object(sample.overlay);
    number(sample.time); assert.ok(number(sample.error) <= 1);
    for (const key of ['x', 'y', 'w', 'h']) {
      assert.ok(typeof root[key] === 'number' && Number.isFinite(root[key]));
      assert.ok(typeof overlay[key] === 'number' && Number.isFinite(overlay[key]));
      assert.ok(Math.abs(Number(root[key]) - Number(overlay[key])) <= 1);
    }
    number(root.w, true); number(root.h, true);
    if (index) {
      const previous = object(samples[index - 1]!.root);
      assert.ok(Number(sample.time) > Number(samples[index - 1]!.time));
      if (root.x !== previous.x || root.y !== previous.y) moving++;
    }
  });
  assert.ok(moving >= 10, 'faltan cuadros realmente en movimiento');
}
/** Límites elegidos explícitamente por entorno; no deducir un presupuesto de la misma ejecución. */
export function validateTimingBudgets(metrics: Record<string, number>, budgets: Record<string, number>): void {
  assert.ok(Object.keys(budgets).length > 0, 'presupuestos vacíos');
  for (const [key, limit] of Object.entries(budgets)) assert.ok(number(metrics[key]) <= number(limit, true), `${key} excede ${limit} ms`);
}
