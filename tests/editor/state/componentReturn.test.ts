import assert from "node:assert/strict";
import { test } from "node:test";
import { getComponentReturn, resolveReturn, setComponentReturn, type ComponentReturn } from "../../../src/editor/state/componentReturn.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const inst = (type = "instance"): JavNode => ({ id: "i", type, ref: "m", name: "Botón" }) as unknown as JavNode;
const doc = (p1: JavNode[], p2: JavNode[] = []): JavDocument =>
  ({ version: 2, pages: [{ id: "p1", name: "Uno", children: p1 }, { id: "p2", name: "Dos", children: [{ id: "m", type: "frame", reusable: true }, ...p2] }] }) as unknown as JavDocument;
const back: ComponentReturn = { docId: "d", pageId: "p1", instanceId: "i", mainId: "m" };

test("la vuelta a la instancia se guarda y se olvida", () => {
  setComponentReturn(back);
  assert.equal(getComponentReturn()?.instanceId, "i");
  setComponentReturn(null);
  assert.equal(getComponentReturn(), null);
});

test("resolveReturn revalida documento, instancia, desvinculado y página", () => {
  assert.deepEqual(resolveReturn(doc([inst()]), "d", back), { ok: true, pageId: "p1", id: "i" });
  assert.equal(resolveReturn(doc([inst()]), "otro", back).ok, false);
  assert.deepEqual(resolveReturn(doc([]), "d", back), { ok: false, reason: "missing" });
  assert.deepEqual(resolveReturn(doc([inst("frame")]), "d", back), { ok: false, reason: "detached" });
  // Movida a otra página: se sigue a la instancia, no a la página antigua.
  assert.deepEqual(resolveReturn(doc([], [inst()]), "d", back), { ok: true, pageId: "p2", id: "i" });
  assert.deepEqual(resolveReturn(null, "d", back), { ok: false, reason: "document" });
});
