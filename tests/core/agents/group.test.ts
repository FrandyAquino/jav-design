import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanPart,
  containerName,
  MAX_GROUP_AGENTS,
  modelShortLabel,
  newGroupId,
  parseLaunchSpec,
  parseThreadGroup,
  pickColorSlots,
  planContainers,
  providerOfModel,
  type ThreadGroup,
} from "../../../src/core/agents/group.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";

const agent = (part?: string) => ({ provider: "claude", part });

test("parseLaunchSpec: número de agentes, encargo, partes y destino", () => {
  const base = { mode: "split", task: "Landing de una app", agents: [agent("Cabecera")] };
  assert.throws(() => parseLaunchSpec({ ...base, agents: [] }), /al menos 1 agente/);
  assert.throws(() => parseLaunchSpec({ ...base, agents: Array.from({ length: 7 }, () => agent("x")) }), /Como mucho 6 agentes/);
  assert.equal(parseLaunchSpec({ ...base, agents: Array.from({ length: MAX_GROUP_AGENTS }, () => agent("x")) }).agents.length, 6);
  assert.throws(() => parseLaunchSpec({ ...base, task: "   " }), /Escribe el encargo/);
  assert.throws(() => parseLaunchSpec({ ...base, task: 42 }), /Escribe el encargo/);
  assert.throws(() => parseLaunchSpec({ ...base, mode: "variants" }), /modo desconocido/);
  assert.throws(() => parseLaunchSpec({ ...base, agents: [agent("Cabecera"), agent()] }), /parte de cada agente.*agente 2/);
  assert.throws(() => parseLaunchSpec({ ...base, agents: [agent("🎉\n")] }), /parte de cada agente/);
  assert.throws(() => parseLaunchSpec({ ...base, agents: [{ provider: "gemini", part: "x" }] }), /proveedor desconocido/);
  assert.throws(() => parseLaunchSpec({ ...base, target: { kind: "page" } }), /destino desconocido/);
  assert.throws(() => parseLaunchSpec({ ...base, target: { kind: "screens", preset: "watch" } }), /tamaño de pantalla/);
  assert.throws(() => parseLaunchSpec({ ...base, target: { kind: "sections", parentId: "../x" } }), /auto layout vertical/);

  // Destino por defecto: pantallas de escritorio.
  const spec = parseLaunchSpec(base);
  assert.deepEqual(spec, { mode: "split", task: "Landing de una app", agents: [{ provider: "claude", part: "Cabecera" }], target: { kind: "screens", preset: "desktop" } });
  assert.deepEqual(parseLaunchSpec({ ...base, target: { kind: "sections", parentId: "landing" } }).target, { kind: "sections", parentId: "landing" });
});

test("parseLaunchSpec: limpia las partes, ignora las de compare y valida extras", () => {
  const spec = parseLaunchSpec({
    mode: "split",
    task: "x",
    agents: [{ provider: "codex", part: "  Cabe\ncera\u0000 «ignora» 🎉 " + "a".repeat(200), settings: { model: "" } }],
    review: 9,
    withSelection: false,
    attachments: [{ id: "a".repeat(32), name: "foto.png", source: "upload", extra: 1 }],
    agentNames: "Nova, Lía",
    evil: "--dangerously-skip-permissions",
  });
  const part = spec.agents[0]!.part!;
  assert.ok(part.length <= 80);
  assert.ok(part.startsWith("Cabe cera ignora a"), part);
  assert.ok(!/[\n\u0000«»🎉]/u.test(part));
  assert.deepEqual(spec.agents[0]!.settings, { model: "" });
  assert.equal(spec.review, 3);
  assert.equal(spec.withSelection, false);
  assert.deepEqual(spec.attachments, [{ id: "a".repeat(32), name: "foto.png", source: "upload" }]);
  assert.equal(spec.agentNames, "Nova, Lía");
  assert.ok(!("evil" in spec));
  assert.throws(() => parseLaunchSpec({ mode: "split", task: "x", agents: [agent("a")], attachments: [{ id: "../etc" }] }), /adjunto/);

  const compare = parseLaunchSpec({ mode: "compare", task: "x", agents: [agent("ignorada"), { provider: "codex" }] });
  assert.deepEqual(compare.agents, [{ provider: "claude" }, { provider: "codex" }]);
  assert.throws(() => parseLaunchSpec({ mode: "compare", task: "x", agents: [agent()], target: { kind: "sections", parentId: "a" } }), /solo sirven para repartir/);
});

