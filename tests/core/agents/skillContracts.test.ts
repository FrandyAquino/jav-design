import assert from "node:assert/strict";
import { test } from "node:test";
import { SKILL_CONTRACT_VERSION, SKILL_EDIT_CASES } from "../../../src/core/agents/skillContracts.ts";
import { builtinSkill } from "../../../src/core/agents/skills.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { deckOps, DeckSchema } from "../../../src/core/library/decks.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { contrastRatio } from "../../../src/core/render/contrast.ts";
import { resolveNumber } from "../../../src/core/render/resolve.ts";
import { checkEditContract, seedDocument } from "../../../scripts/benchmark/designReport.ts";

test("casos versionados: copy y revisión usan el mismo contrato que la evaluación real", () => {
  assert.equal(SKILL_CONTRACT_VERSION, "1");
  assert.deepEqual(SKILL_EDIT_CASES.map((item) => item.skill), ["copy", "revisar-rapido"]);
  for (const item of SKILL_EDIT_CASES) {
    assert.ok(builtinSkill(item.skill));
    const before = seedDocument([item]);
    const untouched = structuredClone(before);
    validateDocument(before);
    const after = applyOps(before, item.edits.map((edit) => ({ op: "update", ...edit }))).doc;
    validateDocument(after);
    assert.deepEqual(checkEditContract(before, after, item), { violations: [], unmet: [] });
    assert.deepEqual(checkEditContract(before, before, item)?.unmet, item.edits.map((edit) => edit.id));
    assert.deepEqual(after.variables, before.variables);
    assert.deepEqual(after.themes, before.themes);
    assert.deepEqual(before, untouched, "la aplicación no cambia la semilla compartida");
    assert.deepEqual(seedDocument([item]), before, "cada repetición parte de la misma semilla");
  }
});

test("el contrato detecta rediseño ajeno incluso si se cumplió la edición solicitada", () => {
  for (const item of SKILL_EDIT_CASES) {
    const before = seedDocument([item]);
    const edited = applyOps(before, item.edits.map((edit) => ({ op: "update", ...edit }))).doc;
    const neighbor = item.frames[0]!.children[0]!;
    const mutations: Op[] = [
      { op: "update", id: neighbor.id, props: { x: 999 } },
      { op: "delete", id: neighbor.id },
      { op: "insert", parent: item.frames[0]!.id, node: { id: "unrequested", type: "rect", width: 16, height: 16 } },
      { op: "move", id: neighbor.id, parent: item.frames[0]!.id, index: 2 },
      { op: "update", id: item.edits[0]!.id, props: { fontSize: 32 } },
    ];
    for (const mutation of mutations) {
      const result = checkEditContract(before, applyOps(edited, [mutation]).doc, item)!;
      assert.ok(result.violations.length > 0, `${item.id}: ${mutation.op}`);
      assert.deepEqual(result.unmet, [], "cumplir lo pedido no oculta cambios ajenos");
    }
    const wrong = applyOps(edited, [{ op: "update", id: item.edits[0]!.id,
      props: item.skill === "copy" ? { text: "Cancelar" } : { width: 120 } }]).doc;
    assert.deepEqual(checkEditContract(before, wrong, item)?.unmet, [item.edits[0]!.id]);
  }
});

function exampleDocument(): JavDocument {
  const doc = blankDocument("Ejemplos sintéticos de skills");
  return applyOps(doc, [
    { op: "insert", node: { id: "profile", type: "frame", name: "Perfil", width: 1280, height: 720, fill: "#ffffff", children: [
      { id: "notice", type: "text", text: "Aviso", x: 24, y: 24, width: 180, height: 20, color: "#aaaaaa", fontSize: 13 },
      { id: "card-a", type: "rect", x: 24, y: 64, width: 240, height: 120, radius: 8 },
      { id: "card-b", type: "rect", x: 24, y: 200, width: 240, height: 120, radius: 8 },
    ] } },
    { op: "insert", node: { id: "neighbor", type: "rect", x: 1500, y: 0, width: 240, height: 120, radius: 10 } },
  ]).doc;
}

