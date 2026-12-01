import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanvasCtl } from "../../../../src/editor/features/canvas/canvasController.ts";
import type { Drag } from "../../../../src/editor/features/canvas/canvasDrag.ts";
import { cancelGesture } from "../../../../src/editor/features/canvas/canvasPointerUp.ts";
import { updateTransformModifiers } from "../../../../src/editor/features/canvas/useCanvasKeys.ts";
import { beginCanvasGesture, endCanvasGesture, isCanvasGestureCurrent } from "../../../../src/editor/state/canvasGesture.ts";
import { enterPage, useEditor } from "../../../../src/editor/state/store.ts";

function controller(drag: Drag): CanvasCtl {
  const ignore = () => {};
  return {
    drag: { current: drag }, lastWorld: { current: { x: 30, y: 30 } },
    setPanning: ignore, setGuides: ignore, setGaps: ignore, setBoxRect: ignore,
    setDropLine: ignore, setRotating: ignore, setScaling: ignore, setLine: ignore,
  } as unknown as CanvasCtl;
}

test("cancelar la reordenación retira la opacidad provisional sin cambiar el documento", () => {
  const saved = useEditor.getState();
  try {
    useEditor.setState({ patches: { child: { opacity: 0.4 } } });
    const ctl = controller({ kind: "reorder", id: "child", parent: "frame", horizontal: false, start: { x: 0, y: 0 }, moved: true, index: 1 });
    cancelGesture(ctl);
    assert.equal(ctl.drag.current, null);
    assert.deepEqual(useEditor.getState().patches, {});
    assert.equal(useEditor.getState().doc, saved.doc);
  } finally { useEditor.setState(saved, true); }
});

test("cancelar un gesto sin preview propia conserva los patches pendientes", () => {
  const saved = useEditor.getState();
  try {
    const patches = { child: { x: 50 } };
    useEditor.setState({ patches });
    const ctl = controller({ kind: "zoom", start: { x: 0, y: 0 }, current: { x: 50, y: 50 } });
    cancelGesture(ctl);
    assert.equal(ctl.drag.current, null);
    assert.equal(useEditor.getState().patches, patches);
  } finally { useEditor.setState(saved, true); }
});

test("los modificadores cancelan una transformación invalidada sin recrear su preview", () => {
  const saved = useEditor.getState();
  try {
    for (const reason of ["invalidada", "documento", "página"]) {
      for (const key of ["Shift", "Alt", "Meta", "Control"]) {
        useEditor.setState({ docId: "doc", pageId: "page", patches: {} });
        const token = beginCanvasGesture("doc", "page", ["child"]);
        const ctl = controller({ kind: "group-resize", handle: "se", start: { x: 0, y: 0 }, box: { x: 0, y: 0, w: 20, h: 20 }, items: [], snap: null, moved: true, previewToken: token });
        if (reason === "invalidada") endCanvasGesture(token);
        else useEditor.setState(reason === "documento" ? { docId: "other" } : { pageId: "other" });
        try {
          updateTransformModifiers(ctl, { key, shiftKey: key === "Shift", altKey: key === "Alt", metaKey: key === "Meta", ctrlKey: key === "Control", preventDefault() {} });
          assert.equal(ctl.drag.current, null, `${reason}/${key}`);
          assert.deepEqual(useEditor.getState().patches, {});
        } finally { endCanvasGesture(); }
      }
    }
  } finally { endCanvasGesture(); useEditor.setState(saved, true); }
});

test("salir y volver de página sin mover el puntero no reactiva el gesto anterior", () => {
  const saved = useEditor.getState();
  try {
    useEditor.setState({ docId: "doc", pageId: "page", patches: { child: { x: 50 } } });
    const token = beginCanvasGesture("doc", "page", ["child"]);
    useEditor.setState(enterPage(useEditor.getState(), "doc", "other"));
    useEditor.setState(enterPage(useEditor.getState(), "doc", "page"));
    assert.equal(isCanvasGestureCurrent(token, "doc", "page"), false);
    assert.deepEqual(useEditor.getState().patches, {});
  } finally { endCanvasGesture(); useEditor.setState(saved, true); }
});
