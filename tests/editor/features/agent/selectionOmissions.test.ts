import assert from "node:assert/strict";
import { test } from "node:test";
import { moveToNew } from "../../../../src/editor/features/agent/moveDraft.ts";
import { omitSelection, useSelectionOmissions } from "../../../../src/editor/features/agent/selectionOmissions.ts";
import { setDraft } from "../../../../src/editor/services/attachments.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";

test("quitar el chip solo afecta a esa bandeja y selección, incluso con actualizaciones del mismo frame", () => {
  useEditor.setState({ docId: "doc", pageId: "p1", selection: ["a"] });
  omitSelection("h1", true);
  useEditor.setState({ selection: ["a"], activeThread: "h2" });
  assert.deepEqual([...useSelectionOmissions.getState()], ["h1"]);
  omitSelection("h2", true);
  omitSelection("h1", false);
  assert.deepEqual([...useSelectionOmissions.getState()], ["h2"]);
  useEditor.getState().setSelection(["b"]);
  assert.equal(useSelectionOmissions.getState().size, 0);
  for (const change of [{ selection: [] }, { pageId: "p2" }, { docId: "otro" }]) {
    useEditor.getState().setSelection(["a"]);
    omitSelection("h1", true);
    useEditor.setState(change);
    useEditor.getState().setSelection(["a"]);
    assert.equal(useSelectionOmissions.getState().size, 0);
  }
});

test("mover un borrador a una conversación nueva no vuelve a adjuntar un frame excluido", () => {
  useEditor.setState({ selection: ["frame"] });
  setDraft("Haz tres versiones", "h1");
  omitSelection("h1", true);
  assert.equal(moveToNew("h1"), true);
  assert.ok(useSelectionOmissions.getState().has("new"));
  setDraft("", "new");
  setDraft("Incluye esta selección", "h2");
  assert.equal(moveToNew("h2"), true);
  assert.equal(useSelectionOmissions.getState().has("new"), false);
  assert.ok(useSelectionOmissions.getState().has("h1"));
  useEditor.getState().setSelection(["siguiente"]);
  assert.equal(useSelectionOmissions.getState().size, 0);
});
