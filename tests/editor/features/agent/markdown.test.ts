import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCritique, parseMarkdown } from "../../../../src/editor/features/agent/markdown.ts";

test("introducción + viñetas sin línea en blanco", () => {
  const b = parseMarkdown("Frames para revisión:\n- Landing completa (`id`)\n- Hero · Ideas en movimiento");
  assert.deepEqual(b, [
    { kind: "para", lines: ["Frames para revisión:"] },
    { kind: "list", ordered: false, start: 1, items: ["Landing completa (`id`)", "Hero · Ideas en movimiento"] },
  ]);
});

test("lista numerada que empieza en 3", () => {
  const b = parseMarkdown("Pasos:\n3. Uno\n4) Dos");
  assert.deepEqual(b[1], { kind: "list", ordered: true, start: 3, items: ["Uno", "Dos"] });
});

test("cambio de viñeta a número abre otra lista", () => {
  const b = parseMarkdown("- a\n- b\n1. c");
  assert.equal(b.length, 2);
  assert.deepEqual(b.map((x) => x.kind === "list" && x.ordered), [false, true]);
});

test("línea con sangría continúa el ítem; sublista se aplana", () => {
  const b = parseMarkdown("- Hero\n  y subtítulo\n  - sub\n• otro");
  assert.deepEqual(b, [{ kind: "list", ordered: false, start: 1, items: ["Hero y subtítulo", "sub", "otro"] }]);
});

test("encabezados # y ##", () => {
  const b = parseMarkdown("# Título\n## Sección\ntexto");
  assert.deepEqual(b, [
    { kind: "heading", text: "Título" },
    { kind: "heading", text: "Sección" },
    { kind: "para", lines: ["texto"] },
  ]);
});

test("bloque de código no se interpreta", () => {
  const b = parseMarkdown("Antes de todo.\n\n```\n- x\n# y\n```\n\nDespués de todo.");
  assert.deepEqual(b.map((x) => x.kind), ["para", "code", "para"]);
  assert.deepEqual(b[1], { kind: "code", text: "- x\n# y" });
});

test("párrafo que es solo un id", () => {
  assert.deepEqual(parseMarkdown("`abc123`"), [{ kind: "id", id: "abc123", raw: "`abc123`" }]);
});

test("párrafo normal conserva líneas", () => {
  assert.deepEqual(parseMarkdown("uno\ndos"), [{ kind: "para", lines: ["uno", "dos"] }]);
  assert.deepEqual(parseMarkdown("**negrita** al inicio"), [{ kind: "para", lines: ["**negrita** al inicio"] }]);
});

test("Crítico: hallazgo único con viñeta + texto posterior", () => {
  const r = parseCritique("- [alta] El CTA no llega a AA.\nEl resto funciona.\nVEREDICTO: CAMBIOS");
  assert.equal(r.verdict, "CAMBIOS");
  assert.equal(r.structured, true);
  assert.deepEqual(r.segments, [
    { kind: "findings", items: [{ severity: "alta", text: "El CTA no llega a AA." }] },
    { kind: "text", text: "El resto funciona." },
  ]);
});

test("Crítico: numerados con severidad y texto en medio", () => {
  const r = parseCritique("1) [media] Titular junto.\nRevisé también el pie.\n2) baja: icono pequeño.\nVEREDICTO: CAMBIOS");
  assert.deepEqual(r.segments, [
    { kind: "findings", items: [{ severity: "media", text: "Titular junto." }] },
    { kind: "text", text: "Revisé también el pie." },
    { kind: "findings", items: [{ severity: "baja", text: "icono pequeño." }] },
  ]);
});

test("Crítico: texto previo conserva su posición", () => {
  const r = parseCritique("Resumen.\n1. [alta] A\n2. [baja] B");
  assert.deepEqual(r.segments.map((s) => s.kind), ["text", "findings"]);
});

test("Crítico: viñetas sin severidad no son estructuradas", () => {
  const r = parseCritique("- uno\n- dos\nVEREDICTO: APROBADO");
  assert.equal(r.structured, false);
  assert.equal(r.verdict, "APROBADO");
  assert.deepEqual(r.segments, [{ kind: "text", text: "- uno\n- dos" }]);
});

test("Crítico: dos numerados sin severidad cuentan como estructura", () => {
  const r = parseCritique("1. a\n2. b");
  assert.equal(r.structured, true);
  assert.equal(r.verdict, null);
});

test("Crítico: sangría continúa el hallazgo", () => {
  const r = parseCritique("- [alta] Contraste bajo\n  en el CTA");
  assert.deepEqual(r.segments, [{ kind: "findings", items: [{ severity: "alta", text: "Contraste bajo en el CTA" }] }]);
});

test("Crítico: «- Media: 5 px» no es hallazgo", () => {
  const r = parseCritique("- Media: 5 px de diferencia\nTodo bien.");
  assert.equal(r.structured, false);
  assert.deepEqual(r.segments, [{ kind: "text", text: "- Media: 5 px de diferencia\nTodo bien." }]);
});

test("Markdown: encabezado ### es heading", () => {
  const b = parseMarkdown("### Resumen\ntexto");
  assert.equal(b[0]?.kind, "heading");
});

test("Crítico: numerada con continuación sangrada", () => {
  const r = parseCritique("1. alta: Contraste bajo\n   en el CTA\n2. media: Espaciado");
  assert.equal(r.structured, true);
  const f = r.segments.find((s) => s.kind === "findings");
  assert.ok(f && f.kind === "findings");
  assert.equal(f.items.length, 2);
  assert.equal(f.items[0]?.severity, "alta");
  assert.equal(f.items[0]?.text, "Contraste bajo en el CTA");
});

test("Markdown: fence sin cerrar (streaming) conserva el texto sin romper", () => {
  const b = parseMarkdown("Mira:\n```ts\nconst a = 1;");
  assert.ok(b.length >= 1);
  assert.match(JSON.stringify(b), /const a = 1;/);
});
