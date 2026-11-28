import assert from "node:assert/strict";
import { test } from "node:test";
import { KIT_IDS, kitDocument } from "../../../src/core/library/kits.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import { installNodeHeadCompiler, nodeHeadSchemas, validateDocument } from "../../../src/core/model/schema.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { ensureCompiledNodeSchema } from "../../../src/server/storage/compiledSchemas.ts";

// Fase 5 · el esquema de nodo compilado (`z.compile`) da exactamente los mismos resultados y errores que el de siempre.

ensureCompiledNodeSchema();
const { runtime, active } = nodeHeadSchemas();

const docs = (): JavDocument[] => [starterDocument(), ...KIT_IDS.map((id) => kitDocument(id, `Kit ${id}`))];

/** Lo que `parseNode` pasa al esquema por cada nodo guardado: sus props sin `children`. */
function nodeInputs(): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const doc of docs()) {
    for (const page of doc.pages) walk(page.children, (n) => {
      const { children: _children, ...rest } = n as unknown as Record<string, unknown>;
      out.push(n.children ? { ...rest, children: [] } : rest);
    });
  }
  return out;
}

const issues = (r: { success: boolean; error?: { issues: unknown[] } }) => (r.success ? null : JSON.parse(JSON.stringify(r.error!.issues)));

test("el esquema activo en el servidor es el compilado", () => {
  assert.notEqual(active, runtime);
});

test("nodos válidos de todos los kits: misma salida", () => {
  const inputs = nodeInputs();
  assert.ok(inputs.length > 500, `hay ${inputs.length} nodos de prueba`);
  for (const input of inputs) {
    const a = runtime.safeParse(structuredClone(input));
    const b = active.safeParse(structuredClone(input));
    assert.equal(b.success, a.success, JSON.stringify(input).slice(0, 200));
    assert.deepStrictEqual(b.success ? b.data : issues(b), a.success ? a.data : issues(a));
  }
});

test("nodos inválidos: mismos errores, mensajes y rutas", () => {
  const breakers: ((n: Record<string, unknown>) => Record<string, unknown>)[] = [
    (n) => ({ ...n, fill: 42 }),
    (n) => ({ ...n, width: "enorme" }),
    (n) => ({ ...n, x: Number.NaN }),
    (n) => ({ ...n, desconocida: true }),
    (n) => ({ ...n, type: "nope" }),
    (n) => ({ ...n, id: "con espacio" }),
    (n) => ({ ...n, rotation: "x" }),
    (n) => ({ ...n, stroke: [] }),
    (n) => ({ ...n, fontFamily: "<script>" }),
    (n) => ({ ...n, overrides: { "a/b": { fill: 3 } } }),
    (n) => ({ ...n, overrides: { a: { children: [] } } }),
    (n) => ({ ...n, shadow: [{ x: 0, y: 0, blur: -1, color: "url(x)" }] }),
    (n) => ({ ...n, motion: { duration: -1 } }),
    (n) => ({ ...n, children: "no" }),
    (n) => ({ ...n, fill: { type: "linear", stops: [{ color: "rojo", at: 2 }] } }),
    // Entradas hostiles (revisión de seguridad de la fase 5): el compilado debe rechazarlas igual que el original.
    (n) => ({ ...n, src: "javascript:alert(1)" }),
    (n) => ({ ...n, src: "data:text/html,<script>alert(1)</script>" }),
    (n) => ({ ...n, src: "//host.example/x.png" }),
    (n) => ({ ...n, fill: "url(https://host.example/x)" }),
    (n) => ({ ...n, fontFamily: "Inter;}body{display:none" }),
    (n) => ({ ...n, overrides: JSON.parse('{"__proto__": {"fill": "#fff"}}') }),
    (n) => ({ ...n, overrides: { constructor: { fill: "#fff" } } }),
    (n) => ({ ...n, propValues: JSON.parse('{"__proto__": true}') }),
  ];
  const inputs = nodeInputs().filter((_, i) => i % 7 === 0);
  let invalid = 0;
  for (const input of inputs) {
    for (const breaker of breakers) {
      const broken = breaker(structuredClone(input));
      const a = runtime.safeParse(structuredClone(broken));
      const b = active.safeParse(structuredClone(broken));
      assert.equal(b.success, a.success);
      if (!a.success) invalid++;
      assert.deepStrictEqual(b.success ? b.data : issues(b), a.success ? a.data : issues(a));
    }
  }
  assert.ok(invalid > inputs.length * 10, `${invalid} entradas inválidas comparadas`);
});

test("validateDocument da el mismo documento y el mismo error con y sin compilar", () => {
  const cases: unknown[] = docs();
  const bad = structuredClone(docs()[1]!);
  (bad.pages[0]!.children[0] as unknown as Record<string, unknown>).fill = 7;
  cases.push(bad);
  const run = (doc: unknown) => {
    try {
      return { ok: validateDocument(structuredClone(doc)) };
    } catch (err) {
      return { error: (err as Error).message };
    }
  };
  try {
    for (const doc of cases) {
      installNodeHeadCompiler((s) => s);
      const a = run(doc);
      ensureCompiledNodeSchemaAgain();
      const b = run(doc);
      assert.deepStrictEqual(b, a);
    }
  } finally {
    ensureCompiledNodeSchemaAgain();
  }
  assert.ok("error" in run(bad));
});

/** `ensureCompiledNodeSchema` es idempotente; para volver a instalar el compilado tras la prueba se usa el mismo. */
function ensureCompiledNodeSchemaAgain() {
  installNodeHeadCompiler(() => active);
}
