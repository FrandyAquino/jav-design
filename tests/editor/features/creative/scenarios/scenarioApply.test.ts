import assert from "node:assert/strict";
import { test } from "node:test";
import { starterDocument } from "../../../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../../../src/core/model/types.ts";
import { createScenario } from "../../../../../src/core/content/scenarios.ts";
import { planApply } from "../../../../../src/editor/features/creative/scenarios/scenarioApply.ts";

function doc(): JavDocument {
  const d = starterDocument();
  d.pages = [{ id: "p1", name: "Uno", children: [{ id: "card", type: "frame", children: [{ id: "t", type: "text", text: "Hola" }] } as JavNode] }];
  return d;
}
const made = createScenario(doc(), "card", "E", "error");
const scenario = "scenario" in made ? made.scenario : assert.fail("sin escenario");
const base = { docId: "d1", rootId: "card", scenario, proofSequence: 7 };

test("plan válido: un lote con docId de la ventana, página de la raíz y guardas", () => {
  const r = planApply({ ...base, state: { docId: "d1", doc: doc(), patches: {} }, sequence: 7 });
  assert.ok("ops" in r);
  assert.equal(r.page, "p1");
  assert.equal(r.ops.length, 1);
});

test("rechaza otro documento, edición provisional, secuencia nueva y escenario desactualizado sin ops", () => {
  const cases = [
    { state: { docId: "d2", doc: doc(), patches: {} }, sequence: 7, why: /otro documento/ },
    { state: { docId: "d1", doc: doc(), patches: { t: { text: "x" } } }, sequence: 7, why: /edición en curso/ },
    { state: { docId: "d1", doc: doc(), patches: {} }, sequence: 8, why: /cambió mientras/ },
    { state: { docId: "d1", doc: doc(), patches: {} }, sequence: null, why: /cambió mientras/ },
  ];
  for (const c of cases) { const r = planApply({ ...base, state: c.state, sequence: c.sequence }); assert.ok("error" in r && c.why.test(r.error), JSON.stringify(r)); }
  const changed = doc(); (changed.pages[0].children[0].children![0] as JavNode).text = "Otro";
  const r = planApply({ ...base, state: { docId: "d1", doc: changed, patches: {} }, sequence: 7 });
  assert.ok("error" in r && /no se ha cambiado nada/.test(r.error));
});
