import assert from "node:assert/strict";
import { test } from "node:test";
import { deriveTreeIndex, hasTreeIndex, PAGE_OWNER, treeIndex } from "../../../src/core/model/treeIndex.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const doc = (children: JavNode[]): JavDocument =>
  ({ format: "jav", version: 2, name: "x", variables: {}, meta: { createdAt: "", updatedAt: "" }, pages: [{ id: "p", name: "P", children }] }) as unknown as JavDocument;

test("treeIndex: nodo y dueño por id, cacheado por snapshot; un id repetido lanza", () => {
  const child: JavNode = { id: "c", type: "rect" } as JavNode;
  const root: JavNode = { id: "r", type: "frame", children: [child] } as JavNode;
  const d = doc([root]);
  assert.equal(hasTreeIndex(d), false);
  const idx = treeIndex(d);
  assert.equal(treeIndex(d), idx);
  assert.equal(idx.node("c"), child);
  assert.equal(idx.owner("c"), "r");
  assert.equal(idx.owner("r"), PAGE_OWNER + "p");
  assert.equal(idx.node("nada"), undefined);
  assert.throws(() => treeIndex(doc([root, { ...child } as JavNode])), /duplicado/);
});

test("deriveTreeIndex: las capas tapan borrados y cambios; un índice ya conocido no se sustituye", () => {
  const a: JavNode = { id: "a", type: "rect" } as JavNode;
  const b: JavNode = { id: "b", type: "rect" } as JavNode;
  const d0 = doc([a, b]);
  const i0 = treeIndex(d0);
  const a2 = { ...a, x: 1 } as JavNode;
  const d1 = doc([a2]);
  const i1 = deriveTreeIndex(d1, i0, new Map([["a", a2], ["b", null]]), new Map([["b", null]]));
  assert.equal(i1.node("a"), a2);
  assert.equal(i1.node("b"), undefined);
  assert.equal(i1.owner("b"), undefined);
  assert.equal(i1.owner("a"), PAGE_OWNER + "p");
  // El anterior no cambia.
  assert.equal(i0.node("a"), a);
  assert.equal(i0.node("b"), b);
  assert.equal(deriveTreeIndex(d1, i0, new Map(), new Map()), i1);
});

test("deriveTreeIndex: muchas capas se aplanan sin perder borrados, altas ni dueños", () => {
  let current = doc([{ id: "base", type: "rect" } as JavNode]);
  let idx = treeIndex(current);
  const alive = new Map<string, JavNode>([["base", current.pages[0]!.children[0]!]]);
  for (let i = 0; i < 100; i++) {
    const added: JavNode = { id: `n${i}`, type: "rect" } as JavNode;
    const nodes = new Map<string, JavNode | null>([[added.id, added]]);
    const owners = new Map<string, string | null>([[added.id, PAGE_OWNER + "p"]]);
    if (i % 3 === 2) {
      const victim = `n${i - 1}`;
      nodes.set(victim, null);
      owners.set(victim, null);
      alive.delete(victim);
    }
    alive.set(added.id, added);
    const next = doc([...alive.values()]);
    idx = deriveTreeIndex(next, idx, nodes, owners);
    current = next;
  }
  for (let i = 0; i < 100; i++) {
    const id = `n${i}`;
    assert.equal(idx.node(id), alive.get(id), id);
    assert.equal(idx.owner(id), alive.has(id) ? PAGE_OWNER + "p" : undefined, id);
  }
  assert.equal(idx.node("base"), alive.get("base"));
  assert.equal(treeIndex(current), idx);
});
