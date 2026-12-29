import assert from "node:assert/strict";
import { test } from "node:test";
import { getComponentReturn, setComponentReturn } from "../../../src/editor/state/componentReturn.ts";

test("la vuelta a la instancia se guarda y se olvida", () => {
  setComponentReturn({ docId: "d", pageId: "p", instanceId: "i", mainId: "m" });
  assert.equal(getComponentReturn()?.instanceId, "i");
  setComponentReturn(null);
  assert.equal(getComponentReturn(), null);
});
