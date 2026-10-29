import assert from "node:assert/strict";
import { test } from "node:test";
import { parseNodeInput, parseUpdateProps, parseVariable, repairDocument, ThemeAxisInputSchema, validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../../../src/core/model/types.ts";

const MODO: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };

function doc(children: JavNode[], variables: Record<string, Variable> = {}, themes?: ThemeAxis[]): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables,
    ...(themes ? { themes } : {}),
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}

test("un documento antiguo sin temas valida y repairDocument no lo cambia", () => {
  const old = doc(
    [{ id: "f", type: "frame", fill: "$bg", children: [{ id: "t", type: "text", text: "Hola", color: "$ink", fontSize: "$size" }] }],
    { bg: { type: "color", value: "#FFFFFF" }, ink: { type: "color", value: "#111111", description: "Texto" }, size: { type: "number", value: 14 }, font: { type: "string", value: "Inter" } },
  );
  const before = structuredClone(old);
  validateDocument(old);
  assert.deepEqual(repairDocument(old), []);
  assert.deepEqual(old, before);
  assert.ok(!("themes" in old));
});

test("parseVariable no añade claves a una variable antigua", () => {
  assert.deepEqual(parseVariable({ type: "color", value: "#fff" }, "a"), { type: "color", value: "#fff" });
});

test("alias en los tres tipos y rechazo de values sin axis", () => {
  assert.equal(parseVariable({ type: "number", value: "$space.md" }, "gap").value, "$space.md");
  assert.equal(parseVariable({ type: "string", value: "$font.body" }, "font").value, "$font.body");
  assert.equal(parseVariable({ type: "color", value: "$blue.600" }, "primary").value, "$blue.600");
  assert.throws(() => parseVariable({ type: "number", value: "16px" }, "gap"), /\$gap/);
  assert.throws(() => parseVariable({ type: "number", value: "$__proto__" }, "gap"), /reservado/);
  assert.throws(() => parseVariable({ type: "color", value: "#fff", values: { oscuro: "#000" } }, "bg"), /values exige axis/);
  const themed = parseVariable({ type: "color", value: "#fff", axis: "modo", values: { oscuro: "$gray.900" } }, "bg");
  assert.deepEqual(themed, { type: "color", value: "#fff", axis: "modo", values: { oscuro: "$gray.900" } });
  assert.throws(() => parseVariable({ type: "number", value: 1, axis: "modo", values: { oscuro: "x" } }, "n"));
  assert.throws(() => parseVariable({ type: "color", value: "#fff", axis: "Modo" }, "bg"), /id inválido/);
  assert.throws(() => parseVariable(JSON.parse('{"type":"color","value":"#fff","axis":"modo","values":{"__proto__":"#000"}}'), "bg"), /reservada/);
  const many = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`m${i}`, "#000"]));
  assert.throws(() => parseVariable({ type: "color", value: "#fff", axis: "modo", values: many }, "bg"), /máximo 7/);
});

test("ejes: ids, nombres y límites", () => {
  const mode = (i: number) => ({ id: `m${i}`, name: `Modo ${i}` });
  assert.throws(() => validateDocument(doc([], {}, [{ ...MODO, id: "Modo" }])), /themes\.0\.id: id de eje inválido/);
  assert.throws(() => validateDocument(doc([], {}, [{ ...MODO, id: "constructor" }])), /id de eje inválido/);
  assert.throws(() => validateDocument(doc([], {}, [{ ...MODO, modes: [] }])), /entre 1 y 8 modos/);
  assert.throws(() => validateDocument(doc([], {}, [{ ...MODO, modes: Array.from({ length: 9 }, (_, i) => mode(i)) }])), /entre 1 y 8 modos/);
  const axes = Array.from({ length: 5 }, (_, i) => ({ id: `e${i}`, name: `Eje ${i}`, modes: [mode(0)] }));
  assert.throws(() => validateDocument(doc([], {}, axes)), /máximo 4 ejes/);
  assert.throws(() => validateDocument(doc([], {}, [MODO, { ...MODO, id: "otro", name: "modo" }])), /ya existe un eje «modo»/);
  assert.throws(() => validateDocument(doc([], {}, [{ ...MODO, modes: [mode(1), { id: "m2", name: "MODO 1" }] }])), /ya existe un modo/);
  validateDocument(doc([], {}, [MODO]));
  validateDocument(doc([], {}, []));
});

test("ThemeAxisInputSchema recorta nombres y rechaza claves extra", () => {
  const parsed = ThemeAxisInputSchema.parse({ name: " Modo ", modes: [{ id: "claro", name: " Claro " }] });
  assert.deepEqual(parsed, { name: "Modo", modes: [{ id: "claro", name: "Claro" }] });
  assert.ok(!ThemeAxisInputSchema.safeParse({ name: "Modo", modes: [{ id: "claro", name: "Claro" }], x: 1 }).success);
});

