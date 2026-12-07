import assert from "node:assert/strict";
import { test } from "node:test";

// Archivo propio: el módulo registra `focusin` al importarse, así que necesita un `document` desde el principio.
test("F6: si el foco entra en un campo con la selección pendiente, se publica antes de que el campo edite", async () => {
  const g = globalThis as Record<string, unknown>;
  const frames: (() => void)[] = [];
  const focusListeners: (() => void)[] = [];
  const canvas = { tagName: "DIV", isContentEditable: false, closest: () => ({}) };
  const doc = { body: {}, activeElement: canvas as unknown, addEventListener: (type: string, l: () => void) => { if (type === "focusin") focusListeners.push(l); } };
  g.requestAnimationFrame = (cb: () => void) => frames.push(cb);
  g.cancelAnimationFrame = () => {};
  g.document = doc;
  try {
    const { useEditor } = await import("../../../src/editor/state/store.ts");
    const { deferredSelectionSnapshot } = await import("../../../src/editor/state/deferredSelection.ts");
    useEditor.setState({ selection: ["nueva"] });
    assert.notDeepEqual(deferredSelectionSnapshot(), ["nueva"], "clic en el lienzo: diferido");
    doc.activeElement = { tagName: "INPUT", isContentEditable: false, closest: () => null };
    for (const l of focusListeners) l();
    assert.deepEqual(deferredSelectionSnapshot(), ["nueva"]);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
    delete g.document;
  }
});
