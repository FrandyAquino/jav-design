import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import { parseLaunchSpec, type ThreadGroup } from "../../../../src/core/agents/group.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import { defaultStyles } from "../../../../src/core/agents/variants.ts";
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
  directionAriaLabel,
  directionPlaceholder,
  modeHelp,
  multiPillLabel,
  setAxis,
  setCount,
  setDirection,
  setJudge,
  setMode,
  setRowStyle,
  styleAriaLabel,
  taskPlaceholder,
  variantSource,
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
  assert.ok(d.rows.every((r) => key(r) === "claude:claude-opus-5-6" && r.part === ""));
  assert.deepEqual(multiPrefsOf(d), { mode: "split", count: 3, preset: "desktop", axis: "layout", judge: false, pickAction: "archive", sequential: null, team: false });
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
  assert.equal(keys[0], "claude:claude-opus-5-6");
  // El siguiente al de la última fila en el catálogo.
  assert.equal(keys[1], "claude:claude-sonnet-5-6");
  assert.equal(keys[2], "claude:claude-haiku-5-5");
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
  assert.deepEqual(setMode(custom, "compare", both).rows.map(key), ["claude:claude-opus-5-6", "codex:gpt-6-luna"]);
});

test("lanzador: setRowModel conserva el esfuerzo solo si el proveedor lo admite", () => {
  let d = setRowModel(draftOf("split", 1), 0, "claude", "claude-opus-5-6", "max");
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
  // Repartir ofrece primero «Un solo diseño» (un frame nuevo con una parte por agente) y después pantallas nuevas.
  assert.deepEqual(values([]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing"]), ["sections", "design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.equal(targetOptions(doc, ["landing"], "split")[0]!.label, "Secciones dentro de «Landing»");
  assert.deepEqual(targetOptions(doc, ["landing"], "split")[0]!.target, { kind: "sections", parentId: "landing" });
  assert.deepEqual(values(["hero"]), ["sections", "design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing"], "compare"), ["desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["landing", "hero"]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["row"]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["free"]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["r1"]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.deepEqual(values(["nope"]), ["design-desktop", "design-tablet", "design-mobile", "desktop", "tablet", "mobile"]);
  assert.equal(targetOptions(null, ["landing"], "split").length, 6);
  assert.equal(targetOptions(doc, [], "split")[0]!.label, "Un solo diseño · Escritorio 1440");
  assert.equal(targetOptions(doc, [], "split")[3]!.label, "Pantallas nuevas · Escritorio 1440");
});

test("destino: secciones por defecto mientras se ofrezcan; elegir una pantalla la recuerda", () => {
  const d = draftOf("split", 3);
  const withSections = targetOptions(doc, ["landing"], "split");
  const screens = targetOptions(doc, [], "split");
  assert.equal(selectedTarget(d, withSections).value, "sections");
  assert.equal(selectedTarget(d, screens).value, "design-desktop");
  const mobile = setTarget(d, "mobile");
  assert.equal(selectedTarget(mobile, withSections).value, "mobile");
  assert.equal(mobile.preset, "mobile");
  const sections = setTarget(mobile, "sections");
  assert.equal(selectedTarget(sections, withSections).value, "sections");
  // Si la selección cambia y ya no se ofrecen, vuelve a «Un solo diseño» con el tamaño recordado.
  assert.equal(selectedTarget(sections, screens).value, "design-mobile");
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
  // Spec 065: sin partes escritas reparte el orquestador; con alguna escrita hacen falta todas.
  assert.equal(launchBlocker(draftOf("split", 3), ctx()), null);
  assert.deepEqual(missingParts(draftOf("split", 3)), []);
  assert.equal(launchBlocker(setPart(draftOf("split", 3), 0, "Cabecera"), ctx()), "Escribe la parte de cada agente");
  assert.equal(launchBlocker(draftOf("split", 3), ctx({ task: "" })), "Escribe el encargo");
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
  assert.deepEqual(normalizeMulti({ mode: "compare", count: 9, preset: "mobile" }), { ...DEFAULT_MULTI, mode: "compare", count: 6, preset: "mobile" });
  assert.deepEqual(normalizeMulti({ mode: "x", count: 0, preset: "__proto__" }), { ...DEFAULT_MULTI, mode: "split", count: 1, preset: "desktop" });
  // Variantes (spec 019/065): 1…5, eje (con Creativo), juez y acción al elegir; lo inválido vuelve al valor por defecto.
  assert.deepEqual(normalizeMulti({ mode: "variants", count: 1, axis: "style", judge: false, pickAction: "delete" }), {
    ...DEFAULT_MULTI,
    mode: "variants",
    count: 1,
    axis: "style",
    judge: false,
    pickAction: "delete",
  });
  assert.deepEqual(normalizeMulti({ axis: "color", judge: "sí", pickAction: "rm", sequential: "sí" }), DEFAULT_MULTI);
  assert.equal(normalizeMulti({ axis: "creative" }).axis, "creative");
  assert.equal(normalizeMulti({ sequential: true }).sequential, true);
  assert.equal(normalizeMulti({ mode: "variants", count: 9 }).count, 6);
  assert.deepEqual(normalizeMulti({ count: "4" }), DEFAULT_MULTI);
});

// ── Variantes (spec 019) ─────────────────────────────────────────────

const big = (n: number): JavNode => ({ id: "big", type: "frame", name: "Grande", children: Array.from({ length: n - 1 }, (_, i) => ({ id: `b${i}`, type: "rect" })) });
const vdoc = docOf([
  { id: "hero", type: "frame", name: "Hero", width: "fill", height: 600, children: [{ id: "t1", type: "text", text: "Hola" }] },
  { id: "inst", type: "instance", ref: "card" },
  { id: "card", type: "frame", name: "Tarjeta", reusable: true },
  big(800),
]);
const variantsOf = (count = 3, axis: "layout" | "style" = "layout", applied: string | null = null) =>
  initialDraft({ mode: "variants", count, preset: "desktop", axis }, claudeBase, both, { appliedStyle: applied });

test("variantes: setMode conserva 1, setCount 1…6 y contador con sus motivos", () => {
  const one = draftOf("split", 1);
  const v = setMode(one, "variants", both);
  assert.equal(v.mode, "variants");
  assert.equal(v.rows.length, 1);
  assert.equal(setCount(v, 0, both).rows.length, 1);
  assert.equal(setCount(v, 9, both).rows.length, 6);
  assert.equal(key(setCount(v, 2, both).rows[1]!), key(v.rows[0]!));
  assert.equal(countDownBlocker(v), "Mínimo 1 variación");
  assert.equal(countDownBlocker(setCount(v, 3, both)), null);
  assert.equal(countUpBlocker(setCount(v, 6, both)), "Máximo 6 variaciones");
  assert.equal(countUpBlocker(draftOf("split", 6)), "Máximo 6 agentes");
  // Pasar de 6 agentes a variaciones las conserva.
  assert.equal(setMode(draftOf("split", 6), "variants", both).rows.length, 6);
  // Recordado en variantes con count 1: una sola variación.
  assert.equal(initialDraft({ mode: "variants", count: 1, preset: "desktop" }, claudeBase, both).rows.length, 1);
  // Volver a Repartir conserva las filas.
  assert.equal(setMode(setCount(v, 2, both), "split", both).rows.length, 2);
});

test("variantes: setAxis reparte defaultStyles sin el aplicado y fila nueva con estilo no usado", () => {
  const d = setAxis(variantsOf(3, "layout", "editorial"), "style");
  assert.deepEqual(d.rows.map((r) => r.style), defaultStyles(3, "editorial"));
  assert.ok(!d.rows.some((r) => r.style === "editorial"));
  const up = setCount(d, 4, both);
  assert.equal(up.rows[3]!.style, defaultStyles(4, "editorial")[3]);
  assert.equal(new Set(up.rows.map((r) => r.style)).size, 4);
  // Borrador inicial en Estilo: ya con estilos distintos.
  assert.deepEqual(variantsOf(3, "style").rows.map((r) => r.style), defaultStyles(3));
  // Elegir uno a mano (aunque se repita) y solo ids del catálogo.
  assert.equal(setRowStyle(d, 1, d.rows[0]!.style).rows[1]!.style, d.rows[0]!.style);
  assert.equal(setRowStyle(d, 1, "inventado"), d);
  // Volver a Layout conserva los estilos para cuando se vuelva.
  assert.deepEqual(setAxis(setAxis(d, "layout"), "style").rows.map((r) => r.style), d.rows.map((r) => r.style));
});

test("variantes: dirección recortada, juez y textos", () => {
  const d = setDirection(variantsOf(), 0, "x".repeat(200));
  assert.equal(d.rows[0]!.direction.length, 80);
  assert.equal(setJudge(d, false).judge, false);
  assert.equal(variantsOf().judge, false);
  assert.equal(directionPlaceholder(1), "Dos columnas");
  assert.equal(directionAriaLabel(0), "Dirección de la variante 1");
  assert.equal(styleAriaLabel(2), "Estilo de la variante 3");
  assert.equal(multiPillLabel(3, "variants"), "3 variantes");
  assert.equal(multiPillLabel(3, "split"), "3 agentes");
  assert.equal(launchLabel(3, "variants"), "Pedir 3 variantes");
  assert.match(taskPlaceholder("variants"), /^Qué buscas en las variantes \(opcional\)/);
  assert.equal(modeHelp("variants", { id: "hero", name: "Hero" }), "Cada agente parte de una copia de «Hero» y explora otra dirección.");
  assert.equal(modeHelp("variants", { problem: "Selecciona un frame para pedir variantes" }), "Selecciona un frame para pedir variantes");
  assert.equal(modeHelp("split"), "Un coordinador divide el encargo y cada agente diseña su parte del mismo diseño.");
});

test("variantSource: selección vacía o múltiple, texto, instancia, maestro, grande y válido", () => {
  const pick = "Selecciona un frame para pedir variantes";
  assert.deepEqual(variantSource(vdoc, [], 3), { problem: pick });
  assert.deepEqual(variantSource(vdoc, ["hero", "card"], 3), { problem: pick });
  assert.deepEqual(variantSource(null, ["hero"], 3), { problem: pick });
  assert.match((variantSource(vdoc, ["t1"], 3) as { problem: string }).problem, /^Las variantes salen de un frame/);
  assert.match((variantSource(vdoc, ["inst"], 3) as { problem: string }).problem, /^Las variantes salen de un frame/);
  assert.match((variantSource(vdoc, ["inst/x"], 3) as { problem: string }).problem, /^Las variantes salen de un frame/);
  assert.match((variantSource(vdoc, ["card"], 3) as { problem: string }).problem, /componente principal/);
  assert.equal(
    (variantSource(vdoc, ["big"], 3) as { problem: string }).problem,
    "«Grande» es demasiado grande para 3 variantes (máx. 2000 capas por paso): pide menos o elige un frame más pequeño",
  );
  assert.deepEqual(variantSource(vdoc, ["big"], 2), { id: "big", name: "Grande" });
  assert.deepEqual(variantSource(vdoc, ["hero"], 3), { id: "hero", name: "Hero" });
});

test("launchBlocker en variantes: orden de «Experiencia» 8 y encargo vacío permitido", () => {
  const d = setRowModel(variantsOf(3), 1, "codex", "gpt-6.1-sol");
  const source = variantSource(vdoc, ["hero"], 3);
  const steps: [Partial<LaunchContext>, string | null][] = [
    [{ connected: false, launching: true, uploading: true, source: null, permissions: { level: "read" }, available: { claude: false, codex: false }, runningGrouped: 4 }, "Sin conexión con el servidor"],
    [{ connected: true }, "Lanzando…"],
    [{ launching: false }, "Esperando a que suban las imágenes"],
    [{ uploading: false }, "Selecciona un frame para pedir variantes"],
    [{ source: variantSource(vdoc, ["inst"], 3) }, "Las variantes salen de un frame: selecciona uno (o envuelve la selección en un frame con ⌘⌥G)"],
    [{ source }, "Con Solo lectura los agentes no pueden diseñar; elige Editar"],
    [{ permissions: { level: "design" } }, "Codex no está instalado"],
    [{ available: { claude: false, codex: true } }, "Claude Code no está instalado"],
    [{ available: { claude: true, codex: true } }, "Ya hay 4 agentes trabajando en paralelo; puedes lanzar 2 más"],
    [{ runningGrouped: 3 }, null],
  ];
  let acc: Partial<LaunchContext> = { task: "" };
  for (const [fix, msg] of steps) {
    acc = { ...acc, ...fix };
    assert.equal(launchBlocker(d, ctx(acc)), msg);
  }
  // Sin `source` en el contexto: lo mismo que sin selección.
  assert.equal(launchBlocker(variantsOf(2), ctx({ task: "" })), "Selecciona un frame para pedir variantes");
});

test("toLaunchSpec en variantes: variant con sourceSize, direcciones limpias, sin destino y aceptado por el servidor", () => {
  let d = variantsOf(3);
  d = setDirection(d, 0, "  Dos columnas\n");
  d = setDirection(d, 1, "🎉");
  d = setJudge(d, false);
  const spec = toLaunchSpec(d, { ...specInput(d), task: "   ", source: { id: "hero" }, sourceSize: { width: 1439.6, height: 600.2 } });
  assert.equal(spec.mode, "variants");
  assert.equal(spec.task, "");
  assert.equal("target" in spec, false);
  // Con una dirección escrita a mano el orquestador no escribe las direcciones (sin `auto`).
  assert.deepEqual(spec.variant, { sourceId: "hero", axis: "layout", judge: false, sourceSize: { width: 1440, height: 600 } });
  assert.equal(spec.agents[0]!.direction, "Dos columnas");
  assert.equal("direction" in spec.agents[1]!, false);
  assert.ok(spec.agents.every((a) => a.style === undefined && a.part === undefined));
  const parsed = parseLaunchSpec(JSON.parse(JSON.stringify(spec)));
  assert.equal(parsed.agents.length, 3);
  assert.equal(parsed.variant!.judge, false);
  // Medida fuera de rango: no se envía.
  assert.equal(toLaunchSpec(d, { ...specInput(d), source: { id: "hero" }, sourceSize: { width: 0, height: 20_000 } }).variant!.sourceSize, undefined);
  // Estilo con direcciones automáticas: el orquestador las escribe y los estilos fijos no viajan.
  const s = setAxis(variantsOf(2), "style");
  const auto = toLaunchSpec(s, { ...specInput(s), source: { id: "hero" } });
  assert.equal(auto.variant!.auto, true);
  assert.ok(auto.agents.every((a) => a.style === undefined && a.direction === undefined));
  // Estilo con una dirección escrita: un estilo por agente (comportamiento de antes).
  const manual = setDirection(s, 0, "Más cálida");
  const styled = toLaunchSpec(manual, { ...specInput(s), source: { id: "hero" } });
  assert.deepEqual(styled.agents.map((a) => a.style), defaultStyles(2));
  assert.deepEqual(parseLaunchSpec(JSON.parse(JSON.stringify(styled))).agents.map((a) => a.style), defaultStyles(2));
  // En Layout los estilos guardados no viajan.
  const back = toLaunchSpec(setAxis(manual, "layout"), { ...specInput(s), source: { id: "hero" } });
  assert.ok(back.agents.every((a) => a.style === undefined));
  assert.equal(multiPrefsOf(s, { pickAction: "delete" }).pickAction, "delete");
  assert.deepEqual(multiPrefsOf(s), { mode: "variants", count: 2, preset: "desktop", axis: "style", judge: false, pickAction: "archive", sequential: null, team: false });
});