test("variables con eje: eje existente y values solo de modos que no son el primero", () => {
  validateDocument(doc([], { bg: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000" } } }, [MODO]));
  assert.throws(() => validateDocument(doc([], { bg: { type: "color", value: "#fff", axis: "dispositivo" } }, [MODO])), /\$bg\.axis: el eje "dispositivo" no existe; ejes: modo/);
  assert.throws(() => validateDocument(doc([], { bg: { type: "color", value: "#fff", axis: "modo", values: { claro: "#000" } } }, [MODO])), /"claro" es el primer modo de «Modo»: su valor va en value/);
  assert.throws(() => validateDocument(doc([], { bg: { type: "color", value: "#fff", axis: "modo", values: { sepia: "#000" } } }, [MODO])), /el modo "sepia" no existe en «Modo»/);
  // Alias rotos o ciclos no impiden abrir.
  validateDocument(doc([], { a: { type: "color", value: "$b" }, b: { type: "color", value: "$a" }, c: { type: "color", value: "$nada" } }));
});

test("theme de nodos: prop validada y contra los ejes del documento", () => {
  assert.deepEqual(parseUpdateProps({ theme: { modo: "oscuro" } }), { theme: { modo: "oscuro" } });
  assert.deepEqual(parseUpdateProps({ theme: null }), { theme: null });
  assert.throws(() => parseUpdateProps({ theme: { Modo: "oscuro" } }), /theme/);
  assert.throws(() => parseUpdateProps(JSON.parse('{"theme":{"__proto__":"x"}}')), /reservada/);
  assert.throws(() => parseNodeInput({ type: "frame", theme: { a: "x", b: "x", c: "x", d: "x", e: "x" } }), /máximo 4 ejes/);
  parseNodeInput({ type: "instance", ref: "c", overrides: { hijo: { theme: { modo: "oscuro" } } } });

  validateDocument(doc([{ id: "f", type: "frame", theme: { modo: "oscuro" }, children: [] }], {}, [MODO]));
  assert.throws(() => validateDocument(doc([{ id: "f", type: "frame", theme: { modo: "oscuro" }, children: [] }])), /children\[0\]\.theme: el documento no tiene temas/);
  assert.throws(() => validateDocument(doc([{ id: "f", type: "frame", theme: { tam: "x" }, children: [] }], {}, [MODO])), /theme: el eje "tam" no existe/);
  assert.throws(() => validateDocument(doc([{ id: "f", type: "frame", theme: { modo: "sepia" }, children: [] }], {}, [MODO])), /theme\.modo: el modo "sepia" no existe en «Modo» \(modos: claro, oscuro\)/);
  assert.throws(
    () => validateDocument(doc([{ id: "i", type: "instance", ref: "c", overrides: { h: { theme: { modo: "sepia" } } } }], {}, [MODO])),
    /overrides\.h\.theme\.modo/,
  );
});

test("repairDocument quita ejes, modos y theme inválidos sin borrar variables", () => {
  const d = doc(
    [
      { id: "f", type: "frame", theme: { modo: "sepia", tam: "x" }, children: [] },
      { id: "g", type: "frame", theme: { modo: "oscuro" }, children: [] },
      { id: "i", type: "instance", ref: "g", overrides: { h: { theme: { modo: "sepia" }, fill: "#fff" } } },
    ],
    {
      bg: { type: "color", value: "#fff", axis: "modo", values: { oscuro: "#000" } },
      raro: { type: "color", value: "#eee", axis: "tam", values: { x: "#000" } },
      mal: { type: "color", value: "#ddd", axis: "modo", values: { claro: "#000" } },
    },
    [MODO, { id: "Malo", name: "Malo", modes: [{ id: "a", name: "A" }] }, { id: "dup", name: "Dup", modes: [{ id: "a", name: "A" }, { id: "a", name: "B" }] }],
  );
  const dropped = repairDocument(d);
  assert.deepEqual(d.themes?.map((a) => a.id), ["modo", "dup"]);
  assert.deepEqual(d.themes?.[1].modes.map((m) => m.id), ["a"]);
  assert.deepEqual(d.variables.raro, { type: "color", value: "#eee" });
  assert.deepEqual(d.variables.mal, { type: "color", value: "#ddd", axis: "modo" });
  assert.deepEqual(d.variables.bg.values, { oscuro: "#000" });
  const [f, g, i] = d.pages[0].children;
  assert.equal(f.theme, undefined);
  assert.deepEqual(g.theme, { modo: "oscuro" });
  assert.deepEqual(i.overrides, { h: { fill: "#fff" } });
  for (const key of ["themes.Malo", "themes.dup.a", "$raro.axis", "$raro.values", "$mal.values", "f.theme.modo", "f.theme.tam", "i/h.theme.modo"]) {
    assert.ok(dropped.includes(key), `${key} en ${dropped.join(", ")}`);
  }
  validateDocument(d);
});

test("repairDocument descarta themes que no es una lista", () => {
  const d = doc([{ id: "f", type: "frame", theme: { modo: "oscuro" }, children: [] }], { bg: { type: "color", value: "#fff", axis: "modo" } });
  (d as unknown as { themes: unknown }).themes = { modo: MODO };
  const dropped = repairDocument(d);
  assert.ok(dropped.includes("themes"));
  assert.ok(!("themes" in d));
  assert.deepEqual(d.variables.bg, { type: "color", value: "#fff" });
  assert.equal(d.pages[0].children[0].theme, undefined);
  validateDocument(d);
});
