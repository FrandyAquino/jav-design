import assert from "node:assert/strict";
import { test } from "node:test";
import { parseLaunchSpec } from "../../../src/core/agents/group.ts";
import { STYLE_IDS } from "../../../src/core/library/styles/index.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { planVariantLaunch, reserveCopies, runState, variantBriefOf, variantGroupFields } from "../../../src/server/agents/variantsFlow.ts";

const doc = () =>
  applyOps(blankDocument("Prueba"), [
    {
      op: "insert",
      parent: null,
      node: { type: "frame", id: "h1", name: "Hero\nprincipal", x: 0, y: 40, width: 800, height: 400, children: [{ type: "text", id: "h1-t", text: "Hola" }] },
    },
  ]).doc;

const spec = (agents: Record<string, unknown>[], axis = "layout", task = "") =>
  parseLaunchSpec({ mode: "variants", task, agents: agents.map((a) => ({ provider: "claude", ...a })), variant: { sourceId: "h1", axis, judge: true } });

test("planVariantLaunch layout: direcciones por defecto, encargo por defecto, intent y un duplicate por agente", () => {
  const plan = planVariantLaunch(spec([{}, { direction: "Más aire" }]), doc(), ["Nova", "Lía"]);
  assert.deepEqual(plan.labels, ["Columna centrada", "Más aire"]);
  assert.deepEqual(plan.styles, [undefined, undefined]);
  assert.equal(plan.info.sourceName, "Hero principal");
  assert.equal(plan.task, "Propón una variante de «Hero principal» siguiendo tu dirección.");
  assert.equal(plan.intent, "Preparar 2 variantes de «Hero principal»");
  assert.deepEqual(plan.ops.map((o) => o.op), ["duplicate", "duplicate"]);
  assert.deepEqual(plan.aliases, ["v1", "v2"]);
  assert.equal(planVariantLaunch(spec([{}, {}], "layout", "Más clara"), doc(), ["Nova", "Lía"]).task, "Más clara");
  assert.deepEqual(variantGroupFields(plan, 1), { direction: "Más aire", variant: plan.info });
});

test("planVariantLaunch estilo: los que no traen estilo ni dirección toman estilos libres sin repetir", () => {
  const plan = planVariantLaunch(spec([{}, { style: STYLE_IDS[0] }, { direction: "Cálida" }, {}], "style"), doc(), ["A", "B", "C", "D"]);
  assert.equal(plan.styles[1], STYLE_IDS[0]);
  assert.equal(plan.styles[2], undefined);
  assert.ok(plan.styles[0] && plan.styles[3] && plan.styles[0] !== plan.styles[3]);
  assert.ok(!plan.styles.slice(0, 1).concat(plan.styles.slice(3)).includes(STYLE_IDS[0]));
  assert.equal(plan.labels[2], "Cálida");
  const brief = variantBriefOf(plan, 1);
  assert.equal(brief.style?.id, STYLE_IDS[0]);
  assert.equal(brief.direction, plan.labels[1]);
  assert.equal(variantBriefOf(plan, 2).style, undefined);
});

test("planVariantLaunch: origen que no sirve → error de variantSourceProblem", () => {
  assert.throws(() => planVariantLaunch(spec([{}, {}]), blankDocument("x"), ["A", "B"]), /La selección ya no existe/);
});

test("reserveCopies: ids de bindings; sin ellos, error", async () => {
  const plan = planVariantLaunch(spec([{}, {}]), doc(), ["A", "B"]);
  assert.deepEqual(await reserveCopies(plan, async () => ({ bindings: { v1: "c1", v2: "c2" } })), ["c1", "c2"]);
  await assert.rejects(reserveCopies(plan, async () => ({ bindings: { v1: "c1" } })), /no devolvió sus ids/);
});

test("runState: trabajando, error, detenido y terminado", () => {
  const base = { id: "t1", provider: "claude", model: "m", title: "", status: "idle", items: [], sessions: {}, createdAt: "", updatedAt: "" } as never;
  assert.equal(runState({ ...(base as object), status: "running" } as never), "running");
  assert.equal(runState({ ...(base as object), status: "error" } as never), "error");
  assert.equal(runState({ ...(base as object), items: [{ id: 1, kind: "status", text: "Detenido", at: "" }] } as never), "stopped");
  assert.equal(runState(base), "done");
});
