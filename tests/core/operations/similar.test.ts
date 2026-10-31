import assert from "node:assert/strict";
import { test } from "node:test";
import { similarIds } from "../../../src/core/operations/similar.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function docOf(children: JavNode[], other: JavNode[] = []): JavDocument {
  const doc = starterDocument();
  const first = doc.pages[0];
  return {
    ...doc,
    pages: [
      { ...first, children },
      { id: "p2", name: "Otra", children: other },
    ],
  };
}
const P = starterDocument().pages[0].id;
const n = (id: string, type: JavNode["type"], extra: Partial<JavNode> = {}): JavNode => ({ id, type, ...extra }) as JavNode;

test("instancias: mismo ref", () => {
  const doc = docOf([n("a", "instance", { ref: "A" }), n("b", "instance", { ref: "B" }), n("c", "instance", { ref: "A" })]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "c"]);
});

test("textos: familia, tamaño y peso con valores por defecto", () => {
  const doc = docOf([
    n("a", "text", { text: "x" }),
    n("b", "text", { text: "y", fontFamily: "Inter", fontSize: 16, fontWeight: 400 }),
    n("c", "text", { text: "z", fontSize: 18, fontWeight: 700 }),
    n("d", "text", { text: "w", fontFamily: "Roboto" }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "b"]);
  assert.deepEqual(similarIds(doc, P, ["c"]), ["c"]);
});

test("formas: tipo, relleno, borde y radio; claves en otro orden y forma de lista cuentan igual", () => {
  const doc = docOf([
    n("a", "rect", { fill: "#f00", radius: 4, stroke: { color: "#000", width: 1 } }),
    n("b", "rect", { fill: ["#f00"] as unknown as string, radius: 4, stroke: { width: 1, color: "#000" } }),
    n("c", "rect", { fill: "#f00", radius: 8, stroke: { color: "#000", width: 1 } }),
    n("d", "rect", { fill: "#f00", radius: 4 }),
    n("e", "ellipse", { fill: "#f00", radius: 4, stroke: { color: "#000", width: 1 } }),
    n("f", "rect", { fill: "#0f0", radius: 4, stroke: { color: "#000", width: 1 } }),
    n("g", "rect"),
    n("h", "rect"),
  ]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "b"]);
  assert.deepEqual(similarIds(doc, P, ["g"]), ["g", "h"]);
});

test("frames: un componente solo coincide consigo mismo", () => {
  const doc = docOf([
    n("a", "frame", { fill: "#fff", children: [] }),
    n("b", "frame", { fill: "#fff", children: [] }),
    n("k", "frame", { fill: "#fff", reusable: true, children: [] }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "b"]);
  assert.deepEqual(similarIds(doc, P, ["k"]), ["k"]);
});

test("iconos por icon, imágenes por src, grupos por nombre", () => {
  const doc = docOf([
    n("i1", "icon", { icon: "star" }),
    n("i2", "icon", { icon: "heart" }),
    n("i3", "icon", { icon: "star" }),
    n("m1", "image", { src: "a.png" }),
    n("m2", "image", { src: "b.png" }),
    n("m3", "image", { src: "a.png" }),
    n("g1", "group", { name: "Tarjeta", children: [] }),
    n("g2", "group", { name: "Otro", children: [] }),
    n("g3", "group", { name: "Tarjeta", children: [] }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["i1"]), ["i1", "i3"]);
  assert.deepEqual(similarIds(doc, P, ["m1"]), ["m1", "m3"]);
  assert.deepEqual(similarIds(doc, P, ["g1"]), ["g1", "g3"]);
});

test("semillas mezcladas: unión, en orden de documento y sin duplicados", () => {
  const doc = docOf([
    n("t1", "text", { text: "a" }),
    n("i1", "icon", { icon: "star" }),
    n("t2", "text", { text: "b" }),
    n("i2", "icon", { icon: "star" }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["i2", "t1", "i1"]), ["t1", "i1", "t2", "i2"]);
});

test("profundidad: baja a hijos de frames y grupos, pero no abre instancias", () => {
  const doc = docOf([
    n("a", "text", { text: "a" }),
    n("f", "frame", { children: [n("b", "text", { text: "b" }), n("g", "group", { children: [n("c", "text", { text: "c" })] })] }),
    n("inst", "instance", { ref: "X", children: [n("inst/t", "text", { text: "t" })] }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "b", "c"]);
});

test("ocultos, bloqueados y lo que está dentro de ellos quedan fuera", () => {
  const doc = docOf([
    n("a", "text", { text: "a" }),
    n("h", "text", { text: "h", visible: false }),
    n("l", "text", { text: "l", locked: true }),
    n("f", "frame", { locked: true, children: [n("x", "text", { text: "x" })] }),
    n("v", "frame", { visible: false, children: [n("y", "text", { text: "y" })] }),
    n("ok", "text", { text: "ok" }),
  ]);
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a", "ok"]);
});

test("otra página fuera; semillas de otra página, internas de instancia o inexistentes se ignoran", () => {
  const doc = docOf(
    [n("a", "text", { text: "a" }), n("inst", "instance", { ref: "X", children: [n("inst/t", "text", { text: "t" })] })],
    [n("z", "text", { text: "z" })],
  );
  assert.deepEqual(similarIds(doc, P, ["a"]), ["a"]);
  assert.deepEqual(similarIds(doc, P, ["z"]), []);
  assert.deepEqual(similarIds(doc, P, ["inst/t", "nope"]), []);
  assert.deepEqual(similarIds(doc, "p2", ["z", "a"]), ["z"]);
  assert.deepEqual(similarIds(doc, "no-page", ["a"]), []);
});
