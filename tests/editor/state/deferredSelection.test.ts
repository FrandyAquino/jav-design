import assert from "node:assert/strict";
import { test } from "node:test";

const afterPaint = () => new Promise((r) => setTimeout(r, 0));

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
    assert.notDeepEqual(deferredSelectionSnapshot(), ["b"], "dentro del rAF del contorno todavía no: el contorno se pinta primero");
    await afterPaint();
    assert.deepEqual(deferredSelectionSnapshot(), ["b"], "justo después de pintar llega la última selección");
    assert.equal(deferredSelectionSnapshot(), useEditor.getState().selection);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
  }
});

test("F6: con un campo de texto del panel enfocado la selección se publica al momento, como antes", async () => {
  const g = globalThis as Record<string, unknown>;
  const frames: (() => void)[] = [];
  g.requestAnimationFrame = (cb: () => void) => frames.push(cb);
  g.cancelAnimationFrame = () => {};
  const input = { tagName: "INPUT", isContentEditable: false, closest: () => null };
  g.document = { body: {}, activeElement: input };
  try {
    const { useEditor } = await import("../../../src/editor/state/store.ts");
    const { deferredSelectionSnapshot } = await import("../../../src/editor/state/deferredSelection.ts");
    useEditor.setState({ selection: ["campo"] });
    assert.deepEqual(deferredSelectionSnapshot(), ["campo"], "el borrador del campo ve la nueva selección en el mismo despacho");
    // Texto en edición dentro del lienzo: sigue diferido.
    g.document = { body: {}, activeElement: { tagName: "DIV", isContentEditable: true, closest: () => ({}) } };
    useEditor.setState({ selection: ["lienzo"] });
    assert.deepEqual(deferredSelectionSnapshot(), ["campo"]);
    frames.splice(0).forEach((f) => f());
    await afterPaint();
    assert.deepEqual(deferredSelectionSnapshot(), ["lienzo"]);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
    delete g.document;
  }
});

test("F6: sin frames (ventana oculta) el panel se pone al día por el temporizador de reserva", async () => {
  const g = globalThis as Record<string, unknown>;
  g.requestAnimationFrame = () => 1;
  g.cancelAnimationFrame = () => {};
  try {
    const { useEditor } = await import("../../../src/editor/state/store.ts");
    const { deferredSelectionSnapshot } = await import("../../../src/editor/state/deferredSelection.ts");
    useEditor.setState({ selection: ["oculta"] });
    assert.notDeepEqual(deferredSelectionSnapshot(), ["oculta"]);
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual(deferredSelectionSnapshot(), ["oculta"]);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
  }
});

test("F6: una publicación anticipada cancela la tarea tras el frame; no adelanta la ráfaga siguiente", async () => {
  const g = globalThis as Record<string, unknown>;
  const frames: (() => void)[] = [];
  const cancelled: number[] = [];
  g.requestAnimationFrame = (cb: () => void) => frames.push(cb);
  g.cancelAnimationFrame = (id: number) => { cancelled.push(id); };
  try {
    const { useEditor } = await import("../../../src/editor/state/store.ts");
    const { deferredSelectionSnapshot } = await import("../../../src/editor/state/deferredSelection.ts");
    useEditor.setState({ selection: ["A"] });
    frames.splice(0).forEach((f) => f()); // ya pintó: queda la tarea que publica A
    // Antes de esa tarea, el foco entra en un campo y la selección se publica al momento.
    g.document = { body: {}, activeElement: { tagName: "INPUT", isContentEditable: false, closest: () => null } };
    useEditor.setState({ selection: ["A2"] });
    assert.deepEqual(deferredSelectionSnapshot(), ["A2"]);
    delete g.document;
    useEditor.setState({ selection: ["B"] });
    assert.equal(frames.length, 1, "B espera su frame");
    await afterPaint();
    assert.deepEqual(deferredSelectionSnapshot(), ["A2"], "la tarea vieja no publica B antes de pintar su contorno");
    assert.deepEqual(cancelled, [], "ni cancela el frame de B");
    frames.splice(0).forEach((f) => f());
    await afterPaint();
    assert.deepEqual(deferredSelectionSnapshot(), ["B"]);
  } finally {
    delete g.requestAnimationFrame;
    delete g.cancelAnimationFrame;
    delete g.document;
  }
});
