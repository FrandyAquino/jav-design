import assert from "node:assert/strict";
import { test } from "node:test";
import { draftAfterBlur, nextDraft } from "../../../src/editor/ui/fieldDraft.ts";

// Un commit rechazado (onCommit → false) devuelve el borrador al valor guardado; si aplica o no dice nada, se queda.

test("draftAfterBlur: una operación ya aplicada capa a capa se consume y el campo vuelve al marcador de «mixto»", () => {
  // `*2` sobre anchos 100 y 200: el guardado sigue siendo «mixto» («»), y conservar `*2` lo aplicaría otra vez al salir de nuevo.
  assert.equal(draftAfterBlur("*2", "", () => "consumida"), "");
  assert.equal(draftAfterBlur("*2", "", () => false), "", "rechazada: también vuelve al guardado");
});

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
  const idle = { pending: null };
  assert.deepEqual(nextDraft({ draft: "120", base: "100", ...idle, value: "421", focused: true }), { draft: "120", base: "100", pending: null });
  assert.deepEqual(nextDraft({ draft: "120", base: "100", ...idle, value: "421", focused: false }), { draft: "421", base: "421", pending: null });
  assert.deepEqual(nextDraft({ draft: "100", base: "100", ...idle, value: "421", focused: true }), { draft: "421", base: "421", pending: null });
});

// Dos ↑ rápidos (10 → 12): la confirmación del 11 no devuelve el campo a 11; la del 12 cierra el paso pendiente.
test("nextDraft: la confirmación de un paso intermedio no retrocede el campo", () => {
  const stepped = { draft: "12", base: "12", pending: "12", focused: true };
  assert.deepEqual(nextDraft({ ...stepped, value: "11" }), { draft: "12", base: "12", pending: "12" });
  assert.deepEqual(nextDraft({ ...stepped, value: "12" }), { draft: "12", base: "12", pending: null });
});
