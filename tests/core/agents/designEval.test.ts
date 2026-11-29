import assert from "node:assert/strict";
import { test } from "node:test";
import type { AuditKind } from "../../../src/core/agents/designAudit.ts";
import {
  CRITIC_CASES, falsePositivesByKind, recallByKind, runCritic, runReferences, runSeeded, SEEDED_CASES,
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
