import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import {
  isMaskable, MASK_GROUP_NAME, MASK_PROBLEMS, MASK_TYPES, maskOps, maskProblem, maskTarget, NOT_A_MASK, unmaskOps,
} from "../../../src/core/operations/mask.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/**
 * Página con: forma `r` (abajo), texto `t`, imagen `i`; texto suelto `t0` debajo de todo en otro frame `f`;
 * grupo `g` con `ga` (rect, abajo) y `gb`; grupo de máscara `mg` con `mm` (máscara) y `mc`.
 */
function doc(): JavDocument {
  return applyOps(starterDocument(), [
    { op: "insert", node: { type: "rect", id: "r", x: 0, y: 0, width: 100, height: 100 } },
    { op: "insert", node: { type: "text", id: "t", text: "hola", x: 10, y: 10 } },
    { op: "insert", node: { type: "image", id: "i", x: 20, y: 20, width: 50, height: 50 } },
    {
      op: "insert",
      node: {
        type: "frame", id: "f", x: 500, y: 0, width: 200, height: 200,
        children: [
          { type: "text", id: "t0", text: "abajo" },
          { type: "rect", id: "fr", width: 10, height: 10 },
          { type: "rect", id: "lk", width: 10, height: 10, locked: true },
        ],
      },
    },
    {
      op: "insert",
      node: {
        type: "group", id: "g", x: 1000, y: 0,
        children: [
          { type: "rect", id: "ga", x: 0, y: 0, width: 10, height: 10 },
          { type: "text", id: "gb", text: "x", x: 5, y: 5 },
        ],
      },
    },
    {
      op: "insert",
      node: {
        type: "group", id: "mg", x: 2000, y: 0,
        children: [
          { type: "ellipse", id: "mm", x: 0, y: 0, width: 10, height: 10, mask: true },
          { type: "rect", id: "mc", x: 0, y: 0, width: 20, height: 20 },
        ],
      },
    },
  ]).doc;
}

const node = (d: JavDocument, id: string): JavNode | undefined => locate(d, id)?.node;

test("re-exporta MASK_TYPES e isMaskable", () => {
  assert.equal(MASK_TYPES.length, 6);
  assert.equal(isMaskable({ type: "star" }), true);
});

test("maskProblem: cada motivo, en orden", () => {
  const d = doc();
  assert.equal(MASK_PROBLEMS.selection, "Selecciona la forma de la máscara y las capas que debe recortar");
  assert.equal(maskProblem(d, []), MASK_PROBLEMS.selection);
  assert.equal(maskProblem(d, ["r"]), MASK_PROBLEMS.selection);
  assert.equal(maskProblem(d, ["r", "r"]), MASK_PROBLEMS.selection, "ids repetidos cuentan una vez");
  assert.equal(maskProblem(d, ["mm"]), MASK_PROBLEMS.selection, "ya es máscara");
  assert.equal(maskProblem(d, ["inst/hijo"]), MASK_PROBLEMS.selection);
  assert.equal(maskProblem(d, ["r", "inst/hijo"]), "No se puede dentro de una instancia");
  assert.equal(maskProblem(d, ["r", "fr"]), "Las capas deben estar en el mismo contenedor");
  assert.equal(maskProblem(d, ["fr", "lk"]), "Hay capas bloqueadas en la selección");
  assert.equal(maskProblem(d, ["t0", "fr"]), "La capa de abajo debe ser una forma o una imagen");
  assert.equal(maskProblem(d, ["t", "i"]), "La capa de abajo debe ser una forma o una imagen");
  // El orden manda: contenedor antes que bloqueo y tipo.
  assert.equal(maskProblem(d, ["t0", "lk", "r"]), "Las capas deben estar en el mismo contenedor");
  assert.equal(maskProblem(d, ["t0", "lk"]), "Hay capas bloqueadas en la selección");
  // Válidos.
  assert.equal(maskProblem(d, ["t", "r", "i"]), null);
  const imageBelow = applyOps(d, [{ op: "move", id: "i", parent: null, index: 0 }]).doc;
  assert.equal(maskProblem(imageBelow, ["t", "i"]), null, "imagen abajo");
  assert.equal(maskProblem(d, ["ga"]), null, "una capa que ya es la de abajo de un grupo");
  assert.equal(maskProblem(d, ["gb"]), MASK_PROBLEMS.selection);
});

