import assert from "node:assert/strict";
import { test } from "node:test";
import type { CanvasCtl } from "../../../../src/editor/features/canvas/canvasController.ts";
import type { MoveDrag } from "../../../../src/editor/features/canvas/canvasDrag.ts";
import { canvasPointerDown } from "../../../../src/editor/features/canvas/canvasPointerDown.ts";
import { resolveMoveSnap } from "../../../../src/editor/features/canvas/canvasPointerMove.ts";
import { endCanvasGesture } from "../../../../src/editor/state/canvasGesture.ts";
import { useEditor } from "../../../../src/editor/state/store.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavNode } from "../../../../src/core/model/types.ts";

function controller(): CanvasCtl {
  const ignore = () => {};
  return {
    drag: { current: null }, lastWorld: { current: { x: 0, y: 0 } },
    viewportRef: { current: { setPointerCapture() {} } as unknown as HTMLDivElement },
    toWorld: (x: number, y: number) => ({ x, y }),
    worldRectOf: () => ({ x: 0, y: 0, w: 0, h: 0 }),
    setPanning: ignore, setGuides: ignore, setGaps: ignore, setBoxRect: ignore, setMeasure: ignore,
    setDropLine: ignore, setRotating: ignore, setScaling: ignore, setLine: ignore,
  } as unknown as CanvasCtl;
}

test("F6: pulsar sobre una raíz no recorre sus hermanas; los imanes se calculan una vez al empezar a mover", () => {
  const saved = useEditor.getState();
  const globals = globalThis as { document?: unknown; CSS?: unknown };
  const before = { document: globals.document, CSS: globals.CSS };
  let lookups = 0;
  // Sin mundo en el DOM: cada búsqueda de un elemento pregunta por él y no encuentra nada (las cajas salen del modelo).
  globals.document = { querySelector: () => { lookups++; return null; } };
  globals.CSS = { escape: (s: string) => s };
  try {
    const doc = blankDocument("Imanes");
    const page = doc.pages[0]!;
    page.children = Array.from({ length: 200 }, (_, i) => ({ id: `r${i}`, type: "frame", x: i * 300, y: 0, width: 200, height: 100, children: [] }) as JavNode);
    useEditor.setState({ doc, docId: "doc", pageId: page.id, tool: "select", editingText: null, selection: [], patches: {}, snap: true, showRulers: false });
    const ctl = controller();
    const label = { dataset: { javLabel: "r5" } };
    canvasPointerDown(ctl, { button: 0, pointerId: 1, clientX: 10, clientY: 20, shiftKey: false, metaKey: false, ctrlKey: false,
      target: { closest: (sel: string) => (sel === "[data-jav-label]" ? label : null) } } as unknown as Parameters<typeof canvasPointerDown>[1]);
    assert.deepEqual(useEditor.getState().selection, ["r5"]);
    const drag = ctl.drag.current as MoveDrag;
    assert.equal(drag?.kind, "move");
    assert.deepEqual(drag.snapPending, ["r5"], "imanes pendientes");
    assert.ok(lookups < 10, `el clic no busca las 199 hermanas (${lookups} búsquedas)`);

    const atDown = lookups;
    resolveMoveSnap(ctl, drag);
    assert.ok(lookups - atDown >= 199, "al mover sí se miran las hermanas");
    assert.equal(drag.snapPending, undefined);
    assert.equal(drag.peers.length, 199, "hermanas con caja del modelo");
    assert.ok(drag.snap && drag.snap.xs.length > 0);
    const resolved = lookups;
    resolveMoveSnap(ctl, drag);
    assert.equal(lookups, resolved, "una sola vez por gesto");
  } finally {
    endCanvasGesture();
    useEditor.setState(saved, true);
    globals.document = before.document;
    globals.CSS = before.CSS;
  }
});
