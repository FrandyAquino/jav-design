import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import { parseLaunchSpec, type ThreadGroup } from "../../../../src/core/agents/group.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import {
  DEFAULT_MULTI,
  countDownBlocker,
  countUpBlocker,
  initialDraft,
  launchBlocker,
  launchLabel,
  missingParts,
  modelCatalog,
  multiPrefsOf,
  nextCompareModel,
  normalizeMulti,
  partPlaceholder,
  roleNote,
  rowColors,
  selectedTarget,
  setCount,
  setMode,
  setPart,
  setRowModel,
  setTarget,
  targetOptions,
  toLaunchSpec,
  type LaunchContext,
  type LaunchDraft,
} from "../../../../src/editor/features/agent/launchModel.ts";

const both = modelCatalog({ claude: true, codex: true });
const claudeBase = { provider: "claude" as const, settings: defaultSettings("claude") };
const draftOf = (mode: "split" | "compare", count: number) => initialDraft({ mode, count, preset: "desktop" }, claudeBase, both);
const key = (r: { provider: string; model: string }) => `${r.provider}:${r.model}`;

const docOf = (children: JavNode[]): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables: {},
  pages: [{ id: "p1", name: "Página 1", children }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});
const doc = docOf([
  { id: "landing", type: "frame", name: "Landing", layout: "vertical", children: [{ id: "hero", type: "frame", name: "Hero", layout: "vertical" }] },
  { id: "row", type: "frame", name: "Fila", layout: "horizontal" },
  { id: "free", type: "frame", name: "Libre" },
  { id: "r1", type: "rect" },
]);

test("lanzador: borrador inicial con lo recordado", () => {
  const d = draftOf("split", 3);
  assert.equal(d.rows.length, 3);
  assert.ok(d.rows.every((r) => key(r) === "claude:claude-sonnet-5-5" && r.part === ""));
  assert.deepEqual(multiPrefsOf(d), { mode: "split", count: 3, preset: "desktop" });
});

test("lanzador: setCount entre 1 y 6, añade al final y quita las últimas", () => {
  let d = draftOf("split", 3);
  d = setPart(d, 0, "Cabecera");
  assert.equal(setCount(d, 0, both).rows.length, 1);
  assert.equal(setCount(d, 9, both).rows.length, 6);
  assert.equal(setCount(d, 1, both).rows[0]!.part, "Cabecera");
  const up = setCount(d, 4, both);
  assert.equal(up.rows[3]!.part, "");
  assert.equal(up.rows[0]!.part, "Cabecera");
  assert.equal(countUpBlocker(setCount(d, 6, both)), "Máximo 6 agentes");
  assert.equal(countDownBlocker(setCount(d, 1, both)), "Mínimo 1 agente");
  assert.equal(countUpBlocker(d), null);
  assert.equal(countDownBlocker(d), null);
});

test("lanzador: en Lado a lado el modelo añadido no repite mientras haya libres", () => {
  const d = draftOf("compare", 6);
  const keys = d.rows.map(key);
  assert.equal(new Set(keys).size, 6);
  assert.equal(keys[0], "claude:claude-sonnet-5-5");
  // El siguiente al de la última fila en el catálogo.
  assert.equal(keys[1], "claude:claude-haiku-5-5");
  assert.equal(keys[2], "codex:");
});

test("lanzador: nextCompareModel repite el último si están todos en uso", () => {
  const onlyClaude = modelCatalog({ claude: true, codex: false });
  assert.ok(onlyClaude.every((c) => c.provider === "claude"));
  const rows = onlyClaude.map((c) => ({ ...c }));
  assert.deepEqual(nextCompareModel(rows, onlyClaude), rows.at(-1));
  // Sin proveedores instalados se ofrece el catálogo entero.
  assert.equal(modelCatalog({}).length, both.length);
});

test("lanzador: pasar a Lado a lado con el mismo modelo en todas las filas diversifica; las partes se conservan", () => {
  let d = setPart(draftOf("split", 3), 1, "Precios");
  d = setMode(d, "compare", both);
  assert.equal(new Set(d.rows.map(key)).size, 3);
  assert.equal(d.rows[1]!.part, "Precios");
  d = setMode(d, "split", both);
  assert.equal(d.rows[1]!.part, "Precios");
  // Con modelos ya distintos no se toca nada.
  const custom = setRowModel(draftOf("split", 2), 1, "codex", "gpt-6-luna");
  assert.deepEqual(setMode(custom, "compare", both).rows.map(key), ["claude:claude-sonnet-5-5", "codex:gpt-6-luna"]);
});

test("lanzador: setRowModel conserva el esfuerzo solo si el proveedor lo admite", () => {
  let d = setRowModel(draftOf("split", 1), 0, "claude", "claude-opus-5-5", "max");
  assert.equal(d.rows[0]!.effort, "max");
  d = setRowModel(d, 0, "codex", "gpt-6.1-sol");
  assert.equal(d.rows[0]!.effort, null);
  assert.equal(setRowModel(d, 0, "codex", "no-existe"), d);
  assert.equal(setRowModel(d, 5, "codex", ""), d);
});

