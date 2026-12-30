import assert from "node:assert/strict";
import { test } from "node:test";
import { CommentsSchema, detachLostComments } from "../../../src/core/model/comments.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { createDocumentDelta, applyDocumentDelta } from "../../../src/core/operations/documentDelta.ts";
import { createRevertRecord, recordCommit, planRevert } from "../../../src/core/operations/revert.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportPrototypeHtml } from "../../../src/core/export/prototypeHtml.ts";
import { prepareShareDocument, renderShareBody, shareDocument } from "../../../src/core/export/shareHtml.ts";

const at = "2026-11-18T14:00:00.000Z";
function doc(): JavDocument {
  return { format: "jav", version: 2, name: "Comments", variables: {}, pages: [{ id: "page", name: "Page", children: [{ id: "frame", type: "frame", width: 400, height: 300, children: [{ id: "label", type: "text", text: "Hello" }] }] }], meta: { createdWith: "Jav Design", createdAt: at, updatedAt: at } };
}
function withComment(): JavDocument {
  return { ...doc(), comments: [{ id: "thread", version: "00000000-0000-4000-8000-000000000001", anchor: { kind: "node", nodeId: "label", pageId: "page", label: "Hello" }, resolved: false, revision: 1, messages: [{ id: "msg", author: "Tú", body: "Increase size", at }], createdAt: at, updatedAt: at }] };
}
test("comments validate persisted conversations and reject duplicate ids and unsafe payload shapes", () => {
  const source = withComment();
  assert.equal(validateDocument(source).comments?.[0]?.messages[0]?.body, "Increase size");
  assert.equal(CommentsSchema.safeParse([source.comments![0], source.comments![0]]).success, false);
  assert.equal(CommentsSchema.safeParse([{ ...source.comments![0], revision: -1 }]).success, false);
  assert.equal(CommentsSchema.safeParse([{ ...source.comments![0], unexpected: true }]).success, false);
});
test("comments survive incremental sync, stay on original when copied, and become permanently orphaned on delete", () => {
  const source = withComment();
  const moved = applyOps(source, [{ op: "update", id: "label", props: { x: 40 } }]).doc;
  assert.deepEqual(moved.comments, source.comments);
  const duplicated = applyOps(source, [{ op: "duplicate", id: "frame" }]).doc;
  assert.equal(duplicated.comments?.length, 1);
  const removed = applyOps(source, [{ op: "delete", id: "label" }]).doc;
  const deleted = applyOps(removed, [{ op: "insert", node: { id: "label", type: "text", text: "Different" } }]).doc;
  assert.equal(deleted.comments?.[0]?.anchor.orphaned, true);
  assert.deepEqual(applyDocumentDelta(source, createDocumentDelta(source, deleted)).comments, deleted.comments);
  assert.equal(source.comments?.[0]?.anchor.orphaned, undefined);
  detachLostComments(deleted);
  assert.equal(deleted.comments?.[0]?.anchor.orphaned, true);
});
test("agent checkpoint reverts own comment changes and preserves later replies as a conflict", () => {
  const source = doc(), authored = withComment(), record = createRevertRecord();
  recordCommit(record, source, authored);
  assert.equal(planRevert(record, authored).doc.comments?.length ?? 0, 0);
  const later = structuredClone(authored);
  later.comments![0]!.revision = 2;
  later.comments![0]!.messages.push({ id: "reply", author: "Other", body: "Keep this", at });
  const result = planRevert(record, later);
  assert.equal(result.conflicts[0]?.kind, "comment");
  assert.equal(result.doc.comments?.[0]?.messages.length, 2);
});

test("comment checkpoint keeps a human reply even when the agent resolves afterwards", () => {
  const source = withComment(), first = structuredClone(source), record = createRevertRecord();
  first.comments![0]!.messages.push({ id: "agent-reply", author: "Agent", body: "Working", at });
  first.comments![0]!.revision++;
  recordCommit(record, source, first);
  const human = structuredClone(first);
  human.comments![0]!.messages.push({ id: "human-reply", author: "Tú", body: "Keep my feedback", at });
  human.comments![0]!.revision++;
  const resolved = structuredClone(human); resolved.comments![0]!.resolved = true; resolved.comments![0]!.revision++;
  recordCommit(record, human, resolved);
  const result = planRevert(record, resolved);
  assert.ok(result.doc.comments![0]!.messages.some(m => m.id === "human-reply"));
  assert.ok(result.conflicts.some(c => c.kind === "comment"));
});

