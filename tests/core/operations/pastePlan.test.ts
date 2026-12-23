import assert from "node:assert/strict";
import { test } from "node:test";
import { planUse } from "../../../src/core/library/sync.ts";
import { CLIPBOARD_MARK, pasteOps, type ClipboardPayload } from "../../../src/core/operations/edit.ts";
import { clipboardExtras, MAX_PASTE_COMPONENT_NODES, planPaste } from "../../../src/core/operations/pastePlan.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";
import { locate } from "../../../src/core/model/tree.ts";
import { resolveColor } from "../../../src/core/render/resolve.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const NOW = "2026-11-03T10:00:00.000Z";
const LIB = "lib-abcdefghij";

function base(name: string, children: JavNode[]): JavDocument {
  return { format: "jav", version: 2, name, variables: {}, pages: [{ id: "p1", name: "Página 1", children }], meta: { createdWith: "Jav Design", createdAt: NOW, updatedAt: NOW } };
}

function kit(): JavDocument {
  const doc = base("Kit Marca", [
    { id: "btn", type: "frame", name: "Botón", reusable: true, width: 120, height: 40, fill: "$color.primary", children: [{ id: "btn-label", type: "text", text: "OK" }] },
    { id: "card", type: "frame", name: "Tarjeta", reusable: true, width: 300, height: 200, children: [{ id: "card-btn", type: "instance", ref: "btn" }] },
    { id: "shot", type: "frame", name: "Pantalla", x: 10, y: 20, width: 400, height: 300, theme: { modo: "oscuro" }, children: [{ id: "shot-card", type: "instance", ref: "card", fill: "$color.bg" }] },
  ]);
  doc.variables = { "color.primary": { type: "color", value: "#0000ff" }, "color.bg": { type: "color", value: "#eeeeee", axis: "modo", values: { oscuro: "#111111" } } };
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }];
  doc.library = { id: LIB, name: "Kit Marca", publishedAt: NOW };
  return doc;
}

const app = () => {
  const doc = base("App", [{ id: "hero", type: "frame", width: 800, height: 600 }]);
  doc.variables = { "color.primary": { type: "color", value: "#ff0000" } };
  return doc;
};

function copy(doc: JavDocument, ids: string[], docId = "kit-marca"): ClipboardPayload {
  const nodes = ids.map((id) => locate(doc, id)!.node);
  return { kind: CLIPBOARD_MARK, nodes, bounds: Object.fromEntries(nodes.map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0, w: 10, h: 10 }])), ...clipboardExtras(doc, docId, nodes) };
}

/** Aplica el plan como el servidor: un lote con ops + parche. */
function commit(doc: JavDocument, plan: { ops: Op[]; variables?: object; themes?: object }) {
  const patched = plan.variables || plan.themes ? applyVariablesPatch(doc, { variables: plan.variables as never, themes: plan.themes as never }).doc : doc;
  return applyOps(patched, plan.ops);
}

test("clipboardExtras: origen, variables, ejes, componentes y libraryRefs", () => {
  const doc = kit();
  const extras = clipboardExtras(doc, "kit-marca", [locate(doc, "shot")!.node]);
  assert.deepEqual(extras.source, { docId: "kit-marca", name: "Kit Marca", libraryId: LIB });
  assert.deepEqual(Object.keys(extras.variables ?? {}).sort(), ["color.bg", "color.primary"]);
  assert.deepEqual(extras.themes?.map((a) => a.id), ["modo"]);
  assert.deepEqual(extras.components?.map((c) => c.id).sort(), ["btn", "card"]);
  assert.deepEqual(extras.libraryRefs, { card: { lib: LIB, id: "card" }, btn: { lib: LIB, id: "btn" } });
  assert.deepEqual(clipboardExtras(doc, "kit-marca", []), {});
});

test("mismo documento y sin source: exactamente pasteOps", () => {
  const doc = kit();
  const payload = copy(doc, ["shot"]);
  const same = planPaste(doc, "kit-marca", payload, null, 24, "rename");
  assert.deepEqual(same, { ops: pasteOps(doc, payload, null, 24), conflicts: [], warnings: [], detached: 0, remapped: 0 });
  const old: ClipboardPayload = { kind: CLIPBOARD_MARK, nodes: payload.nodes, bounds: payload.bounds };
  assert.deepEqual(planPaste(app(), "app", old, "hero", 8, "keep").ops, pasteOps(app(), old, "hero", 8));
});

