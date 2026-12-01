import assert from "node:assert/strict";
import { test } from "node:test";
import { AXIS_RULES, BRIEF_MAX, extractJson, parseDirections, parsePlan, parseReview } from "../../../src/core/agents/orchestra.ts";
import { parseJudgeLink, parseLaunchSpec } from "../../../src/core/agents/group.ts";
import { isVariantAxis, variantLabel } from "../../../src/core/agents/variants.ts";

const fence = (v: unknown) => `Aquí va el plan.\n\`\`\`json\n${JSON.stringify(v)}\n\`\`\`\n`;

test("extractJson: último bloque legible, o el objeto suelto; nada si no hay objeto", () => {
  assert.deepEqual(extractJson(`${fence({ a: 1 })}${fence({ b: 2 })}`), { b: 2 });
  assert.deepEqual(extractJson('texto {"parts": []} más'), { parts: [] });
  assert.equal(extractJson("```json\n[1,2]\n```"), null);
  assert.equal(extractJson("sin json"), null);
  assert.equal(extractJson(42), null);
});

test("parsePlan: partes limpias, recortadas al número de agentes; errores legibles", () => {
  const plan = parsePlan(
    fence({
      decisions: ["Paleta: usar $brand", 7, "x".repeat(400)],
      parts: [
        { name: "Cabecera «hero»\n", brief: "Haz la cabecera\ncon CTA", criteria: ["CTA visible", ""] },
        { name: "Precios", brief: "Tres planes" },
        { name: "Sobra", brief: "no cabe" },
      ],
    }),
    2,
  );
  assert.ok(plan.ok);
  assert.deepEqual(plan.value.parts.map((p) => p.name), ["Cabecera hero", "Precios"]);
  assert.equal(plan.value.parts[0]!.brief, "Haz la cabecera con CTA");
  assert.deepEqual(plan.value.parts[0]!.criteria, ["CTA visible"]);
  assert.equal(plan.value.decisions.length, 2);
  assert.ok(plan.value.decisions[1]!.length <= 300);

  assert.equal(parsePlan("nada", 3).ok, false);
  assert.match((parsePlan(fence({ parts: [] }), 3) as { error: string }).error, /parts/);
  assert.match((parsePlan(fence({ parts: [{ name: "A", brief: "" }] }), 3) as { error: string }).error, /no tiene encargo/);
  assert.match((parsePlan(fence({ parts: [{ name: "A", brief: "x" }, { name: "a", brief: "y" }] }), 3) as { error: string }).error, /dos partes/);
  assert.match((parsePlan(fence({ parts: [{ name: "!!", brief: "x" }] }), 3) as { error: string }).error, /sin nombre|no tiene nombre/);
  const long = parsePlan(fence({ parts: [{ name: "A", brief: "b".repeat(BRIEF_MAX + 50) }] }), 1);
  assert.ok(long.ok && long.value.parts[0]!.brief.length <= BRIEF_MAX);
});

test("parseDirections: exactamente n, etiquetas distintas", () => {
  const ok = parseDirections(fence({ directions: [{ label: "Rejilla", brief: "a", dims: ["arquetipo: rejilla"] }, { label: "Editorial", brief: "b" }, { label: "Extra", brief: "c" }] }), 2);
  assert.ok(ok.ok);
  assert.deepEqual(ok.value.map((d) => d.label), ["Rejilla", "Editorial"]);
  assert.deepEqual(ok.value[1]!.dims, []);
  assert.match((parseDirections(fence({ directions: [{ label: "A", brief: "a" }] }), 2) as { error: string }).error, /hacen falta 2/);
  assert.match((parseDirections(fence({ directions: [{ label: "A", brief: "a" }, { label: "a", brief: "b" }] }), 2) as { error: string }).error, /dos direcciones/);
});

test("parseReview: solo agentes del grupo, una corrección por agente; sin JSON = nada", () => {
  const fixes = parseReview(fence({ fixes: [{ name: "nova", message: "Alinea el título" }, { name: "Intruso", message: "x" }, { name: "Nova", message: "Usa 24 px" }, { name: "Lía", message: "" }] }), ["Nova", "Lía"]);
  assert.deepEqual(fixes, [{ name: "Nova", message: "Usa 24 px" }]);
  assert.deepEqual(parseReview("todo bien", ["Nova"]), []);
});

test("contrato 065: orchestrate, auto, sequential, eje creativo y enlace del orquestador", () => {
  const split = parseLaunchSpec({ mode: "split", task: "Landing", orchestrate: true, agents: [{ provider: "claude" }, { provider: "claude" }] });
  assert.equal(split.orchestrate, true);
  assert.equal(split.agents[0]!.part, undefined);
  assert.throws(() => parseLaunchSpec({ mode: "split", task: "Landing", agents: [{ provider: "claude" }] }), /parte/);
  // orchestrate fuera de Repartir se ignora.
  assert.equal(parseLaunchSpec({ mode: "compare", task: "x", orchestrate: true, agents: [{ provider: "claude" }] }).orchestrate, undefined);

  const v = parseLaunchSpec({ mode: "variants", agents: [{ provider: "claude", direction: "Mía" }], variant: { sourceId: "h1", axis: "creative", judge: false, auto: true, sequential: true } });
  assert.deepEqual(v.variant, { sourceId: "h1", axis: "creative", judge: false, auto: true, sequential: true });
  assert.equal(v.agents[0]!.direction, undefined);
  assert.ok(isVariantAxis("creative"));
  assert.equal(variantLabel("creative", 1), "Creativa 2");
  assert.ok(AXIS_RULES.creative.change.length > 0);

  assert.deepEqual(parseJudgeLink({ groupId: "gabc", origin: "editor", lead: true }), { groupId: "gabc", origin: "editor", lead: true });
  assert.deepEqual(parseJudgeLink({ groupId: "gabc", origin: "editor", lead: "sí" }), { groupId: "gabc", origin: "editor" });
});
