import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { stickyNoteOp } from "../../../src/core/library/stickyNote.ts";
import { collectIds, locate } from "../../../src/core/model/tree.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

let dir = "";
let opened: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-note-"));
});

afterEach(async () => {
  for (const s of opened) await s.flush();
  opened = [];
  await rm(dir, { recursive: true, force: true });
});

test("nota: un lote = un commit; un ⌘Z quita frame y texto juntos y ⌘⇧Z los devuelve", async () => {
  const s = new DocStore(dir);
  opened.push(s);
  await s.init();
  const id = await s.create("Pizarra");
  const base = await s.get(id);
  const { op, ids } = stickyNoteOp(collectIds(base), { x: 0, y: 0, width: 200, height: 200 });
  const r = applyOps(base, [op]);
  await s.commit(id, r.doc, { agent: "Tú", summary: "Nota", nodeIds: [ids.frame, ids.text] });

  const withNote = await s.get(id);
  assert.ok(locate(withNote, ids.frame) && locate(withNote, ids.text));

  assert.equal(s.undo(id, "Tú"), true);
  const undone = await s.get(id);
  assert.equal(locate(undone, ids.frame), null);
  assert.equal(locate(undone, ids.text), null);
  assert.deepEqual(undone.pages, base.pages);

  assert.equal(s.redo(id, "Tú"), true);
  const redone = await s.get(id);
  assert.equal(locate(redone, ids.text)?.parent?.id, ids.frame);
});
