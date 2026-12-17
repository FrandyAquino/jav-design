import assert from "node:assert/strict";
import { test } from "node:test";
import { CODE_BUDGET, planCode, type Tok } from "../../../../src/editor/features/code/codeHighlight.ts";

const text = (line: Tok[]) => line.map((t) => t.v).join("");
const highlightLines = (code: string) => planCode(code).rows;
const spans = (rows: Tok[][]) => rows.reduce((n, r) => n + r.filter((t) => t.k).length, 0);
const kinds = (line: Tok[]) => line.filter((t) => t.k).map((t) => `${t.k}:${t.v}`);

test("highlightLines no altera el texto: cada línea es la unión de sus tokens", () => {
  const code = 'export function Div() {\n  return (\n    <div className="flex gap-2.5">\n      <p>Don\'t / stop</p>\n    </div>\n  );\n}\n';
  const lines = highlightLines(code);
  assert.deepEqual(lines.map(text), code.slice(0, -1).split("\n"));
});

test("highlightLines colorea etiquetas, atributos, cadenas y puntuación de JSX", () => {
  const [line] = highlightLines('<div className="flex" zoom={1} />');
  assert.deepEqual(kinds(line!), ["p:<", "t:div", "a:className", "p:=", 's:"flex"', "a:zoom", "p:={", "s:1", "p:}", "p:/>"]);
});

test("highlightLines marca palabras clave y comentarios, pero no `return` ni apóstrofos del texto", () => {
  const lines = highlightLines("// Div.tsx · Jav Design\nexport function Div() {\n  return (\n<p>Don't</p>");
  assert.deepEqual(kinds(lines[0]!), ["c:// Div.tsx · Jav Design"]);
  assert.deepEqual(kinds(lines[1]!), ["t:export", "t:function"]);
  assert.deepEqual(kinds(lines[2]!), []);
  assert.ok(!lines[3]!.some((t) => t.k === "s"), "el apóstrofo de «Don't» no abre una cadena");
});

test("highlightLines sigue una cadena de atributo en varias líneas (HTML + CSS)", () => {
  const lines = highlightLines('<div style="display:flex;\n  gap:10px">\n</div>');
  assert.deepEqual(kinds(lines[1]!), ['s:  gap:10px"', "p:>"]);
  assert.deepEqual(kinds(lines[2]!), ["p:</", "t:div", "p:>"]);
});

test("planCode pasa a `rest` lo que excede el tope de filas, sin perder texto", () => {
  const plan = planCode("<a>\n<b>\n<c>\n<d>", { ...CODE_BUDGET, rows: 2 });
  assert.equal(plan.rows.length, 2);
  assert.equal(plan.rest, "<c>\n<d>");
});

test("planCode: una línea enorme va en texto plano (un token, sin <span>)", () => {
  const line = '<i a="b" />'.repeat(35_000);
  const plan = planCode(line);
  assert.equal(plan.rows.length, 1);
  assert.deepEqual(plan.rows[0], [{ k: "", v: line }]);
  assert.equal(plan.rest, "");
});

test("planCode: muchas líneas cortas respetan filas y <span> del presupuesto", () => {
  const lines = Array.from({ length: 60_000 }, () => "<a>");
  const code = lines.join("\n");
  const plan = planCode(code);
  assert.equal(plan.rows.length, CODE_BUDGET.rows);
  assert.ok(spans(plan.rows) <= CODE_BUDGET.tokens, `${spans(plan.rows)} <span>`);
  // Texto íntegro: filas + resto reconstruyen el código.
  assert.equal([...plan.rows.map(text), plan.rest].join("\n"), code);
});

test("planCode deja de colorear al agotar los <span> y sigue en texto plano", () => {
  const plan = planCode("<a b>\n<a b>\n<a b>", { rows: 10, tokens: 7, lineChars: 100 });
  assert.equal(plan.rows[0]!.filter((t) => t.k).length, 4);
  assert.deepEqual(plan.rows[2], [{ k: "", v: "<a b>" }]);
});