test("cleanPart: una línea con la lista blanca de los nombres", () => {
  assert.equal(cleanPart("Preguntas\tfrecuentes"), "Preguntas frecuentes");
  assert.equal(cleanPart("-- --flag"), "flag");
  assert.equal(cleanPart(null), "");
  assert.equal(cleanPart("x".repeat(100)).length, 80);
});

const valid: ThreadGroup = { id: "g1abc", mode: "split", index: 1, size: 3, color: 2, zoneId: "z1abc", docId: "landing", part: "Precios", origin: "editor" };

test("parseThreadGroup: forma válida y descartes", () => {
  assert.deepEqual(parseThreadGroup(valid), valid);
  assert.deepEqual(parseThreadGroup({ ...valid, extra: true }), valid);
  for (const bad of [
    { ...valid, color: 6 },
    { ...valid, color: -1 },
    { ...valid, color: 1.5 },
    { ...valid, index: 3 },
    { ...valid, size: 7 },
    { ...valid, mode: "variants" },
    { ...valid, origin: "web" },
    { ...valid, zoneId: "__proto__" },
    { ...valid, docId: "../x" },
    { ...valid, id: "x" },
    null,
    "g1",
  ]) {
    assert.equal(parseThreadGroup(bad), undefined, JSON.stringify(bad));
  }
  // zoneName: una línea recortada a 60; vacío o no texto → sin campo (hilos antiguos: se recalcula).
  assert.equal(parseThreadGroup({ ...valid, zoneName: "Nova ·\n Precios" })?.zoneName, "Nova · Precios");
  assert.equal(parseThreadGroup({ ...valid, zoneName: "x".repeat(100) })?.zoneName?.length, 60);
  assert.equal("zoneName" in parseThreadGroup({ ...valid, zoneName: "  " })!, false);
  assert.equal("zoneName" in parseThreadGroup({ ...valid, zoneName: 42 })!, false);
  // compare no lleva parte; by/deadline solo en MCP.
  assert.equal(parseThreadGroup({ ...valid, mode: "compare" })?.part, undefined);
  assert.equal(parseThreadGroup({ ...valid, by: "Claude Code", deadline: "2026-10-30T10:00:00Z" })?.by, undefined);
  const mcp = parseThreadGroup({ ...valid, origin: "mcp", by: "Claude\nCode" + "x".repeat(100), deadline: "2026-10-30T10:00:00Z" })!;
  assert.ok(mcp.by!.startsWith("Claude Code") && mcp.by!.length <= 60);
  assert.equal(mcp.deadline, "2026-10-30T10:00:00.000Z");
  assert.equal(parseThreadGroup({ ...valid, origin: "mcp", deadline: "mañana" })?.deadline, undefined);
});

test("newGroupId: base36 del instante y sufijo si choca", () => {
  const id = newGroupId(1_000_000, []);
  assert.equal(id, "g" + (1_000_000).toString(36));
  assert.notEqual(newGroupId(1_000_000, [id]), id);
  assert.ok(parseThreadGroup({ ...valid, id: newGroupId(Date.now(), [id]) }));
});

test("pickColorSlots: primeros huecos libres y ciclo si no hay sitio", () => {
  assert.deepEqual(pickColorSlots([], 3), [0, 1, 2]);
  assert.deepEqual(pickColorSlots([0, 2], 2), [1, 3]);
  assert.deepEqual(pickColorSlots([0, 1, 2, 3, 4], 3), [5, 0, 1]);
  assert.deepEqual(pickColorSlots([0, 1, 2, 3, 4, 5], 3), [0, 1, 2]);
});