test("lanzador: setPart recorta a 80", () => {
  assert.equal(setPart(draftOf("split", 1), 0, "x".repeat(200)).rows[0]!.part.length, 80);
  assert.equal(partPlaceholder(0), "Parte 1: p. ej. Cabecera");
  // Caben sin cortarse en el campo a 320 px de panel: cortos y distintos.
  const all = Array.from({ length: 6 }, (_, i) => partPlaceholder(i));
  assert.ok(all.every((p) => p.length <= "Parte 1: p. ej. Cabecera".length), JSON.stringify(all));
  assert.equal(new Set(all.map((p) => p.split("p. ej. ")[1])).size, 6);
});

test("destino: «Secciones dentro de «X»» solo con un frame vertical seleccionado y en Repartir", () => {
  const values = (sel: string[], mode: "split" | "compare" = "split") => targetOptions(doc, sel, mode).map((o) => o.value);
  assert.deepEqual(values([]), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing"]), ["sections", "desktop", "tablet", "mobile"]);
  assert.equal(targetOptions(doc, ["landing"], "split")[0]!.label, "Secciones dentro de «Landing»");
  assert.deepEqual(targetOptions(doc, ["landing"], "split")[0]!.target, { kind: "sections", parentId: "landing" });
  assert.deepEqual(values(["hero"]), ["sections", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing"], "compare"), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing", "hero"]), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["row"]), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["free"]), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["r1"]), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["nope"]), ["desktop", "tablet", "mobile"]);
  assert.equal(targetOptions(null, ["landing"], "split").length, 3);
  assert.equal(targetOptions(doc, [], "split")[0]!.label, "Pantallas nuevas · Escritorio 1440");
});

test("destino: secciones por defecto mientras se ofrezcan; elegir una pantalla la recuerda", () => {
  const d = draftOf("split", 3);
  const withSections = targetOptions(doc, ["landing"], "split");
  const screens = targetOptions(doc, [], "split");
  assert.equal(selectedTarget(d, withSections).value, "sections");
  assert.equal(selectedTarget(d, screens).value, "desktop");
  const mobile = setTarget(d, "mobile");
  assert.equal(selectedTarget(mobile, withSections).value, "mobile");
  assert.equal(mobile.preset, "mobile");
  const sections = setTarget(mobile, "sections");
  assert.equal(selectedTarget(sections, withSections).value, "sections");
  // Si la selección cambia y ya no se ofrecen, vuelve a la pantalla recordada.
  assert.equal(selectedTarget(sections, screens).value, "mobile");
});

const ctx = (over: Partial<LaunchContext> = {}): LaunchContext => ({
  connected: true,
  uploading: false,
  task: "Una landing",
  permissions: { level: "design" },
  available: { claude: true, codex: true },
  runningGrouped: 0,
  ...over,
});
const filled = (d: LaunchDraft) => d.rows.reduce((acc, _, i) => setPart(acc, i, `Parte ${i}`), d);

test("lanzar: cada motivo en el orden de la experiencia", () => {
  const empty = draftOf("split", 3);
  const ok = filled(empty);
  const withCodex = setRowModel(ok, 2, "codex", "");
  // Todos los fallos a la vez: gana el primero y, al resolverlo, el siguiente.
  const all: Partial<LaunchContext> = { connected: false, launching: true, uploading: true, task: " ", permissions: { level: "read" }, available: { claude: false, codex: false }, runningGrouped: 4 };
  const steps: [Partial<LaunchContext>, string][] = [
    [{}, "Sin conexión con el servidor"],
    [{ connected: true }, "Lanzando…"],
    [{ launching: false }, "Esperando a que suban las imágenes"],
    [{ uploading: false }, "Escribe el encargo"],
  ];
  let acc: Partial<LaunchContext> = { ...all };
  for (const [fix, msg] of steps) {
    acc = { ...acc, ...fix };
    assert.equal(launchBlocker(withCodex, ctx(acc)), msg);
  }
  acc = { ...acc, task: "Una landing" };
  assert.equal(launchBlocker(setPart(withCodex, 1, "  "), ctx(acc)), "Escribe la parte de cada agente");
  assert.equal(launchBlocker(withCodex, ctx(acc)), "Con Solo lectura los agentes no pueden diseñar; elige Editar");
  acc = { ...acc, permissions: { level: "design" } };
  assert.equal(launchBlocker(withCodex, ctx(acc)), "Codex no está instalado");
  acc = { ...acc, available: { claude: false, codex: true } };
  assert.equal(launchBlocker(withCodex, ctx(acc)), "Claude Code no está instalado");
  acc = { ...acc, available: { claude: true, codex: true } };
  assert.equal(launchBlocker(withCodex, ctx(acc)), "Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más");
  acc = { ...acc, runningGrouped: 3 };
  assert.equal(launchBlocker(withCodex, ctx(acc)), null);
});

