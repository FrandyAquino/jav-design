import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { isLiveCandidate, selectedRootFrame, startLiveFrame, stopLiveFrame, toggleLiveFrame, useCanvasLive } from "../../../src/editor/state/canvasLive.ts";
import { useEditor } from "../../../src/editor/state/store.ts";

test("solo un frame raíz visible (no nota) se vuelve vivo; lo elige, vuelve a Seleccionar y nunca toca el documento", () => {
  const saved = useEditor.getState();
  try {
    const doc = blankDocument("Vivo");
    const page = doc.pages[0]!;
    page.children = [
      { id: "land", type: "frame", width: 1440, height: 5000, children: [{ id: "hero", type: "rect" }] },
      { id: "hidden", type: "frame", visible: false, children: [] },
      { id: "note", type: "frame", note: true, children: [] },
      { id: "shape", type: "rect" },
    ];
    useEditor.setState({ doc, docId: "d", pageId: page.id, selection: [], tool: "hand", editingText: null });
    assert.equal(isLiveCandidate(doc, page.id, "land"), true);
    for (const id of ["hidden", "note", "shape", "hero", "nope"]) assert.equal(isLiveCandidate(doc, page.id, id), false, id);
    assert.equal(startLiveFrame("hero"), false);
    assert.equal(useCanvasLive.getState().live, null);
    assert.equal(startLiveFrame("land"), true);
    assert.deepEqual(useCanvasLive.getState().live, { docId: "d", pageId: page.id, rootId: "land" });
    assert.deepEqual(useEditor.getState().selection, ["land"]);
    assert.equal(useEditor.getState().tool, "select");
    assert.equal(useEditor.getState().doc, doc, "el documento no cambia");
    assert.equal(selectedRootFrame(), "land");
    assert.equal(toggleLiveFrame(), true);
    assert.equal(useCanvasLive.getState().live, null);
    useEditor.setState({ selection: ["hero"] });
    assert.equal(toggleLiveFrame(), false, "sin frame raíz elegido no hay frame vivo");
  } finally {
    stopLiveFrame();
    useEditor.setState(saved, true);
  }
});
