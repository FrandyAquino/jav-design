import assert from "node:assert/strict";
import { test } from "node:test";
import { draftAfterBlur } from "../../../src/editor/ui/fieldDraft.ts";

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
