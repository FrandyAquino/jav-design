import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { targetsOf } from "../../../src/core/operations/flip.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { pasteStyleOps } from "../../../src/editor/lib/pasteStyle.ts";

const doc = applyOps(blankDocument("Estilo"), [
  { op: "insert", parent: null, node: { id: "a", type: "rect", x: 5, width: 40, height: 40, fill: "#ff0000", radius: 12, opacity: 0.5 } },
  { op: "insert", parent: null, node: { id: "b", type: "rect", x: 90, width: 70, height: 70, fill: "#00ff00", shadow: { x: 0, y: 2, blur: 4, color: "#000000" } } },
  { op: "insert", parent: null, node: { id: "t", type: "text", text: "Uno", color: "#ff0000", fontSize: 30 } },
  { op: "insert", parent: null, node: { id: "u", type: "text", text: "Dos", fontWeight: 700 } },
  { op: "insert", parent: null, node: { id: "e", type: "ellipse", width: 20, height: 20 } },
  { op: "insert", parent: null, node: { id: "g", type: "group", children: [{ id: "h", type: "rect" }] } },
] as Op[]).doc;
const get = (id: string) => locate(doc, id)!.node;
const props = (source: JavNode, id: string) => (pasteStyleOps(doc, source, targetsOf(doc, [id]))[0] as { props?: Record<string, unknown> } | undefined)?.props;

test("pega el aspecto y quita lo que la copiada no tiene, sin tocar tamaño ni contenido", () => {
  assert.deepEqual(props(get("a"), "b"), { shadow: null, opacity: 0.5, fill: "#ff0000", radius: 12 });
  assert.deepEqual(props(get("t"), "u"), { color: "#ff0000", fontSize: 30, fontWeight: null });
});

test("entre un texto y una figura solo pasan los efectos", () => {
  assert.deepEqual(props(get("a"), "u"), { opacity: 0.5 });
  assert.deepEqual(props(get("a"), "g"), { opacity: 0.5 });
  assert.equal(props(get("t"), "a")?.fill, undefined);
});

test("no pega variables que no existen aquí y el lote vale para el servidor", () => {
  assert.equal(props({ ...get("a"), fill: "$no.existe" } as JavNode, "b")?.fill, undefined);
  const ops = pasteStyleOps(doc, get("a"), targetsOf(doc, ["b", "u", "e", "g"]));
  assert.doesNotThrow(() => applyOps(doc, ops));
});

test("en una instancia, quitar un efecto heredado escribe su valor neutro", () => {
  const withInstance = applyOps(doc, [
    { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, opacity: 0.3, children: [{ id: "in", type: "rect", opacity: 0.2, shadow: { x: 0, y: 2, blur: 4, color: "#000000" } }] } },
    { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp" } },
  ] as Op[]).doc;
  const plain = { id: "p", type: "rect", fill: "#123456" } as JavNode;
  const ops = pasteStyleOps(withInstance, plain, targetsOf(withInstance, ["inst", "inst/in"]));
  const next = applyOps(withInstance, ops).doc;
  const root = expandInstance(next, locate(next, "inst")!.node)!;
  assert.deepEqual([root.opacity, root.children![0]!.opacity, root.fill], [1, 1, "#123456"]);
  assert.equal((root.children![0]!.shadow as { color: string }).color, "transparent");
  // Repetirlo deja lo mismo: el neutro no se pierde al volver a pegar.
  const again = applyOps(next, pasteStyleOps(next, plain, targetsOf(next, ["inst", "inst/in"]))).doc;
  assert.equal(expandInstance(again, locate(again, "inst")!.node)!.children![0]!.opacity, 1);
});

test("un texto sin color propio pinta la tinta que se ve sobre el texto de una instancia", () => {
  for (const own of [{ fill: "#ff0000" }, { color: "#ff0000" }]) {
    const base = applyOps(doc, [
      { op: "insert", parent: null, node: { id: "comp", type: "frame", reusable: true, children: [{ id: "in", type: "text", text: "x", ...own }] } },
      { op: "insert", parent: null, node: { id: "inst", type: "instance", ref: "comp" } },
    ] as Op[]).doc;
    const inkOf = (source: object) => {
      const next = applyOps(base, pasteStyleOps(base, { id: "p", type: "text", text: "y", ...source } as JavNode, targetsOf(base, ["inst/in"]))).doc;
      return expandInstance(next, locate(next, "inst")!.node)!.children![0]!.color;
    };
    assert.deepEqual([inkOf({}), inkOf({ fill: "#00ff00" })], ["#111111", "#00ff00"]);
  }
});

test("si la tinta copiada usa una variable que aquí no existe, cada capa conserva la suya", () => {
  const source = { id: "x", type: "text", text: "x", fill: "$sin.token", fontSize: 20 } as JavNode;
  const next = applyOps(doc, [
    { op: "insert", parent: null, node: { id: "tc", type: "frame", reusable: true, children: [{ id: "tt", type: "text", text: "T", color: "#ff0000" }] } },
    { op: "insert", parent: null, node: { id: "ins", type: "instance", ref: "tc" } },
    { op: "update", id: "ins/tt", props: { color: "#123456" } },
  ] as Op[]).doc;
  assert.deepEqual(pasteStyleOps(next, source, targetsOf(next, ["t", "ins/tt"])).map((op) => (op as { props: unknown }).props), [{ fontSize: 20 }, { fontSize: 20 }]);
});