test("otro documento: variables nuevas, iguales y en conflicto por modo", () => {
  const payload = copy(kit(), ["btn-label", "card-btn"].slice(0, 1));
  payload.variables = { "color.primary": { type: "color", value: "#0000ff" }, "color.x": { type: "color", value: "#123456" } };
  payload.nodes = [{ id: "t", type: "text", text: "A", color: "$color.primary" }, { id: "u", type: "text", text: "B", color: "$color.x" }];
  const keep = planPaste(app(), "app", payload, null, 0, "keep");
  assert.equal(keep.conflicts.length, 1);
  assert.deepEqual(keep.variables, { "color.x": { type: "color", value: "#123456" } });
  const rename = planPaste(app(), "app", payload, null, 0, "rename");
  assert.deepEqual(Object.keys(rename.variables ?? {}).sort(), ["color.primary-2", "color.x"]);
  const result = commit(app(), rename);
  const t = result.doc.pages[0].children.find((n) => n.text === "A")!;
  assert.equal(t.color, "$color.primary-2");
  const replace = planPaste(app(), "app", payload, null, 0, "replace");
  assert.deepEqual(replace.variables?.["color.primary"], { type: "color", value: "#0000ff" });
});

test("pegar con «Renombrar» conserva el color de una capa que usa un alias (#28)", () => {
  const withAlias = (name: string, brand: string, children: JavNode[]) => {
    const doc = base(name, children);
    doc.variables = { "color.brand": { type: "color", value: brand }, "color.semantic": { type: "color", value: "$color.brand" } };
    return doc;
  };
  const rect = (id: string): JavNode => ({ id, type: "rect", width: 10, height: 10, fill: "$color.semantic" });
  const target = withAlias("Destino", "#ff0000", [rect("local")]);
  const payload = copy(withAlias("Origen", "#0000ff", [rect("copied")]), ["copied"], "origen");
  for (const variables of [payload.variables!, Object.fromEntries(Object.entries(payload.variables!).reverse())]) {
    const { doc } = commit(target, planPaste(target, "destino", { ...payload, variables }, null, 0, "rename"));
    const colorOf = (n: JavNode) => resolveColor(doc, n.fill as string);
    const [local, pasted] = doc.pages[0].children;
    assert.equal(colorOf(pasted), "#0000ff", "la capa pegada conserva el azul del origen");
    assert.equal(colorOf(local), "#ff0000", "la capa del destino conserva su rojo");
    assert.deepEqual(doc.variables["color.semantic"], target.variables["color.semantic"]);
  }
});

test("instancias: mismo id se queda, desvinculada con components, error sin ellos", () => {
  const payload = copy(kit(), ["shot"]);
  // Destino sin «Tarjeta»: se desvincula con lo copiado (y su «Botón» anidado se expande).
  const plan = planPaste(app(), "app", payload, null, 0, "keep");
  assert.equal(plan.detached, 1);
  assert.ok(plan.warnings.includes("1 instancia se desvinculó: su componente no está en este documento"));
  const after = commit(app(), plan);
  let instances = 0;
  for (const p of after.doc.pages) for (const n of p.children) JSON.stringify(n, (_k, v) => (v?.type === "instance" ? (instances++, v) : v));
  assert.equal(instances, 0);

  // Destino con el mismo «card» (y su «btn»), aunque sus claves vayan en otro orden: se queda.
  const withSame = app();
  const sameCard = structuredClone(locate(kit(), "card")!.node);
  const { id, ...rest } = sameCard;
  withSame.pages[0].children.push(structuredClone(locate(kit(), "btn")!.node), { ...rest, id } as JavNode);
  const kept = planPaste(withSame, "app", payload, null, 0, "keep");
  assert.equal(kept.detached, 0);
  assert.equal((kept.ops[0] as { node: { children: { ref: string }[] } }).node.children[0].ref, "card");
  commit(withSame, kept);

  // Destino con OTRO componente que se llama «card»: es ajeno, se desvincula con el aviso de siempre.
  const withCard = app();
  withCard.pages[0].children.push({ id: "card", type: "frame", reusable: true, name: "Mi tarjeta" });
  const foreign = planPaste(withCard, "app", payload, null, 0, "keep");
  assert.equal(foreign.detached, 1);
  assert.ok(foreign.warnings.includes("1 instancia se desvinculó: su componente no está en este documento"));
  const shot = commit(withCard, foreign).doc.pages[0].children.find((n) => n.name === "Pantalla")!;
  assert.ok(!JSON.stringify(shot).includes('"type":"instance"'));

  // Portapapeles antiguo (sin components): el «card» del destino se conserva como hoy.
  const legacy = planPaste(withCard, "app", { ...payload, components: undefined }, null, 0, "keep");
  assert.equal(legacy.detached, 0);
  commit(withCard, legacy);

  const bare: ClipboardPayload = { ...payload, components: undefined };
  assert.throws(() => planPaste(app(), "app", bare, null, 0, "keep"), (e: Error) => e.message === "«shot-card» usa el componente «card», que no está en este documento ni en lo copiado");
});

