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
