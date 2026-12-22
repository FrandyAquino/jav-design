import assert from "node:assert/strict";
import { test } from "node:test";
import { draftAfterBlur, nextDraft } from "../../../src/editor/ui/fieldDraft.ts";

// Un commit rechazado (onCommit → false) devuelve el borrador al valor guardado; si aplica o no dice nada, se queda.

test("draftAfterBlur: rechazado vuelve al guardado; aplicado o sin cambios se queda", () => {
  const calls: string[] = [];
  const reject = (v: string) => (calls.push(v), false);
  assert.equal(draftAfterBlur("", "md", reject), "md");
  assert.equal(draftAfterBlur("sm", "md", reject), "md");
  assert.equal(draftAfterBlur("xl", "md", () => true), "xl");
  assert.equal(draftAfterBlur("xl", "md", () => undefined), "xl");
  assert.equal(draftAfterBlur("md", "md", reject), "md");
  assert.deepEqual(calls, ["", "sm"]);
});

// #18: un cambio externo (agente, deshacer) no pisa lo que la persona escribe con el foco puesto.
test("nextDraft: con foco y texto propio conserva el borrador; sin foco o sin escribir refleja el guardado", () => {
  assert.deepEqual(nextDraft({ draft: "120", base: "100", value: "421", focused: true }), { draft: "120", base: "100" });
  assert.deepEqual(nextDraft({ draft: "120", base: "100", value: "421", focused: false }), { draft: "421", base: "421" });
  assert.deepEqual(nextDraft({ draft: "100", base: "100", value: "421", focused: true }), { draft: "421", base: "421" });
});