test("lanzar: sin hueco y partes en Lado a lado", () => {
  const ok = filled(draftOf("split", 2));
  assert.equal(launchBlocker(ok, ctx({ runningGrouped: 6 })), "Ya hay 6 agentes trabajando en paralelo; detén alguno para lanzar más");
  assert.equal(launchBlocker(ok, ctx({ runningGrouped: 5 })), "Ya hay 5 agentes trabajando en paralelo; puedes lanzar 1 más");
  // En Lado a lado no hacen falta partes.
  assert.equal(launchBlocker(draftOf("compare", 3), ctx()), null);
  assert.deepEqual(missingParts(draftOf("compare", 3)), []);
  // Una parte que solo tiene caracteres no admitidos cuenta como vacía.
  assert.deepEqual(missingParts(setPart(ok, 1, "🎉🎉")), [1]);
  assert.equal(launchBlocker(draftOf("split", 1), ctx()), "Escribe la parte de cada agente");
});

const specInput = (d: LaunchDraft, selection: string[] = []) => ({
  task: "  Una landing de café  ",
  permissions: { level: "documents" as const, export: true, remoteImages: true },
  settings: { claude: { budgetUsd: 2 }, codex: { budgetUsd: 3 } },
  options: targetOptions(doc, selection, d.mode),
  review: 1,
  withSelection: true,
});

test("toLaunchSpec: Repartir con partes limpias, destino y ajustes de Diseñador", () => {
  let d = draftOf("split", 2);
  d = setPart(d, 0, "  Cabecera\n");
  d = setPart(d, 1, "Precios 🎉");
  d = setRowModel(d, 1, "codex", "gpt-6.1-sol", "high");
  const spec = toLaunchSpec(d, specInput(d, ["landing"]));
  assert.equal(spec.mode, "split");
  assert.equal(spec.task, "Una landing de café");
  assert.deepEqual(spec.target, { kind: "sections", parentId: "landing" });
  assert.deepEqual(spec.agents.map((a) => a.part), ["Cabecera", "Precios"]);
  assert.deepEqual(spec.agents.map((a) => a.provider), ["claude", "codex"]);
  const [a, b] = spec.agents.map((x) => x.settings as ReturnType<typeof defaultSettings>);
  assert.equal(a!.plan, false);
  assert.equal(a!.permissions.remoteImages, false);
  assert.equal(a!.budgetUsd, 2);
  // Codex no admite presupuesto.
  assert.equal(b!.budgetUsd, null);
  assert.deepEqual([b!.model, b!.effort], ["gpt-6.1-sol", "high"]);
  assert.equal(spec.review, 1);
  assert.equal("role" in spec, false);
  // El servidor lo acepta tal cual.
  assert.deepEqual(parseLaunchSpec(JSON.parse(JSON.stringify(spec))).agents.map((x) => x.part), ["Cabecera", "Precios"]);
});

test("toLaunchSpec: Lado a lado sin partes y en pantallas", () => {
  const d = setTarget(setPart(draftOf("compare", 3), 0, "ignorada"), "tablet");
  const spec = toLaunchSpec(d, specInput(d, ["landing"]));
  assert.deepEqual(spec.target, { kind: "screens", preset: "tablet" });
  assert.ok(spec.agents.every((a) => a.part === undefined));
  assert.equal(new Set(spec.agents.map((a) => `${a.provider}:${(a.settings as { model: string }).model}`)).size, 3);
  assert.equal(parseLaunchSpec(JSON.parse(JSON.stringify(spec))).agents.length, 3);
});

test("textos: botón, nota del Crítico", () => {
  assert.equal(launchLabel(3), "Lanzar 3 agentes");
  assert.equal(launchLabel(1), "Lanzar 1 agente");
  assert.equal(roleNote("critic"), "Los agentes en paralelo trabajan como Diseñador.");
  assert.equal(roleNote("designer"), null);
});

const groupThread = (id: string, color: number, running: boolean): ChatThread => {
  const group: ThreadGroup = { id: "gabc", mode: "split", index: 0, size: 1, color, zoneId: "z", docId: "doc", origin: "editor" };
  return { id, provider: "claude", model: "", title: "", status: running ? "running" : "idle", items: [], sessions: {}, group, createdAt: "", updatedAt: "" };
};

test("colores de las filas: los primeros libres respecto a los grupos que trabajan", () => {
  assert.deepEqual(rowColors([], 3), [0, 1, 2]);
  assert.deepEqual(rowColors([groupThread("a", 0, true), groupThread("b", 2, true), groupThread("c", 1, false)], 2), [1, 3]);
});

test("prefs multi: normalización", () => {
  assert.deepEqual(normalizeMulti(undefined), DEFAULT_MULTI);
  assert.deepEqual(normalizeMulti({ mode: "compare", count: 9, preset: "mobile" }), { mode: "compare", count: 6, preset: "mobile" });
  assert.deepEqual(normalizeMulti({ mode: "x", count: 0, preset: "__proto__" }), { mode: "split", count: 1, preset: "desktop" });
  assert.deepEqual(normalizeMulti({ count: "4" }), DEFAULT_MULTI);
});
