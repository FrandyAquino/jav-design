import assert from "node:assert/strict";
import { test } from "node:test";
import { sendContextProblem } from "../../../../src/editor/features/agent/sendContext.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";

const doc = blankDocument("Contexto");
doc.pages[0]!.id = "p";
doc.pages[0]!.children = ["a", "b", "c"].map(id => ({ id, type: "frame" }));

test("la selección del encargo se conserva aunque cambie la referencia del array", () => {
  const origin = { docId: "doc", pageId: "p", selection: ["a", "b"] };
  const current = { ...origin, doc, connected: true };
  assert.equal(sendContextProblem(origin, { ...current, selection: ["a", "b"] }, true), null);
  assert.match(sendContextProblem(origin, { ...current, selection: ["b"] }, true)!, /selección cambió/);
  assert.match(sendContextProblem(origin, { ...current, selection: ["b", "a"] }, true)!, /selección cambió/);
  assert.equal(sendContextProblem(origin, { ...current, selection: ["c"] }, false), null);
});

test("otro documento, página o desconexión bloquean incluso un encargo sin selección", () => {
  const origin = { docId: "doc", pageId: "p", selection: ["a"] };
  for (const patch of [{ docId: "other" }, { pageId: "other" }, { connected: false }]) {
    const current = { ...origin, doc, connected: true, ...patch };
    assert.match(sendContextProblem(origin, current, false)!, /destino o la conexión/);
  }
});

test("un borrado o traslado ajeno no cambia silenciosamente los destinatarios del encargo", () => {
  const origin = { docId: "doc", pageId: "p", selection: ["a", "b"] };
  const removed = { ...doc, pages: [{ ...doc.pages[0]!, children: doc.pages[0]!.children.filter(node => node.id !== "b") }] };
  const moved = { ...removed, pages: [...removed.pages, { id: "other", name: "Otra", children: [{ id: "b", type: "frame" as const }] }] };
  for (const changed of [removed, moved]) {
    const current = { ...origin, doc: changed, connected: true };
    assert.notEqual(sendContextProblem(origin, current, true), null);
  }
});

test("el cambio transitorio de destino o revisión cancela la captura y conserva el borrador", async () => {
  const { watchCaptureContext } = await import("../../../../src/editor/features/agent/sendContext.ts");
  const { useEditor } = await import("../../../../src/editor/state/store.ts");
  const origin = { docId: "doc", pageId: "p", selection: ["a", "b"], doc, connected: true, patches: {}, editingText: null };
  useEditor.setState(origin);
  for (const patch of [{ patches: { a: { x: 30 } } }, { editingText: "a" }, { doc: { ...doc } }, { docId: "other" }, { pageId: "p2" }, { selection: ["b", "a"] }, { connected: false }]) {
    const watch = watchCaptureContext(origin);
    useEditor.setState({ selection: [...origin.selection] });
    assert.equal(watch.signal.aborted, false);
    useEditor.setState(patch);
    useEditor.setState(origin);
    assert.match(watch.signal.reason.message, /Se conserva el borrador/);
    watch.dispose();
  }
  const done = watchCaptureContext(origin);
  done.dispose();
  useEditor.setState({ selection: [] });
  assert.equal(done.signal.aborted, false);
});