test("comment checkpoint does not reattach a deleted anchor to a reused node id", () => {
  const source = withComment(), deleted = applyOps(source, [{ op: "delete", id: "label" }]).doc, record = createRevertRecord();
  recordCommit(record, source, deleted);
  const reused = applyOps(deleted, [{ op: "insert", node: { id: "label", type: "text", text: "Foreign node" } }]).doc;
  const result = planRevert(record, reused);
  assert.ok(result.conflicts.some(c => c.kind === "node" && c.id === "label"));
  assert.equal(result.doc.comments![0]!.anchor.orphaned, true);
  assert.ok(result.conflicts.some(c => c.kind === "comment"));
});

test("visual HTML, prototype and shared snapshot never publish comments or their authors", () => {
  const source = withComment();
  source.comments![0]!.messages[0]!.author = "PRIVATE_COMMENT_AUTHOR";
  source.comments![0]!.messages[0]!.body = "PRIVATE_COMMENT_BODY";
  const icons = () => null;
  const shared = shareDocument({ title: source.name, body: renderShareBody(prepareShareDocument(source), icons, at), fontFaces: [] });
  for (const html of [exportHtml(source), exportPrototypeHtml(source, "frame", icons).html, shared]) {
    assert.equal(html.includes("PRIVATE_COMMENT_AUTHOR"), false);
    assert.equal(html.includes("PRIVATE_COMMENT_BODY"), false);
  }
});

/** Cuenta las lecturas de `children` de páginas y capas sin estado de producción. */
function countChildReads(source: JavDocument): { doc: JavDocument; reads: () => number } {
  let reads = 0;
  const instrument = <T extends { children?: unknown }>(owner: T): T => {
    const children = owner.children;
    if (!Array.isArray(children)) return owner;
    const kids = children.map(child => instrument(child as { children?: unknown }));
    Object.defineProperty(owner, "children", { enumerable: true, configurable: true, get: () => { reads++; return kids; } });
    return owner;
  };
  const doc = structuredClone(source);
  doc.pages.forEach(page => instrument(page));
  return { doc, reads: () => reads };
}

test("point anchors never walk the layers, even across a batch of moves (#30)", () => {
  const frames = Array.from({ length: 20 }, (_, f) => ({ id: `f${f}`, type: "frame" as const, width: 10, height: 10, children: Array.from({ length: 5 }, (_, r) => ({ id: `f${f}r${r}`, type: "rect" as const, width: 1, height: 1 })) }));
  const base: JavDocument = { ...doc(), pages: [{ id: "page", name: "Page", children: frames }, { id: "other", name: "Other", children: [] }] };
  const point = { ...withComment().comments![0]!, anchor: { kind: "point" as const, pageId: "page", x: 5, y: 6, label: "" } };
  const pointDoc: JavDocument = { ...base, comments: [point] };
  const pointProbe = countChildReads(pointDoc);
  detachLostComments(pointProbe.doc);
  assert.equal(pointProbe.reads(), 0);
  const moves = Array.from({ length: 10 }, (_, i) => ({ op: "move" as const, id: `f${i}`, parent: null, index: 19 }));
  assert.deepEqual(applyOps(pointDoc, moves).doc.comments?.[0]?.anchor, point.anchor);
  assert.equal(applyOps(pointDoc, [{ op: "deletePage", page: "page" }]).doc.comments?.[0]?.anchor.orphaned, true);
  // Con un ancla de nodo sí hay que recorrer, y el ancla sigue a su capa entre páginas.
  const nodeDoc: JavDocument = { ...base, comments: [{ ...point, anchor: { kind: "node", nodeId: "f3r1", pageId: "page", label: "" } }] };
  const nodeProbe = countChildReads(nodeDoc);
  detachLostComments(nodeProbe.doc);
  assert.ok(nodeProbe.reads() > 0);
  const across = applyOps(nodeDoc, [{ op: "move", id: "f3", parent: null, page: "other" }]).doc;
  assert.equal(across.comments?.[0]?.anchor.pageId, "other");
  assert.notEqual(across.comments?.[0]?.anchor.orphaned, true);
  // Borrar la página que contiene la capa anclada deja el hilo huérfano.
  const gone = applyOps(nodeDoc, [{ op: "deletePage", page: "page" }]).doc.comments?.[0]?.anchor;
  assert.equal(gone?.orphaned, true);
});
