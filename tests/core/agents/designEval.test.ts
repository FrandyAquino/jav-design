import assert from "node:assert/strict";
import { test } from "node:test";
import { auditDesign, type AuditKind } from "../../../src/core/agents/designAudit.ts";
import {
  CRITIC_CASES, falsePositivesByKind, recallByKind, REFERENCE_FRAME_PREFIX, referenceFrames, runCritic, runReferences, runSeeded, SEEDED_CASES,
} from "../../../src/core/agents/designEval.ts";

test("eval: cada defecto sembrado sale con su tipo y sin ruido de otros avisos", () => {
  const results = runSeeded();
  assert.equal(results.length, SEEDED_CASES.length);
  for (const r of results) {
    assert.ok(r.found, `${r.id}: falta ${r.kind}`);
    assert.deepEqual(r.extra, [], `${r.id}: avisos ajenos al defecto`);
  }
  const byKind = recallByKind(results);
  for (const [kind, entry] of Object.entries(byKind)) assert.equal(entry!.found, entry!.total, kind);
});

test("eval: la tabla del Crítico coincide entera", () => {
  const results = runCritic();
  assert.equal(results.length, CRITIC_CASES.length);
  assert.ok(results.length >= 15);
  assert.deepEqual(results.filter((r) => r.expected !== r.actual).map((r) => r.id), []);
  assert.ok(results.some((r) => r.expected) && results.some((r) => !r.expected), "la tabla cubre ambos veredictos");
});

/**
 * Techo de falsos positivos (warning/error) sobre los diseños propios, medido con `npm run eval:design` tras ajustar
 * las reglas (antes: 451; 131 antes del triaje de kits del 2026-11-29). Lo que queda es deliberado: espaciado 14/18 de
 * Arc fiel al original, botones de Folio (spec 033) y padding compuesto de Brote, tabbar iOS de 10 px, recortes a sangre.
 * Si un cambio de reglas o de kits lo supera, revisa los mensajes nuevos; si bajan, baja el techo.
 */
const CEILING: Partial<Record<AuditKind, number>> = {
  "small-text": 3, "spacing-off-scale": 36, "literal-instead-of-token": 2, "clipped-content": 7,
  "type-scale": 2, "near-alignment": 1,
  // Deuda real, no falso positivo: hasta el 2026-11-30 las raíces con alto hug dejaban sin medir el contraste de sus
  // hermanas. Casi todo es `$arc.text-muted` en texto normal (4,12:1 y 3,88:1, AA pide 4,5) y `$jav.mint` (2,5:1);
  // arreglarlo es decidir los tokens de marca. Solo puede bajar.
  contrast: 405,
};

test("eval: los diseños propios no superan el techo de falsos positivos por tipo", () => {
  const results = runReferences();
  assert.ok(results.length >= 30, "kits, documento inicial y decks de cada estilo");
  assert.equal(results.some((r) => r.truncated), false);
  const byKind = falsePositivesByKind(results);
  for (const [kind, n] of Object.entries(byKind) as [AuditKind, number][]) {
    assert.ok(n <= (CEILING[kind] ?? 0), `${kind}: ${n} > ${CEILING[kind] ?? 0}`);
  }
  // Los decks generados por estilo deben salir limpios del todo.
  assert.deepEqual(results.filter((r) => r.id.startsWith("deck:") && Object.keys(r.byKind).length).map((r) => r.id), []);
});

test("eval: las composiciones del kit Referencias salen limpias en Claro y Oscuro, con el contraste medido", () => {
  const frames = referenceFrames();
  assert.equal(frames.length, 18, "índice + 8 referencias, en dos modos");
  const results = runReferences(frames);
  // Tope 0: son el few-shot visual de los agentes; un aviso aquí se copia en cada pantalla que las imite.
  assert.deepEqual(results.filter((r) => Object.keys(r.byKind).length).map((r) => `${r.id}: ${JSON.stringify(r.byKind)}`), []);
  for (const frame of frames) {
    const { summary } = auditDesign(frame.doc());
    assert.equal(summary.contrastUnknown, 0, `${frame.id}: contraste sin evaluar`);
    assert.ok(summary.contrastChecked > 0, frame.id);
  }
  assert.ok(runReferences().some((r) => r.id.startsWith(REFERENCE_FRAME_PREFIX)), "forman parte del conjunto limpio de eval:design");
});
