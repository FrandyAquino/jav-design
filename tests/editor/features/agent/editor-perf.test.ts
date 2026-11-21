import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import { createLayerNameSelector } from "../../../../src/editor/features/agent/layerNameSelector.ts";

function document(name = "Nombre"): JavDocument {
  const doc = blankDocument("Prueba");
  doc.pages[0]!.children = [{ id: "ab1234", type: "rect", name }];
  return doc;
}

test("chips de chat no recorren el documento por cámara, hover o streaming", () => {
  let reads = 0;
  const doc = new Proxy(document(), { get(target, property, receiver) {
    if (property === "pages") reads++;
    return Reflect.get(target, property, receiver);
  } });
  const select = createLayerNameSelector("ab1234");
  assert.equal(select({ doc }), "Nombre");
  assert.ok(reads > 0);
  reads = 0;
  for (let i = 0; i < 1000; i++) assert.equal(select({ doc }), "Nombre");
  assert.equal(reads, 0);
});

test("chips actualizan nombre, eliminación, carga y retorno a un snapshot anterior", () => {
  const before = document(), renamed = document("Renombrado"), removed = blankDocument("Vacío");
  const select = createLayerNameSelector("ab1234");
  assert.equal(select({ doc: null }), null);
  assert.equal(select({ doc: before }), "Nombre");
  assert.equal(select({ doc: renamed }), "Renombrado");
  assert.equal(select({ doc: removed }), null);
  assert.equal(select({ doc: before }), "Nombre");
  assert.equal(select({ doc: null }), null);
});

test("chips conservan nombres efectivos de instancias y tipo de capas sin nombre", () => {
  const doc = blankDocument("Instancias");
  doc.pages[0]!.children = [
    { id: "component", type: "frame", reusable: true, children: [{ id: "child", type: "text", name: "Original", text: "Texto" }] },
    { id: "instance", type: "instance", ref: "component", overrides: { child: { name: "Instancia" } } },
    { id: "unnamed", type: "rect" },
  ];
  assert.equal(createLayerNameSelector("instance/child")({ doc }), "Instancia");
  assert.equal(createLayerNameSelector("unnamed")({ doc }), "Rectángulo");
  for (const id of ["", "no existe", "<script>", "missing"]) assert.equal(createLayerNameSelector(id)({ doc }), null);
});