test("ejemplos estados y móvil: las copias conservan original y vecino", () => {
  const source = exampleDocument();
  const original = structuredClone(source);
  for (const states of [["Vacío", "Cargando", "Error", "Lleno"], ["Error"]]) {
    const result = applyOps(source, states.map((state, i) => ({ op: "duplicate", id: "profile", index: 2 + i,
      props: { name: `Perfil · ${state}`, x: 1800 + i * 1400 }, as: `state${i}` })));
    assert.equal(result.doc.pages[0]!.children.length, 2 + states.length);
    for (let i = 0; i < states.length; i++) {
      const copy = locate(result.doc, result.bindings[`state${i}`]!)!.node;
      assert.equal(copy.name, `Perfil · ${states[i]}`);
      assert.equal(copy.children![0]!.text, "Aviso");
      assert.notEqual(copy.children![0]!.id, "notice");
    }
    assert.deepEqual(result.doc.pages[0]!.children.slice(0, 2), source.pages[0]!.children);
    validateDocument(result.doc);
  }
  const mobile = applyOps(source, [{ op: "duplicate", id: "profile", index: 2, props: { name: "Perfil · Móvil", width: 390, x: 1800 }, as: "mobile" }]);
  assert.equal(locate(mobile.doc, mobile.bindings.mobile!)!.node.width, 390);
  assert.deepEqual(mobile.doc.pages[0]!.children.slice(0, 2), source.pages[0]!.children);
  assert.deepEqual(source, original);
  validateDocument(mobile.doc);
});

test("ejemplo accesible: mejora contraste sin agrandar texto de escritorio ni tocar vecinos", () => {
  const before = exampleDocument();
  const after = applyOps(before, [{ op: "update", id: "notice", props: { color: "#595959" } }]).doc;
  const old = locate(before, "notice")!.node, next = locate(after, "notice")!.node;
  assert.ok(contrastRatio(old.color!, "#ffffff") < 4.5);
  assert.ok(contrastRatio(next.color!, "#ffffff") >= 4.5);
  assert.deepEqual(next, { ...old, color: "#595959" });
  assert.deepEqual(locate(after, "neighbor")!.node, locate(before, "neighbor")!.node);
  validateDocument(after);
});

test("ejemplo variables: radios exactos sin modificar tokens existentes, modos o vecino", () => {
  const before = applyVariablesPatch(exampleDocument(), {
    themes: { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } },
    variables: { tinta: { type: "color", axis: "modo", value: "#1F1F1F", values: { oscuro: "#202020" } } },
  }).doc;
  const withToken = applyVariablesPatch(before, { variables: { "radio.tarjeta": { type: "number", value: 8 } } }).doc;
  const after = applyOps(withToken, ["card-a", "card-b"].map((id) => ({ op: "update", id, props: { radius: "$radio.tarjeta" } }))).doc;
  assert.deepEqual(after.variables, { ...before.variables, "radio.tarjeta": { type: "number", value: 8 } });
  assert.deepEqual(after.themes, before.themes);
  for (const id of ["card-a", "card-b"]) {
    assert.deepEqual(locate(after, id)!.node, { ...locate(before, id)!.node, radius: "$radio.tarjeta" });
    for (const mode of ["claro", "oscuro"]) {
      assert.equal(resolveNumber(after, locate(after, id)!.node.radius, 0, { modo: mode }), locate(before, id)!.node.radius);
    }
  }
  assert.deepEqual(locate(after, "neighbor")!.node, locate(before, "neighbor")!.node);
  validateDocument(after);
});

test("ejemplo deck: tres diapositivas válidas y editables, sin alterar diseños ni recursos previos", () => {
  const before = exampleDocument();
  const deck = DeckSchema.parse({ style: "editorial", mode: "claro", slides: [
    { template: "portada", title: "Propuesta" },
    { template: "contenido", title: "Problema", body: "Por confirmar" },
    { template: "cierre", title: "Siguiente paso", body: "Validar la propuesta" },
  ] });
  const after = applyOps(before, deckOps(deck, { page: before.pages[0]!.id, x: 1800, y: 0 })).doc;
  assert.deepEqual(after.pages[0]!.children.slice(0, 2), before.pages[0]!.children);
  assert.deepEqual(after.variables, before.variables);
  assert.deepEqual(after.themes, before.themes);
  const slides = after.pages[0]!.children.slice(2);
  assert.equal(slides.length, 3);
  for (const slide of slides) {
    assert.equal(slide.type, "frame");
    assert.equal(slide.width, 1280);
    assert.equal(slide.height, 720);
    assert.ok(slide.children!.every((node) => node.type === "text" || node.type === "rect"));
  }
  validateDocument(after);
});