test("instancias: remapeadas a la copia de librería del destino", () => {
  const consumer = planUse(app(), { docId: "kit-marca", doc: kit() }, ["card"], { prefix: "lab12_", pageId: "libp", now: NOW }).doc;
  const plan = planPaste(consumer, "app", copy(kit(), ["shot"]), null, 0, "keep");
  assert.equal(plan.remapped, 1);
  assert.equal(plan.detached, 0);
  const insert = plan.ops[0] as { node: { children: { ref: string }[] } };
  assert.equal(insert.node.children[0].ref, "lab12_card");
  commit(consumer, plan);
});

test("theme con un eje que no cabe se quita con aviso", () => {
  const full = app();
  full.themes = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase(), modes: [{ id: `${id}1`, name: "Uno" }] }));
  const plan = planPaste(full, "app", copy(kit(), ["shot"]), null, 0, "keep");
  assert.ok(plan.warnings.includes("«Pantalla»: el eje «Modo» no cabe en este documento; se usa su modo predeterminado"));
  const insert = plan.ops[0] as { node: { theme?: unknown } };
  assert.equal(insert.node.theme, undefined);
  commit(full, plan);
});

test("portapapeles hostil: solo errores con texto", () => {
  const good = copy(kit(), ["shot"]);
  const cases: unknown[] = [
    { ...good, nodes: "x" },
    { ...good, nodes: [{ id: 5, type: "frame" }] },
    { ...good, nodes: [null] },
    { ...good, variables: [] },
    { ...good, variables: Object.fromEntries(Array.from({ length: 501 }, (_, i) => [`v${i}`, { type: "color", value: "#fff" }])) },
    { ...good, components: [{ id: "big", type: "frame", children: Array.from({ length: MAX_PASTE_COMPONENT_NODES + 1 }, (_, i) => ({ id: `c${i}`, type: "rect" })) }] },
    { ...good, components: { not: "array" } },
    { ...good, themes: "x" },
  ];
  for (const payload of cases) {
    assert.throws(
      () => planPaste(app(), "app", payload as ClipboardPayload, null, 0, "keep"),
      (e: unknown) => e instanceof Error && e.message.length > 0 && !(e instanceof TypeError),
    );
  }
  // __proto__ y variables inválidas se ignoran sin tocar prototipos.
  const proto = JSON.parse(JSON.stringify(good)) as ClipboardPayload;
  proto.variables = JSON.parse('{"__proto__": {"type":"color","value":"#fff"}, "mal": {"type":"nada"}, "color.primary": {"type":"color","value":"#0000ff"}}');
  proto.libraryRefs = JSON.parse('{"__proto__": {"lib":"x","id":"y"}}');
  const plan = planPaste(app(), "app", proto, null, 0, "keep");
  assert.equal(({} as Record<string, unknown>).type, undefined);
  assert.ok(plan.warnings.some((w) => w.includes("no son válidas")));
});
