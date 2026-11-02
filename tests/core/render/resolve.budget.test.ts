import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { expandInstance, MAX_EXPANDED_NODES } from "../../../src/core/render/resolve.ts";

/** Documento sin validar (como llegaría uno hostil si las otras capas fallaran). */
function doc(children: JavNode[]): JavDocument {
  return { format: "jav", version: 2, meta: { name: "x", createdAt: "", updatedAt: "" }, variables: {}, pages: [{ id: "p1", name: "Página 1", children }] } as unknown as JavDocument;
}
const count = (n: JavNode | null): number => (n ? 1 + (n.children ?? []).reduce((s, c) => s + count(c), 0) : 0);
const instances = (n: JavNode | null): number => (n ? (n.type === "instance" ? 1 : 0) + (n.children ?? []).reduce((s, c) => s + instances(c), 0) : 0);

test("expandInstance: un componente con K instancias de sí mismo no explota (ciclo cortado, sin instancias vivas)", () => {
  const K = 12;
  const s: JavNode = { id: "s", type: "frame", reusable: true, width: 10, height: 10, children: [] };
  for (let i = 0; i < K; i++) s.children!.push({ id: `s-i${i}`, type: "instance", ref: "s" });
  const d = doc([s, { id: "top", type: "instance", ref: "s" }]);
  const t = Date.now();
  const out = expandInstance(d, d.pages[0]!.children[1]!);
  assert.ok(Date.now() - t < 1000);
  assert.equal(count(out), 1 + K);
  // Los huecos quedan inertes: ningún render los vuelve a expandir.
  assert.equal(instances(out), 0);
});

test("expandInstance: ciclo mutuo S ↔ T se corta en la primera repetición", () => {
  const d = doc([
    { id: "s", type: "frame", reusable: true, children: [{ id: "s-t", type: "instance", ref: "t" }] },
    { id: "t", type: "frame", reusable: true, children: [{ id: "t-s", type: "instance", ref: "s" }] },
    { id: "top", type: "instance", ref: "s" },
  ]);
  const out = expandInstance(d, d.pages[0]!.children[2]!)!;
  assert.equal(count(out), 3);
  assert.equal(instances(out), 0);
});

test("expandInstance: árbol sin ciclos pero exponencial (8 niveles × 6) acotado a MAX_EXPANDED_NODES", () => {
  const comps: JavNode[] = [];
  for (let level = 0; level <= 8; level++) {
    const kids: JavNode[] = [];
    if (level < 8) for (let i = 0; i < 6; i++) kids.push({ id: `c${level}-i${i}`, type: "instance", ref: `c${level + 1}` });
    comps.push({ id: `c${level}`, type: "frame", reusable: true, children: kids });
  }
  const d = doc([...comps, { id: "top", type: "instance", ref: "c0" }]);
  const t = Date.now();
  const out = expandInstance(d, d.pages[0]!.children.at(-1)!);
  assert.ok(Date.now() - t < 2000);
  assert.ok(count(out) <= MAX_EXPANDED_NODES + 1, `${count(out)}`);
  assert.equal(instances(out), 0);
});

test("expandInstance: un caso normal no cambia (anidada expandida con ids instancia/hijo)", () => {
  const d = doc([
    { id: "btn", type: "frame", reusable: true, children: [{ id: "btn-label", type: "text", text: "Ok" }] },
    { id: "card", type: "frame", reusable: true, children: [{ id: "card-btn", type: "instance", ref: "btn" }] },
    { id: "top", type: "instance", ref: "card" },
  ]);
  const out = expandInstance(d, d.pages[0]!.children[2]!)!;
  assert.equal(out.children![0]!.id, "top/card-btn");
  assert.equal(out.children![0]!.children![0]!.id, "top/card-btn/btn-label");
});
