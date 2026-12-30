import assert from "node:assert/strict";
import { test } from "node:test";
import { leadView, proseOf } from "../../../../src/editor/features/agent/leadPlan.ts";

const fenced = (json: unknown, before = "Este es el plan:") => `${before}\n\n\`\`\`json\n${JSON.stringify(json)}\n\`\`\``;

test("leadView: plan de partes con decisiones y criterios", () => {
  const v = leadView(fenced({ decisions: ["Tono cálido"], parts: [{ name: "Cabecera", brief: "Logo y menú", criteria: ["Contraste AA"] }, { name: "", brief: "" }] }));
  assert.deepEqual(v, { kind: "plan", decisions: ["Tono cálido"], parts: [{ name: "Cabecera", brief: "Logo y menú", criteria: ["Contraste AA"] }] });
});

test("leadView: direcciones de variaciones y revisión con o sin correcciones", () => {
  assert.deepEqual(leadView(fenced({ directions: [{ label: "Editorial", brief: "Tipografía grande", dims: ["layout"] }] })), {
    kind: "directions",
    items: [{ label: "Editorial", brief: "Tipografía grande", dims: ["layout"] }],
  });
  assert.deepEqual(leadView(fenced({ fixes: [] })), { kind: "review", fixes: [] });
  assert.deepEqual(leadView(fenced({ fixes: [{ name: "Nova", message: "Alinea el botón" }, { name: "x" }] })), { kind: "review", fixes: [{ name: "Nova", message: "Alinea el botón" }] });
});

test("leadView: JSON a medias es «pending»; sin bloque, null; textos largos se recortan a una línea", () => {
  assert.deepEqual(leadView('Plan:\n```json\n{"parts": [{"name": "Cab'), { kind: "pending" });
  assert.equal(leadView("Solo texto, sin plan."), null);
  const v = leadView(fenced({ parts: [{ name: "A\nB", brief: "x".repeat(900) }] }));
  assert.ok(v && v.kind === "plan" && !v.parts[0]!.name.includes("\n") && v.parts[0]!.brief.length <= 400);
});

test("proseOf: quita los bloques de código, también uno sin cerrar", () => {
  assert.equal(proseOf(fenced({ parts: [] }, "Antes")), "Antes");
  assert.equal(proseOf("Hola\n```json\n{\"a\""), "Hola");
});
