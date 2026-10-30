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

// Cabeceras mínimas: los esquemas solo miran los magic bytes de `data`.
const B64_WOFF2 = Buffer.from("wOF2" + "\0".repeat(60), "latin1").toString("base64");
const B64_TTF = Buffer.from([0, 1, 0, 0, ...new Array(60).fill(0)]).toString("base64");
const B64_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(56).fill(0)]).toString("base64");
const font = (over: Record<string, unknown> = {}) => ({ family: "Acme Sans", weight: 400, style: "normal", format: "woff2", data: B64_WOFF2, ...over });
const fontId = (n: number) => `f-${n.toString(16).padStart(12, "0")}`;

test("documentos de documents/ validan y repairDocument no cambia nada", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const dir = new URL("../../../documents/", import.meta.url);
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith(".jav"));
  } catch {
    return;
  }
  for (const f of files) {
    const raw = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    // Los v1 se migran en memoria al validar: se compara a partir del documento ya migrado.
    validateDocument(raw);
    const before = structuredClone(raw);
    assert.deepEqual(repairDocument(raw), [], f);
    assert.deepEqual(raw, before, f);
    assert.ok(!("fonts" in raw), f);
  }
});

test("props de texto nuevas: válidas e inválidas", () => {
  const ok = { type: "text", text: "a", fontStyle: "italic", textDecoration: "line-through", textTransform: "capitalize", verticalAlign: "middle", maxLines: 20, href: "#a" };
  assert.equal(parseNodeInput(ok).maxLines, 20);
  for (const bad of [{ maxLines: 0 }, { maxLines: 21 }, { maxLines: 1.5 }, { textDecoration: "blink" }, { fontStyle: "oblique" }, { textTransform: "small-caps" }, { verticalAlign: "center" }]) {
    assert.throws(() => parseNodeInput({ type: "text", ...bad }), JSON.stringify(bad));
  }
  assert.deepEqual(parseUpdateProps({ fontStyle: null, href: null }), { fontStyle: null, href: null });
});

test("href: válidos e inválidos con mensaje", () => {
  for (const href of ["https://jav.design", "mailto:a@b.c", "tel:+34 600 000 000", "#ancla", "/ruta/x"]) {
    assert.equal(parseNodeInput({ type: "frame", href }).href, href);
  }
  for (const href of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<b>", "//evil.com", 'https://a.b/"x', `https://a.b/${"x".repeat(2000)}`]) {
    assert.throws(() => parseNodeInput({ type: "text", href }), /href inválido: usa https:\/\/, mailto:, tel:, #ancla o una ruta que empiece por \//);
  }
});

test("fonts: un registro válido pasa sin cambios", () => {
  const d = { ...doc([]), fonts: { [fontId(1)]: font(), [fontId(2)]: font({ weight: 700, format: "ttf", data: B64_TTF, file: "Acme-Bold.ttf" }) } } as JavDocument;
  const before = structuredClone(d);
  validateDocument(d);
  assert.deepEqual(repairDocument(d), []);
  assert.deepEqual(d, before);
});

test("fonts: rechazos de validateDocument", () => {
  const withFonts = (fonts: unknown) => ({ ...doc([]), fonts }) as unknown as JavDocument;
  const reserved = JSON.parse(`{"__proto__": ${JSON.stringify(font())}}`);
  assert.throws(() => validateDocument(withFonts(reserved)), /clave reservada/);
  assert.throws(() => validateDocument(withFonts({ "f-xyz": font() })), /id de fuente inválido/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font({ data: "no es base64!" }) })), /base64 inválido/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font({ data: B64_PNG }) })), /no es una fuente válida/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font({ format: "ttf" }) })), /no ttf/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font({ family: "$var" }) })), /Familia/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font({ extra: 1 }) })));
  const many = Object.fromEntries(Array.from({ length: 17 }, (_, i) => [fontId(i), font({ weight: i + 1 })]));
  assert.throws(() => validateDocument(withFonts(many)), /máximo 16/);
  assert.throws(() => validateDocument(withFonts({ [fontId(1)]: font(), [fontId(2)]: font({ family: "acme sans" }) })), /Ya existe «acme sans» 400 normal/);
  // 7 archivos de casi 4 MB superan los 24 MB.
  const big = "d09GMgAA" + "A".repeat(Math.ceil((4 * 1024 * 1024) / 3) * 4 - 8);
  const heavy = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [fontId(i), font({ weight: (i + 1) * 100, data: big })]));
  assert.throws(() => validateDocument(withFonts(heavy)), /superarían 24 MB/);
});

test("repairDocument descarta solo la fuente mala", () => {
  const d = { ...doc([]), fonts: { [fontId(1)]: font(), [fontId(2)]: font({ data: B64_PNG, weight: 700 }), [fontId(3)]: font() } } as JavDocument;
  assert.deepEqual(repairDocument(d), [`fuente ${fontId(2)}`, `fuente ${fontId(3)}`]);
  assert.deepEqual(Object.keys(d.fonts!), [fontId(1)]);
  validateDocument(d);
  const all = { ...doc([]), fonts: { [fontId(1)]: font({ data: B64_PNG }) } } as JavDocument;
  assert.deepEqual(repairDocument(all), [`fuente ${fontId(1)}`]);
  assert.ok(!("fonts" in all));
  const notObject = { ...doc([]), fonts: [1] } as unknown as JavDocument;
  assert.deepEqual(repairDocument(notObject), ["fonts"]);
});

test("repairDocument quita props de texto inválidas", () => {
  const d = doc([{ id: "t", type: "text", text: "a", maxLines: 50, href: "javascript:x", fontStyle: "italic" } as unknown as JavNode]);
  assert.deepEqual(repairDocument(d), ["t.maxLines", "t.href"]);
  assert.equal(d.pages[0].children[0].fontStyle, "italic");
});
