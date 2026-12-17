import assert from "node:assert/strict";
import { test } from "node:test";
import { variantsFixture } from "../../../scripts/check-react-export.ts";
import { designComponents, matchComponent, type Candidate, type ProjectExport } from "../../../src/core/handoff/componentMatch.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

test("la selección describe una sola vez al dueño de variantes, los intercambios y los nombres de React, sin copiar textos", () => {
  const doc = variantsFixture();
  const root = locate(doc, "screen")!.node;
  const components = designComponents(doc, root);
  const [button] = components.filter(c => c.id === "btn-set");
  assert.equal(components.filter(c => c.id === "btn-set").length, 1);
  assert.equal(button.name, "Botón");
  assert.deepEqual(button.axes[0], { id: "size", values: ["sm", "md", "lg"] });
  assert.deepEqual(button.props, [{ id: "label", type: "text" }, { id: "showIcon", type: "boolean" }, { id: "icon", type: "swap" }]);
  assert.deepEqual(button.slots, [{ name: "Acciones", prop: "children" }]);
  assert.ok(button.instances?.includes("b-large"));
  assert.ok(button.sources?.includes("btn-lg-normal"));
  assert.ok(components.some(c => c.id === "ico-heart"));
  assert.ok(components.some(c => c.id === "ico-arrow"));
  assert.ok(components.find(c => c.id === "card")!.props.some(p => p.id === "title" && p.type === "text"));
  assert.doesNotMatch(JSON.stringify(components), /Comprar|Pagar|Extra|Corazón/);
});

test("los motivos de reserva respetan los overrides de texto, el tema del componente y el perfil de la selección", () => {
  const doc = variantsFixture();
  const root = locate(doc, "screen")!.node;
  root.children = [locate(doc, "b-override")!.node];
  const button = () => designComponents(doc, root).find(c => c.id === "btn-set")!;
  assert.deepEqual(button().reasons, []);
  root.children[0].overrides = { "btn-md-normal-label": { color: "#fff" } };
  locate(doc, "btn-lg-normal")!.node.theme = { mode: "dark" };
  root.responsive = { enabled: true };
  const reasons = button().reasons!.join(" ");
  assert.match(reasons, /override/i);
  assert.match(reasons, /tema/i);
  assert.match(reasons, /responsive/i);
});

const candidate: Candidate = {
  id: "btn", name: "Button", props: [{ id: "label", type: "text" }], axes: [{ id: "size", values: ["sm", "md"] }],
  slots: [{ name: "Acciones", prop: "children" }],
};
const button: ProjectExport = {
  identity: "a", module: "./button", export: "Button", name: "Button",
  props: [
    { name: "label", required: true, accepts: ["text"] },
    { name: "variant", required: true, accepts: [], literals: ["sm", "md"] },
    { name: "children", required: false, accepts: ["slot"] },
    { name: "className", required: false, accepts: ["text"] },
  ],
};

test("una reexportación del mismo símbolo no crea ambigüedad y la variante se mapea por sus valores", () => {
  const result = matchComponent(candidate, [button, { ...button, module: "./ui/index" }]);
  assert.equal(result.status, "compatible");
  assert.deepEqual(result.mapping, { module: "./button", export: "Button", props: { size: "variant" } });
  assert.equal(candidate.codeConnect, undefined);
});

test("el vínculo explícito prevalece, pero nunca se sustituye un export retirado por un homónimo", () => {
  const named = { ...button, identity: "b", module: "./real", export: "Primary" };
  const codeConnect = { module: "./real", export: "Primary", props: { size: "variant" } };
  const design = { ...candidate, codeConnect };
  const result = matchComponent(design, [button, named]);
  assert.equal(result.status, "explicit");
  assert.deepEqual(result.mapping, codeConnect);
  const missing = matchComponent(design, [button]);
  assert.equal(missing.status, "missing");
  assert.equal(missing.mapping, undefined);
  assert.match(missing.reasons.join(" "), /export/i);
  const stale = matchComponent({ ...design, codeConnect: { ...codeConnect, props: { old: "variant" } } }, [named]);
  assert.equal(stale.status, "incompatible");
  assert.equal(stale.mapping, undefined);
});

test("dos símbolos compatibles mantienen la decisión abierta y uno incompatible deja pasar al único válido", () => {
  const other = { ...button, identity: "b", module: "./other" };
  const ambiguous = matchComponent(candidate, [button, other]);
  assert.equal(ambiguous.status, "ambiguous");
  assert.equal(ambiguous.mapping, undefined);
  assert.equal(ambiguous.alternatives.length, 2);
  const extra = { ...other, props: [...button.props!, { name: "onSave", required: true, accepts: [] }] };
  const unique = matchComponent(candidate, [button, extra]);
  assert.equal(unique.mapping?.module, "./button");
  assert.match(JSON.stringify(unique.alternatives), /onSave/);
  for (const input of [extra, { ...button, props: button.props!.filter(p => p.name !== "className") },
    { ...button, props: button.props!.map(p => p.name === "variant" ? { ...p, literals: ["sm"] } : p) },
    { ...button, props: button.props!.map(p => p.name === "children" ? { ...p, accepts: [] } : p) }]) {
    const result = matchComponent(candidate, [input]);
    assert.equal(result.status, "incompatible");
    assert.equal(result.mapping, undefined);
  }
});

test("ni el nombre solo ni un diseño con una reserva justifican un import", () => {
  const empty = { ...candidate, props: [], axes: [], slots: [] };
  assert.equal(matchComponent(empty, [{ ...button, props: [button.props![3]] }]).status, "suggestion");
  assert.equal(matchComponent(candidate, [{ ...button, props: undefined }]).status, "suggestion");
  const blocked = matchComponent({ ...candidate, reasons: ["tema propio"] }, [button]);
  assert.equal(blocked.status, "incompatible");
  assert.equal(blocked.mapping, undefined);
});

test("confirmar una propuesta obsoleta no sustituye el vínculo que otra persona acaba de guardar", () => {
  const source = variantsFixture();
  const root = locate(source, "screen")!.node;
  const owner = designComponents(source, root).find(c => c.id === "btn-set")!;
  const expectedCodeConnect = JSON.stringify(owner.codeConnect);
  const newer = { module: "./new", export: "Button" };
  const { doc } = applyOps(source, [{ op: "update", id: owner.id, expectedCodeConnect, props: { codeConnect: newer } }]);
  assert.throws(() => applyOps(doc, [
    { op: "update", id: root.id, props: { name: "No debe persistir" } },
    { op: "update", id: owner.id, expectedCodeConnect, props: { codeConnect: { module: "./old", export: "Button" } } },
  ]), /Code Connect cambió/);
  assert.deepEqual(locate(doc, owner.id)!.node.codeConnect, newer);
  assert.equal(locate(doc, root.id)!.node.name, root.name);
});
