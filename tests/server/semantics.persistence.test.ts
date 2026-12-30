import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applyOps } from "../../src/core/operations/ops.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { DocStore } from "../../src/server/storage/documents.ts";

/** U12: la semántica explícita se guarda en disco y vuelve con Deshacer/Rehacer como cualquier lote. */

const titleOf = (doc: JavDocument): JavNode | undefined => {
  let found: JavNode | undefined;
  const visit = (nodes: JavNode[]) => nodes.forEach((n) => { if (n.id === "u12-title") found = n; visit(n.children ?? []); });
  doc.pages.forEach((p) => visit(p.children));
  return found;
};

test("semántica y alt: guardar, deshacer y rehacer", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-u12-"));
  const store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Semántica");
    const base = applyOps(await store.get(id), [{ op: "insert", node: { id: "u12-title", type: "text", text: "Hola" } }]).doc;
    await store.commit(id, base, { agent: "Tú", summary: "texto", nodeIds: [] });
    const tagged = applyOps(base, [{ op: "update", id: "u12-title", props: { semantic: "h1" } }]).doc;
    await store.commit(id, tagged, { agent: "Tú", summary: "Semántica", nodeIds: ["u12-title"] });
    await store.flush();
    const file = `${id}.jav`;
    assert.match(await readFile(join(dir, file), "utf8"), /"semantic":\s*"h1"/);
    assert.equal(store.undo(id, "Tú"), true);
    assert.equal(titleOf(await store.get(id))?.semantic, undefined);
    assert.equal(store.redo(id, "Tú"), true);
    assert.equal(titleOf(await store.get(id))?.semantic, "h1");
  } finally {
    await store.flush().catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});
