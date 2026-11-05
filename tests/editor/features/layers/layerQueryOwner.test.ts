import assert from "node:assert/strict";
import { test } from "node:test";
import { setLayerQuery, syncLayerDocument, useLayerQuery, useTreeFocus } from "../../../../src/editor/features/layers/layerTreeState.ts";

test("la búsqueda pertenece al documento aunque Capas se desmonte entre cambios", () => {
  syncLayerDocument("a");
  setLayerQuery({ text: "Título" });
  useTreeFocus.setState({ focusId: "a-title", open: { a: true } });
  syncLayerDocument("a");
  assert.equal(useLayerQuery.getState().query.text, "Título");
  syncLayerDocument("b");
  assert.equal(useLayerQuery.getState().query.text, "");
  assert.deepEqual(useTreeFocus.getState(), { focusId: null, open: {} });
});
