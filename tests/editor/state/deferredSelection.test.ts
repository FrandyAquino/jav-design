import assert from "node:assert/strict";
import { test } from "node:test";

test("F6: el inspector recibe la selección en el frame siguiente, nunca más tarde", async () => {
  const frames: (() => void)[] = [];
  const g = globalThis as Record<string, unknown>;
  g.requestAnimationFrame = (cb: () => void) => frames.push(cb);
  g.cancelAnimationFrame = () => {};
  try {
    const { useEditor } = await import("../../../src/editor/state/store.ts");
    const { deferredSelectionSnapshot } = await import("../../../src/editor/state/deferredSelection.ts");
    const before = deferredSelectionSnapshot();
    useEditor.setState({ selection: ["a"] });
    assert.equal(deferredSelectionSnapshot(), before, "el clic pinta primero el contorno");
    useEditor.setState({ selection: ["b"] });
    assert.equal(frames.length, 1, "un solo frame pendiente por ráfaga");
    frames.shift()!();
    assert.deepEqual(deferredSelectionSnapshot(), ["b"], "el siguiente frame trae la última selección");
    assert.equal(deferredSelectionSnapshot(), useEditor.getState().selection);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
  }
});
