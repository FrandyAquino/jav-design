import assert from "node:assert/strict";
import { test } from "node:test";
import { GUIDELINE_TOPICS, guidelines } from "../../../src/server/api/guidelines.ts";
import { REFERENCE_ENTRIES } from "../../../src/core/library/references/index.ts";

test("guía referencias: registrada, nombra cada referencia con su id y cómo verla", () => {
  assert.ok(GUIDELINE_TOPICS.includes("referencias"));
  const text = guidelines("referencias");
  for (const e of REFERENCE_ENTRIES) assert.ok(text.includes(e.node.id) && text.includes(e.title), e.node.id);
  assert.match(text, /jav_get_reference\(\{id: "rf-set", mode: "claro"\}\)/);
  assert.match(text, /mode: "oscuro"/);
  assert.match(text, /jav_import_kit\(\{kit: "referencias"\}\)/);
  assert.doesNotMatch(text, /jav_screenshot|jav_get_nodes/);
  assert.ok(text.length < 3000, `${text.length} caracteres`);
});

test("workflow, ui-craft y kits apuntan a las referencias", () => {
  for (const topic of ["workflow", "ui-craft", "kits"]) assert.match(guidelines(topic), /tema "referencias"/, topic);
  for (const topic of ["workflow", "ui-craft"]) {
    assert.match(guidelines(topic), /jav_get_reference/);
    assert.doesNotMatch(guidelines(topic), /jav_import_kit[^\n]*referencias/);
  }
});
