import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DocStore } from "../../../src/server/storage/documents.ts";

test("los pasos seguidos de un gesto se deshacen juntos; otro gesto, otra firma o un cambio en medio, no", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-gesture-"));
  const s = new DocStore(dir);
  try {
    await s.init();
    const id = s.active;
    const start = (await s.get(id)).name;
    const step = async (name: string, gesture?: string, agent = "Tú") =>
      s.commit(id, { ...(await s.get(id)), name }, { agent, summary: name, nodeIds: [], ...(gesture ? { gesture } : {}) });
    const name = async () => (await s.get(id)).name;
    await step("a1", "g1"); await step("a2", "g1"); await step("a3", "g1");
    await step("b1", "g2");
    await step("suelto");
    await step("c1", "g2");
    await step("d1", "g2", "Nova");
    const seen: string[] = [];
    while (s.undo(id, "Tú")) seen.push(await name());
    assert.deepEqual(seen, ["c1", "suelto", "b1", "a3", start]);
    s.redo(id, "Tú");
    assert.equal(await name(), "a3", "rehacer recupera el final del gesto");
    // Tras deshacer o rehacer, el mismo gesto abre un paso nuevo.
    await step("a4", "g1");
    s.undo(id, "Tú");
    assert.equal(await name(), "a3");
    // Deshacer un paso posterior no reabre el gesto anterior: C no se junta con A.
    await step("A", "g8"); await step("B", "g9");
    s.undo(id, "Tú");
    await step("C", "g8");
    s.undo(id, "Tú");
    assert.equal(await name(), "A");
  } finally {
    await s.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