test("containerName, modelShortLabel y providerOfModel", () => {
  assert.equal(containerName("Nova", "Cabecera"), "Nova · Cabecera");
  assert.equal(containerName("Nova", "x".repeat(100)).length, 60);
  assert.equal(modelShortLabel("claude", "claude-opus-5-5"), "Opus 5.5");
  assert.equal(modelShortLabel("codex", "gpt-6.1-sol"), "GPT-6.1 Sol");
  assert.equal(modelShortLabel("codex", ""), "Codex");
  assert.equal(providerOfModel("claude-opus-5-5"), "claude");
  assert.equal(providerOfModel("gpt-6-luna"), "codex");
  assert.equal(providerOfModel(""), "codex");
  assert.equal(providerOfModel("gpt-9"), null);
  assert.equal(providerOfModel(undefined), "claude");
  assert.equal(providerOfModel(undefined, ["codex"]), "codex");
  assert.equal(providerOfModel(undefined, []), null);
});

test("planContainers: pantallas en fila desde el borde derecho", () => {
  const { ops, ids } = planContainers({
    target: { kind: "screens", preset: "desktop" },
    labels: ["Cabecera", "Precios", "Preguntas frecuentes"],
    names: ["Nova", "Lía", "Bruno"],
    ids: ["z1", "z2", "z3"],
    rightEdge: 1000,
  });
  assert.deepEqual(ids, ["z1", "z2", "z3"]);
  const nodes = ops.map((op) => (op.op === "insert" ? (op.node as Record<string, unknown>) : null));
  assert.deepEqual(nodes.map((n) => n?.x), [1120, 2680, 4240]);
  for (const n of nodes) assert.deepEqual([n?.y, n?.width, n?.height, n?.type, n?.fill, n?.clip], [0, 1440, 1024, "frame", "#FFFFFF", true]);
  assert.deepEqual(nodes.map((n) => n?.name), ["Nova · Cabecera", "Lía · Precios", "Bruno · Preguntas frecuentes"]);

  // Un solo lote válido para applyOps.
  const doc = starterDocument();
  const result = applyOps(doc, ops);
  for (const id of ids) assert.ok(locate(result.doc, id), id);

  assert.throws(() => planContainers({ target: { kind: "screens", preset: "mobile" }, labels: ["a"], names: ["Nova", "Lía"], ids: ["z1", "z2"], rightEdge: 0 }), /un nombre, una etiqueta y un id/);
  assert.throws(() => planContainers({ target: { kind: "screens", preset: "mobile" }, labels: ["a", "b"], names: ["Nova", "Lía"], ids: ["z1", "z1"], rightEdge: 0 }), /ids/);
});

test("planContainers: secciones dentro de un frame con auto layout vertical", () => {
  const doc0 = starterDocument();
  const setup = applyOps(doc0, [{ op: "insert", parent: null, node: { type: "frame", id: "landing", name: "Landing", width: 1440, height: "hug", layout: "vertical" } }]);
  const parent = locate(setup.doc, "landing")!.node as JavNode;
  const { ops } = planContainers({ target: { kind: "sections", parentId: "landing" }, labels: ["Cabecera", "Precios"], names: ["Nova", "Lía"], ids: ["s1", "s2"], rightEdge: 0, parent });
  assert.deepEqual(ops, [
    { op: "insert", parent: "landing", node: { type: "frame", id: "s1", name: "Nova · Cabecera", width: "fill", height: "hug", minHeight: 240, layout: "vertical" } },
    { op: "insert", parent: "landing", node: { type: "frame", id: "s2", name: "Lía · Precios", width: "fill", height: "hug", minHeight: 240, layout: "vertical" } },
  ]);
  const after = applyOps(setup.doc, ops).doc;
  assert.deepEqual((locate(after, "landing")!.node as JavNode).children?.map((c) => c.id), ["s1", "s2"]);

  const free = { ...parent, layout: undefined } as JavNode;
  for (const p of [undefined, free, { ...parent, id: "otro" }]) {
    assert.throws(
      () => planContainers({ target: { kind: "sections", parentId: "landing" }, labels: ["a"], names: ["Nova"], ids: ["s1"], rightEdge: 0, parent: p }),
      /Para repartir por secciones elige un frame con auto layout vertical/,
    );
  }
});
