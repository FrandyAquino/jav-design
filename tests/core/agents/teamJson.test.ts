import assert from "node:assert/strict";
import { test } from "node:test";
import { extractTeamJson, balancedObjects } from "../../../src/core/agents/teamJson.ts";

test("JSON puro y cercado al inicio/fin", () => {
  assert.deepEqual(extractTeamJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractTeamJson('```json\n{"a":1}\n```'), { a: 1 });
  assert.deepEqual(extractTeamJson('```\n{"a":2}\n```'), { a: 2 });
});

test("prosa antes y después del JSON", () => {
  assert.deepEqual(extractTeamJson('Listo, aquí está:\n{"status":"result","n":[1,2]}\nGracias.'), { status: "result", n: [1, 2] });
});

test("varios bloques: gana el último json cercado válido", () => {
  const raw = 'Borrador:\n```json\n{"v":1}\n```\nFinal:\n```json\n{"v":2}\n```\n```text\nnota\n```';
  assert.deepEqual(extractTeamJson(raw), { v: 2 });
  assert.deepEqual(extractTeamJson('```json\n{"v":1}\n```\n```json\n{roto\n```'), { v: 1 });
});

test("varios objetos sueltos: gana el último", () => {
  assert.deepEqual(extractTeamJson('Leí {"x":1} y respondo {"x":2}'), { x: 2 });
});

test("llaves y comillas dentro de cadenas no rompen el equilibrio", () => {
  const value = { summary: 'Usa "{" y "}" y \\" escapado', ops: [{ op: "update", props: { name: "}{" } }] };
  assert.deepEqual(extractTeamJson("Resultado: " + JSON.stringify(value) + " fin"), value);
});

test("una llave suelta en la prosa no oculta el JSON posterior", () => {
  assert.deepEqual(extractTeamJson('Plan { sin cerrar. {"ok":true}'), { ok: true });
  assert.deepEqual(balancedObjects('a { b {"k":"v"}'), ['{"k":"v"}']);
});

test("sin JSON lanza un error accionable", () => {
  assert.throws(() => extractTeamJson("No pude hacerlo."), /JSON válido/);
  assert.throws(() => extractTeamJson(""), /JSON válido/);
});

test("borrador cercado y respuesta final sin cercar: gana la final", () => {
  const raw = 'Borrador:\n```json\n{"status":"draft","v":1}\n```\nCorrijo:\n{"status":"result","v":2}';
  assert.deepEqual(extractTeamJson(raw), { status: "result", v: 2 });
});

test("objeto en la prosa y bloque cercado final: gana el cercado", () => {
  const raw = 'Leí {"x":1} en el documento.\nRespuesta:\n```json\n{"x":2}\n```';
  assert.deepEqual(extractTeamJson(raw), { x: 2 });
});

test("con validador, se salta el último candidato que no valida", () => {
  const raw = '{"status":"result","v":1}\nEjemplo de otra cosa: {"foo":true}';
  const isResult = (v: unknown) => typeof v === "object" && v !== null && (v as { status?: unknown }).status === "result";
  assert.deepEqual(extractTeamJson(raw, isResult), { status: "result", v: 1 });
  assert.throws(() => extractTeamJson('{"foo":1}', isResult), /JSON válido/);
});

test("entrada hostil acotada y rápida", () => {
  assert.throws(() => extractTeamJson("{".repeat(200_001)), /demasiado grande/);
  const hostile = [
    "{".repeat(199_000),
    '{"a":"'.repeat(30_000),
    "```json\n".repeat(20_000),
    "```".repeat(66_000),
    "{}".repeat(99_000),
    '{"a":1}'.repeat(28_000),
  ];
  for (const raw of hostile) {
    const t0 = performance.now();
    try {
      extractTeamJson(raw, () => false);
    } catch {
      /* se espera el error accionable */
    }
    const ms = performance.now() - t0;
    assert.ok(ms < 200, `${ms.toFixed(1)} ms con ${raw.slice(0, 8)}…`);
  }
});
