import assert from "node:assert/strict";
import { test } from "node:test";
import { draftBatch } from "../../../src/core/agents/draftOps.ts";

const batch = {
  intent: "Hero",
  variables: { tinta: { type: "color", value: "#1D1A16" } },
  ops: [
    { op: "insert", as: "raiz", node: { type: "frame", name: "Inicio", width: 1440, children: [{ type: "text", text: "Hola mundo" }, { type: "icon", icon: "star" }] } },
    { op: "insert", parent: "@raiz", node: { type: "image", src: "https://x.test/a.png", width: 100, height: 80 } },
    { op: "delete", id: "viejo" },
  ],
};
type AnyNode = { id: string; type: string; text?: string; src?: string; children?: AnyNode[] };
const nodeOf = (json: string, i = 0) => (draftBatch(json, "jdraft-a")?.ops[i] as unknown as { node: AnyNode } | undefined)?.node;

test("draftOps: el borrador crece con ids estables y nunca trae recursos externos", () => {
  const json = JSON.stringify(batch);
  let layers = 0;
  for (let i = 1; i <= json.length; i++) {
    const draft = draftBatch(json.slice(0, i), "jdraft-a");
    if (!draft) continue;
    const root = nodeOf(json.slice(0, i))!;
    assert.equal(root.id, "jdraft-a-0");
    root.children?.forEach((child, n) => assert.equal(child.id, `jdraft-a-0-${n}`));
    assert.ok((root.children?.length ?? 0) >= layers);
    layers = root.children?.length ?? 0;
    assert.ok(!JSON.stringify(draft).includes("x.test"));
  }
  assert.equal(layers, 2);
  assert.equal(nodeOf(json, 1)!.type, "rect");
  assert.equal(draftBatch(json, "jdraft-a")!.ops.length, 3);
});

test("draftOps: texto a medias se ve; una op que no crece espera a estar completa", () => {
  assert.equal(nodeOf('{"ops":[{"op":"insert","node":{"type":"text","text":"Hola mu')!.text, "Hola mu");
  assert.equal(draftBatch('{"ops":[{"op":"delete","id":"a"', "p"), null);
  assert.equal(draftBatch('{"ops":[{"op":"insert","node":{"type":"rect"}},{"op":"insert","node":{"type":"rect"', "p")!.ops.length, 1);
  assert.equal(draftBatch("no es json", "p"), null);
});

test("draftOps: ninguna imagen, ni con ruta relativa, llega al borrador; las variables con punto sí", () => {
  const resources = ["/api/x.png", "foto.webp", "../a.jpg", "attachment:abc", "data:image/png;base64,AA", "https://x.test/a.png"];
  for (const src of resources) {
    const draft = draftBatch(JSON.stringify({ ops: [
      { op: "insert", node: { type: "frame", fill: [{ type: "image", src }], background: `url(${src})`, children: [{ type: "image", src }, { type: "instance", ref: "c", propValues: { foto: src }, overrides: { b: { src } } }] } },
      { op: "update", id: "a", props: { src, fill: { type: "image", src }, text: src, opacity: 1 } },
      { op: "setInstance", id: "i", props: { foto: src } },
    ] }), "p")!;
    assert.equal(draft.ops.length, 2, src);
    const [insert, update] = draft.ops as unknown as [{ node: AnyNode }, { props: Record<string, unknown> }];
    assert.ok(!JSON.stringify(insert).includes(src), src);
    assert.deepEqual(update.props, { text: src, opacity: 1 });
  }
  assert.equal((nodeOf('{"ops":[{"op":"insert","node":{"type":"rect","fill":"$style.accent"}}]}') as unknown as { fill: string }).fill, "$style.accent");
});