test("maskProblem: una capa abajo de un grupo, bloqueada o de otro tipo", () => {
  const d = applyOps(doc(), [{ op: "update", id: "ga", props: { locked: true } }]).doc;
  assert.equal(maskProblem(d, ["ga"]), MASK_PROBLEMS.locked);
  const d2 = applyOps(doc(), [{ op: "move", id: "gb", parent: "g", index: 0 }]).doc;
  assert.equal(maskProblem(d2, ["gb"]), MASK_PROBLEMS.type);
});

test("maskProblem indexado conserva motivos, orden y capas inexistentes", () => {
  const d = doc();
  const selections = [[], ["ga"], ["gb"], ["r", "r"], ["r", "inst/hijo"], ["r", "fr"], ["t0", "lk", "r"], ["t0", "lk"], ["t", "r", "i"], ["r", "missing"]];
  const index = new Map([...new Set(selections.flat())].map(id => [id, locate(d, id)]));
  const guarded = new Proxy(d, { get(target, key, receiver) {
    if (key === "pages") throw new Error("La selección ya está indexada");
    return Reflect.get(target, key, receiver);
  } });
  for (const ids of selections) assert.equal(maskProblem(guarded, ids, (_doc, id) => index.get(id) ?? null), maskProblem(d, ids), ids.join(","));
});

test("maskOps: «Grupo de máscara» en un lote, máscara abajo, grupo en bindings", () => {
  const before = doc();
  const snapshot = structuredClone(before);
  const bounds = { r: { x: 0, y: 0, w: 100, h: 100 }, t: { x: 10, y: 10, w: 30, h: 16 }, i: { x: 20, y: 20, w: 50, h: 50 } };
  const ops = maskOps(before, ["i", "t", "r"], bounds);
  const { doc: after, bindings, warnings } = applyOps(before, ops);
  const group = node(after, bindings.group)!;
  assert.equal(group.type, "group");
  assert.equal(group.name, MASK_GROUP_NAME);
  assert.equal(group.name, "Grupo de máscara");
  assert.deepEqual(group.children!.map((c) => c.id), ["r", "t", "i"]);
  assert.equal(group.children![0].mask, true);
  assert.equal(Object.hasOwn(group.children![1], "mask"), false);
  assert.deepEqual(warnings, []);
  // Un solo update por capa: mask va en el de posición de la de abajo.
  assert.equal(ops.filter((op) => op.op === "update" && op.id === "r").length, 1);
  // «Deshacer» = el documento anterior, intacto (applyOps no lo muta).
  assert.deepEqual(before, snapshot);
});

test("maskOps con una capa que ya es la de abajo de un grupo: solo la marca", () => {
  const d = doc();
  const ops = maskOps(d, ["ga"], {});
  assert.deepEqual(ops, [{ op: "update", id: "ga", props: { mask: true } }]);
  const after = applyOps(d, ops).doc;
  assert.equal(node(after, "ga")!.mask, true);
  assert.equal(node(after, "g")!.name, undefined, "el grupo no cambia de nombre");
});

test("maskOps lanza el motivo", () => {
  assert.throws(() => maskOps(doc(), ["t0", "fr"], {}), { message: "La capa de abajo debe ser una forma o una imagen" });
});

test("maskTarget y unmaskOps: por la máscara o por su grupo; el grupo se queda", () => {
  const d = doc();
  assert.equal(maskTarget(d, "mm"), "mm");
  assert.equal(maskTarget(d, "mg"), "mm");
  assert.equal(maskTarget(d, "mc"), null);
  assert.equal(maskTarget(d, "g"), null);
  assert.equal(maskTarget(d, "r"), null);
  assert.equal(maskTarget(d, "nada"), null);
  for (const id of ["mm", "mg"]) {
    const ops = unmaskOps(d, id);
    assert.deepEqual(ops, [{ op: "update", id: "mm", props: { mask: null } }]);
    const after = applyOps(d, ops).doc;
    assert.equal(Object.hasOwn(node(after, "mm")!, "mask"), false);
    assert.deepEqual(node(after, "mg")!.children!.map((c) => c.id), ["mm", "mc"]);
  }
  assert.throws(() => unmaskOps(d, "r"), { message: NOT_A_MASK });
});

test("ida y vuelta: usar como máscara y quitarla", () => {
  const d = doc();
  const masked = applyOps(d, maskOps(d, ["r", "t"], {}));
  const groupId = masked.bindings.group;
  const ops: Op[] = unmaskOps(masked.doc, groupId);
  const back = applyOps(masked.doc, ops).doc;
  assert.equal(node(back, groupId)!.type, "group");
  assert.equal(Object.hasOwn(node(back, "r")!, "mask"), false);
});
