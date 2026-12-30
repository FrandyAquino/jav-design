import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanvasCtl } from "../../../../src/editor/features/canvas/canvasController.ts";
import type { Drag } from "../../../../src/editor/features/canvas/canvasDrag.ts";
import { cancelGesture } from "../../../../src/editor/features/canvas/canvasPointerUp.ts";
import { canvasPointerDown } from "../../../../src/editor/features/canvas/canvasPointerDown.ts";
import { updateTransformModifiers } from "../../../../src/editor/features/canvas/useCanvasKeys.ts";
import { beginCanvasGesture, endCanvasGesture, isCanvasGestureCurrent, patchesForIncomingDocument } from "../../../../src/editor/state/canvasGesture.ts";
import { enterPage, useEditor } from "../../../../src/editor/state/store.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";

function controller(drag: Drag | null): CanvasCtl {
  const ignore = () => {};
  return {
    drag: { current: drag }, lastWorld: { current: { x: 30, y: 30 } },
    setPanning: ignore, setGuides: ignore, setGaps: ignore, setBoxRect: ignore,
    setDropLine: ignore, setRotating: ignore, setScaling: ignore, setLine: ignore, setMeasure: ignore,
  } as unknown as CanvasCtl;
}

test("crear una nota protege el contexto sin apropiarse de patches ni de la selección anterior", () => {
  const saved = useEditor.getState();
  try {
    const doc = blankDocument("Gesto de creación");
    const pageId = doc.pages[0]!.id;
    const patches = { previous: { x: 50 } };
    useEditor.setState({ doc, docId: "doc", pageId, tool: "note", editingText: null, selection: ["previous"], patches });
    const ctl = controller(null);
    ctl.viewportRef = { current: { setPointerCapture() {} } as unknown as HTMLDivElement };
    ctl.toWorld = (x, y) => ({ x, y });
    canvasPointerDown(ctl, { button: 0, pointerId: 1, clientX: 10, clientY: 20, target: { closest: () => null } } as unknown as Parameters<typeof canvasPointerDown>[1]);
    const token = ctl.drag.current?.previewToken;
    assert.notEqual(token, undefined);
    assert.equal(isCanvasGestureCurrent(token!, "doc", pageId), true);
    assert.deepEqual(patchesForIncomingDocument("doc", pageId, doc, patches), {}, "una confirmación pendiente debe limpiar sus propios patches");
    assert.equal(isCanvasGestureCurrent(token!, "doc", pageId), true, "la selección anterior no es un destino de creación");
    cancelGesture(ctl);
    assert.equal(useEditor.getState().patches, patches, "cancelar la caja de creación no borra una preview ajena");
    assert.equal(isCanvasGestureCurrent(token!, "doc", pageId), false);
  } finally { endCanvasGesture(); useEditor.setState(saved, true); }
});

test("crear dentro de un contenedor se invalida si el destino desaparece", () => {
  const doc = blankDocument("Contenedor");
  const page = doc.pages[0]!;
  page.children = [{ id: "parent", type: "frame", children: [] }];
  const token = beginCanvasGesture("doc", page.id, ["parent"], false);
  try {
    patchesForIncomingDocument("doc", page.id, doc, {});
    assert.equal(isCanvasGestureCurrent(token, "doc", page.id), true);
    const removed = { ...doc, pages: [{ ...page, children: [] }] };
    patchesForIncomingDocument("doc", page.id, removed, {});
    assert.equal(isCanvasGestureCurrent(token, "doc", page.id), false);
  } finally { endCanvasGesture(); }
});

test("cancelar la reordenación retira la opacidad provisional sin cambiar el documento", () => {
  const saved = useEditor.getState();
  try {
    useEditor.setState({ patches: { child: { opacity: 0.4 } } });
    const ctl = controller({ kind: "reorder", ids: ["child"], parent: "frame", horizontal: false, start: { x: 0, y: 0 }, client: { x: 0, y: 0 }, pointerType: "mouse", moved: true, index: 1, homes: new Map([["child", { page: "page", parent: "frame" }]]) });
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
