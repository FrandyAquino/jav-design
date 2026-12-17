import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { test } from "node:test";
import { parseNodeInput, parseUpdateProps, parseVariable, repairDocument, ROTATION_MESSAGE, ThemeAxisInputSchema, validateDocument } from "../../../src/core/model/schema.ts";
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

function checkStoredDocument(raw: JavDocument, label: string) {
  // Las fuentes propias son opcionales. La migración v1 puede crear páginas, pero debe conservar las caras originales.
  const hadFonts = Object.hasOwn(raw, "fonts");
  const faces = structuredClone(raw.fonts);
  validateDocument(raw);
  const before = structuredClone(raw);
  assert.deepEqual(repairDocument(raw), [], label);
  assert.ok(isDeepStrictEqual(raw, before), label);
  assert.equal(Object.hasOwn(raw, "fonts"), hadFonts, label);
  assert.ok(isDeepStrictEqual(raw.fonts, faces), label);
}

test("validar un archivo conserva tanto la ausencia de fuentes como las caras incrustadas", () => {
  checkStoredDocument(doc([]), "sin fuentes propias");
  checkStoredDocument({ ...doc([]), fonts: { [fontId(1)]: font() } } as JavDocument, "con WOFF2");
});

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
    checkStoredDocument(raw, f);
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

// --- 012 · Rellenos, bordes y efectos múltiples ---

test("compatibilidad: los kits y el documento inicial validan y repairDocument no los cambia", async () => {
  const { kitDocument, KIT_IDS } = await import("../../../src/core/library/kits.ts");
  const { starterDocument } = await import("../../../src/core/library/starter.ts");
  const { readFileSync } = await import("node:fs");
  const legacy = JSON.parse(readFileSync(new URL("../../fixtures/render/legacy-styles.json", import.meta.url), "utf8")).legacy;
  const docs = [starterDocument("s"), ...KIT_IDS.map((k) => kitDocument(k, k)), structuredClone(legacy) as unknown as JavDocument];
  for (const d of docs) {
    const before = structuredClone(d);
    validateDocument(d);
    assert.deepEqual(repairDocument(d), []);
    assert.deepEqual(d, before);
  }
});

const props = (p: Record<string, unknown>) => parseUpdateProps(p);
const IMG = "data:image/png;base64,iVBORw0KGgo=";

test("formas nuevas válidas de fill, stroke, shadow y efectos", () => {
  props({ fill: "linear-gradient(90deg, #fff, #000)" });
  props({ fill: { type: "solid", color: "$jav.violet", opacity: 0.5, blendMode: "multiply", visible: false } });
  props({ fill: ["#fff", { type: "linear", angle: 135, stops: ["$jav.violet", "#ff7a45"] }] });
  props({ fill: [{ type: "radial", center: [0.5, 0.3], size: [0.6, 4], stops: [{ color: "#000", position: 0 }, "#fff"] }] });
  props({ fill: { type: "angular", angle: 0, stops: ["red", "blue", "green"] } });
  props({ fill: [{ type: "image", src: IMG, fit: "stretch", opacity: 0.4 }, "rgba(0,0,0,0.2)"] });
  props({ stroke: [{ color: "#000", width: 2, align: "outside" }, { color: "$line", width: "$hair", style: "dashed", align: "center" }] });
  props({ stroke: { color: "#000", width: 1, sides: ["top"], align: "inside", style: "solid", visible: true } });
  props({ shadow: [{ x: 0, y: 1, blur: 2, color: "#000" }, { x: 0, y: 2, blur: 4, spread: -1, color: "#000", inset: true, visible: false }] });
  props({ blur: 8, backdropBlur: "$glass", blendMode: "luminosity", fit: "stretch" });
  parseNodeInput({ type: "image", src: IMG, fit: "stretch" });
  props({ fill: null, stroke: null, shadow: null, blur: null, backdropBlur: null, blendMode: null });
});

test("formas nuevas inválidas con su mensaje", () => {
  const bad = (p: Record<string, unknown>, re: RegExp) => assert.throws(() => props(p), (e: Error) => re.test(e.message) || assert.fail(e.message));
  const stops = ["#000", "#fff"];
  bad({ fill: [] }, /props\.fill: la lista no puede estar vacía; para quitar el relleno usa fill: null/);
  bad({ fill: Array(9).fill("#fff") }, /props\.fill: máximo 8 capas/);
  bad({ fill: Array(5).fill({ type: "image", src: IMG }) }, /props\.fill: máximo 4 imágenes/);
  bad({ fill: { type: "linear", stops: ["#000"] } }, /props\.fill\.stops: entre 2 y 16 paradas/);
  bad({ fill: { type: "linear", stops: Array(17).fill("#000") } }, /entre 2 y 16 paradas/);
  bad({ fill: { type: "linear", stops: ["#000", "linear-gradient(#000, #fff)"] } }, /props\.fill\.stops\.1: una parada no puede ser un degradado/);
  bad({ fill: [{ type: "linear", stops: ["#000", { color: "#fff", position: 1.5 }] }] }, /props\.fill\.0\.stops\.1\.position: position: entre 0 y 1/);
  bad({ fill: { type: "solid", color: "#000", opacity: -0.1 } }, /opacity: entre 0 y 1/);
  bad({ fill: { type: "pattern", stops } }, /type de relleno inválido/);
  bad({ fill: { type: "linear", stops, extra: 1 } }, /props\.fill/);
  bad({ fill: { type: "image", src: "javascript:alert(1)" } }, /props\.fill\.src: src inválido/);
  bad({ fill: JSON.parse('[{"type":"solid","color":"#000","__proto__":{"x":1}}]') }, /clave reservada/);
  bad({ stroke: { color: "#000", width: 1, style: "dashed", sides: ["top"] } }, /props\.stroke: un borde discontinuo o punteado va en los cuatro lados \(quita sides\)/);
  bad({ stroke: [{ color: "#000", width: 1, style: "dashed" }, { color: "#000", width: 1, style: "dotted" }] }, /props\.stroke: solo un borde discontinuo o punteado por capa/);
  bad({ stroke: Array(5).fill({ color: "#000", width: 1 }) }, /props\.stroke: máximo 4 bordes/);
  bad({ shadow: Array(9).fill({ x: 0, y: 0, blur: 0, color: "#000" }) }, /props\.shadow: máximo 8 sombras/);
  bad({ blur: 251 }, /props\.blur: entre 0 y 250 px/);
  bad({ backdropBlur: -1 }, /props\.backdropBlur: entre 0 y 250 px/);
  bad({ blendMode: "plus-lighter" }, /props\.blendMode: blendMode inválido: usa normal, multiply, .* color o luminosity/);
});

test("repairDocument descarta entero un fill con una capa mala", () => {
  const d = doc([{ id: "r", type: "rect", fill: ["#fff", { type: "image", src: "javascript:x" }], stroke: { color: "#000", width: 1 } } as unknown as JavNode]);
  assert.deepEqual(repairDocument(d), ["r.fill"]);
  assert.equal(d.pages[0].children[0].fill, undefined);
  assert.deepEqual(d.pages[0].children[0].stroke, { color: "#000", width: 1 });
});

test("rotation y flip: valores válidos en nodos, update y overrides", () => {
  for (const rotation of [0, 45, -12.5, 360, -360]) assert.equal(parseNodeInput({ type: "rect", rotation }).rotation, rotation);
  const n = parseNodeInput({ type: "text", text: "a", flipX: true, flipY: false });
  assert.equal(n.flipX, true);
  assert.equal(n.flipY, false);
  assert.deepEqual(parseUpdateProps({ rotation: null, flipX: null, flipY: null }), { rotation: null, flipX: null, flipY: null });
  const inst = parseNodeInput({ type: "instance", ref: "btn", overrides: { "btn-label": { rotation: 90, flipX: true } } });
  assert.deepEqual(inst.overrides, { "btn-label": { rotation: 90, flipX: true } });
  assert.deepEqual(parseUpdateProps({ overrides: { "btn-label": { flipY: true } } }), { overrides: { "btn-label": { flipY: true } } });
});

test("rotation inválido: mensaje claro; flip no booleano rechazado", () => {
  const msg = new RegExp(ROTATION_MESSAGE.replace(/[()]/g, "\\$&"));
  for (const rotation of [361, -360.5, Number.NaN, Number.POSITIVE_INFINITY, "45", "$var"]) {
    assert.throws(() => parseNodeInput({ type: "rect", rotation }), msg, String(rotation));
    assert.throws(() => parseUpdateProps({ rotation }), msg, String(rotation));
  }
  assert.throws(() => parseNodeInput({ type: "instance", ref: "b", overrides: { "b-x": { rotation: 400 } } }), msg);
  assert.throws(() => parseNodeInput({ type: "rect", flipX: "yes" }));
  assert.throws(() => parseUpdateProps({ flipY: 1 }));
});

test("repairDocument descarta un rotation fuera de rango y deja los válidos", () => {
  const d = doc([{ id: "a", type: "rect", rotation: 400, flipX: true }, { id: "b", type: "rect", rotation: -30, flipY: true }]);
  const dropped = repairDocument(d);
  assert.deepEqual(dropped, ["a.rotation"]);
  const [a, b] = d.pages[0]!.children;
  assert.ok(!("rotation" in a!));
  assert.equal(a!.flipX, true);
  assert.equal(b!.rotation, -30);
  validateDocument(d);
});

// Spec 015 · layout avanzado.
test("props de layout avanzado: validan, null borra y rechaza valores inválidos", () => {
  const props = {
    absolute: true, constraintX: "right", constraintY: "stretch",
    minWidth: 0, maxWidth: 640, minHeight: 20, maxHeight: 400,
    align: "baseline", justify: "around",
  };
  assert.deepEqual(parseUpdateProps(props), props);
  const nulls = { absolute: null, constraintX: null, constraintY: null, minWidth: null, maxWidth: null, minHeight: null, maxHeight: null };
  assert.deepEqual(parseUpdateProps(nulls), nulls);
  for (const c of ["left", "right", "center", "stretch", "scale"]) assert.deepEqual(parseUpdateProps({ constraintX: c }), { constraintX: c });
  for (const c of ["top", "bottom", "center", "stretch", "scale"]) assert.deepEqual(parseUpdateProps({ constraintY: c }), { constraintY: c });
  assert.throws(() => parseUpdateProps({ minWidth: -1 }), /minWidth/);
  assert.throws(() => parseUpdateProps({ maxHeight: 100001 }), /maxHeight/);
  assert.doesNotThrow(() => parseUpdateProps({ maxWidth: 100000 }));
  assert.throws(() => parseUpdateProps({ maxHeight: "$x" }), /maxHeight/);
  assert.throws(() => parseUpdateProps({ constraintX: "top" }), /constraintX/);
  assert.throws(() => parseUpdateProps({ constraintY: "left" }), /constraintY/);
  assert.throws(() => parseUpdateProps({ absolute: "yes" }), /absolute/);
  assert.throws(() => parseUpdateProps({ justify: "evenly" }), /justify/);
  const node = parseNodeInput({ type: "frame", layout: "horizontal", align: "baseline", justify: "around", minWidth: 100, maxWidth: 50 });
  assert.equal(node.align, "baseline");
  assert.equal(node.justify, "around");
  assert.equal(node.minWidth, 100); // min > max es válido en el modelo
});

test("las props de layout avanzado valen en overrides", () => {
  assert.deepEqual(parseUpdateProps({ overrides: { h: { maxWidth: 200, absolute: true } } }), { overrides: { h: { maxWidth: 200, absolute: true } } });
  assert.throws(() => parseUpdateProps({ overrides: { h: { minWidth: -5 } } }), /minWidth/);
});

test("repairDocument quita valores inválidos de layout avanzado y conserva los buenos", () => {
  const d = doc([
    {
      id: "f", type: "frame", layout: "horizontal", align: "baseline", justify: "around",
      children: [
        { id: "a", type: "rect", absolute: true, x: 4, y: 5, constraintX: "right", constraintY: "bottom", maxWidth: 300 },
        { id: "b", type: "rect", absolute: "si", constraintX: "top", minWidth: -1, maxHeight: "$x" } as unknown as JavNode,
      ],
    },
  ]);
  const dropped = repairDocument(d);
  const [a, b] = d.pages[0].children[0].children!;
  assert.equal(d.pages[0].children[0].align, "baseline");
  assert.equal(d.pages[0].children[0].justify, "around");
  assert.deepEqual(a, { id: "a", type: "rect", absolute: true, x: 4, y: 5, constraintX: "right", constraintY: "bottom", maxWidth: 300 });
  assert.deepEqual(b, { id: "b", type: "rect" });
  for (const key of ["b.absolute", "b.constraintX", "b.minWidth", "b.maxHeight"]) assert.ok(dropped.some((k) => k.includes(key)), `${key} en ${dropped.join(", ")}`);
  validateDocument(d);
});

// Spec 016 · D1: tipo group.
const GROUP_FILL = 'un grupo no admite "fill": su caja es la de sus hijos; usa un frame si necesitas fondo, borde, tamaño o auto layout';

test("group: children válidos y solo las props de GROUP_KEYS", () => {
  const g = parseNodeInput({
    type: "group", name: "Logo", x: 40, y: 40, opacity: 0.5, rotation: 30, flipX: true, blendMode: "multiply",
    children: [{ type: "rect", x: 0, y: 0, width: 10, height: 10 }, { type: "group", children: [{ type: "text", text: "a" }] }],
  });
  assert.equal(g.children?.length, 2);
  assert.equal(g.children?.[1].type, "group");
  assert.throws(() => parseNodeInput({ type: "group", fill: "#fff", children: [] }, "op[0].node"), (e: Error) => e.message === `op[0].node: ${GROUP_FILL}`);
  assert.throws(() => parseNodeInput({ type: "group", width: 10 }), /un grupo no admite "width"/);
  assert.throws(() => parseNodeInput({ type: "group", layout: "vertical" }), /un grupo no admite "layout"/);
  // La primera clave no admitida en el orden de propsShape (width va antes que fill).
  assert.throws(() => parseNodeInput({ type: "group", fill: "#fff", width: 10 }), /no admite "width"/);
  assert.throws(() => parseNodeInput({ type: "group", children: [{ type: "group", stroke: { color: "#000", width: 1 } }] }), /node\.children\[0\]: un grupo no admite "stroke"/);
  assert.throws(() => parseNodeInput({ type: "text", text: "a", children: [] }), /solo los frames, los grupos y las instancias pueden tener children \(tipo "text"\)/);
});

test("group en validateDocument y repairDocument", () => {
  const ok = doc([{ id: "g", type: "group", x: 10, children: [{ id: "r", type: "rect", width: 10, height: 10 }] }]);
  const before = structuredClone(ok);
  validateDocument(ok);
  assert.deepEqual(repairDocument(ok), []);
  assert.deepEqual(ok, before);
  const bad = () => doc([{ id: "g", type: "group", fill: "#fff", radius: 4, children: [{ id: "r", type: "rect" }] }]);
  assert.throws(() => validateDocument(bad()), (e: Error) => e.message === `documento.pages[0].children[0]: ${GROUP_FILL}`);
  const fixed = bad();
  assert.deepEqual(repairDocument(fixed), ["g.fill", "g.radius"]);
  assert.deepEqual(fixed.pages[0].children[0], { id: "g", type: "group", children: [{ id: "r", type: "rect" }] });
  validateDocument(fixed);
});

// Spec 017 · D1: overflow (frames con scroll).
test("overflow: modos válidos, null borra y rechaza valores desconocidos", () => {
  for (const overflow of ["visible", "hidden", "scroll-x", "scroll-y", "scroll"]) {
    assert.equal(parseNodeInput({ type: "frame", overflow }).overflow, overflow);
    assert.deepEqual(parseUpdateProps({ overflow }), { overflow });
  }
  assert.deepEqual(parseUpdateProps({ overflow: null, clip: null }), { overflow: null, clip: null });
  assert.deepEqual(parseUpdateProps({ overflow: "scroll-y", clip: true }), { overflow: "scroll-y", clip: true });
  // El modelo lo acepta en cualquier nodo; el render solo lo aplica a frames.
  assert.equal(parseNodeInput({ type: "rect", overflow: "scroll" }).overflow, "scroll");
  for (const overflow of ["auto", "clip", "scroll-both", "", true, 1]) {
    assert.throws(() => parseUpdateProps({ overflow }), /overflow/, String(overflow));
    assert.throws(() => parseNodeInput({ type: "frame", overflow }), /overflow/, String(overflow));
  }
});

test("overflow vale en overrides", () => {
  // Para borrar un override se usa `update` con id `instancia/hijo` (props: null borra), como el resto de props.
  assert.deepEqual(parseUpdateProps({ overrides: { "card-body": { overflow: "scroll-y" } } }), { overrides: { "card-body": { overflow: "scroll-y" } } });
  const inst = parseNodeInput({ type: "instance", ref: "card", overflow: "visible", overrides: { "card-body": { overflow: "hidden" } } });
  assert.equal(inst.overflow, "visible");
  assert.deepEqual(inst.overrides, { "card-body": { overflow: "hidden" } });
  assert.throws(() => parseUpdateProps({ overrides: { "card-body": { overflow: "auto" } } }), /overflow/);
});

test("repairDocument quita un overflow inválido, en nodos y overrides, y conserva clip", () => {
  const d = doc([
    { id: "a", type: "frame", clip: true, overflow: "auto" } as unknown as JavNode,
    { id: "b", type: "frame", overflow: "scroll-y" },
    { id: "c", type: "instance", ref: "b", overrides: { x: { overflow: "sideways", clip: true } } } as unknown as JavNode,
  ]);
  const dropped = repairDocument(d);
  assert.deepEqual(dropped, ["a.overflow", "c/x.overflow"]);
  const [a, b, c] = d.pages[0]!.children;
  assert.deepEqual(a, { id: "a", type: "frame", clip: true });
  assert.equal(b!.overflow, "scroll-y");
  assert.deepEqual(c!.overrides, { x: { clip: true } });
});

test("documento con clip: true (forma antigua) valida y repairDocument no lo cambia", () => {
  const old = doc([{ id: "f", type: "frame", clip: true, children: [{ id: "g", type: "frame", clip: false }] }]);
  const before = structuredClone(old);
  validateDocument(old);
  assert.deepEqual(repairDocument(old), []);
  assert.deepEqual(old, before);
  assert.ok(!("overflow" in old.pages[0]!.children[0]!));
});

test("padding: una forma no admitida dice qué formas valen (no «Invalid input»)", () => {
  assert.throws(() => parseUpdateProps({ padding: [0, 64, 32] }), /padding: usa un número, \[vertical, horizontal\] o \[arriba, derecha, abajo, izquierda\]/);
  assert.deepEqual(parseUpdateProps({ padding: [0, 64] }), { padding: [0, 64] });
  assert.deepEqual(parseUpdateProps({ padding: "$space" }), { padding: "$space" });
});

// ——— Vectores (spec 020 · D1) ———

const line = (n = 2) => Array.from({ length: n }, (_, i) => ({ x: i, y: i }));

test("insert de path, polygon y star válidos", () => {
  const p = parseNodeInput({
    type: "path", width: 24, height: 24, viewBox: [0, 0, 24, 24], fillRule: "evenodd", strokeCap: "round", strokeJoin: "round",
    startArrow: "none", endArrow: "triangle",
    paths: [{ points: [{ x: 12, y: 2, out: [4, 0], type: "smooth", in: [-4, 0] }, { x: 22, y: 22 }, { x: 2, y: 22 }], closed: true }],
  });
  assert.equal(p.type, "path");
  assert.equal(p.paths?.[0].points[0].type, "smooth");
  assert.equal(parseNodeInput({ type: "polygon", pointCount: 6, radius: 4 }).pointCount, 6);
  assert.equal(parseNodeInput({ type: "star", pointCount: 5, innerRadius: 0.382, radius: "$r" }).innerRadius, 0.382);
  // Un subtrayecto de un punto se acepta al entrar (se descarta al normalizar).
  assert.doesNotThrow(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: 0, y: 0 }] }] }));
});

test("insert de path sin paths, con hijos o con claves de otro tipo", () => {
  assert.throws(() => parseNodeInput({ type: "path", width: 10, height: 10 }), { message: 'node: un path necesita "paths"' });
  assert.throws(() => parseNodeInput({ type: "star", children: [] }), /solo los frames, los grupos y las instancias pueden tener children/);
  assert.throws(
    () => parseNodeInput({ type: "star", layout: "horizontal" }, "op[0].node"),
    { message: 'op[0].node: un star no admite "layout": los vectores no tienen auto layout ni hijos' },
  );
  assert.throws(() => parseNodeInput({ type: "rect", paths: [{ points: line() }] }), { message: 'node: "paths" solo vale en nodos path' });
  assert.throws(() => parseNodeInput({ type: "frame", pointCount: 5 }), /"pointCount" solo vale en nodos polygon y star/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: line() }], width: "fill" }), { message: 'node: width: un path necesita un número (no "fill" ni "hug")' });
  assert.throws(() => parseNodeInput({ type: "polygon", radius: [1, 2, 3, 4] }), { message: "node: un polygon admite un solo radio" });
  // Dentro de los hijos de un frame, con su ruta.
  assert.throws(() => parseNodeInput({ type: "frame", children: [{ type: "path" }] }), /node\.children\[0\]: un path necesita "paths"/);
});

test("límites de la geometría", () => {
  const many = Array.from({ length: 5001 }, (_, i) => ({ x: i % 100, y: 0 }));
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: many }] }), /node\.paths: máximo 5000 puntos por trazado \(hay 5001\)/);
  assert.doesNotThrow(() => parseNodeInput({ type: "path", paths: [{ points: many.slice(0, 5000) }] }));
  const subs = Array.from({ length: 101 }, () => ({ points: line() }));
  assert.throws(() => parseNodeInput({ type: "path", paths: subs }), /máximo 100 subtrayectos/);
  assert.doesNotThrow(() => parseNodeInput({ type: "path", paths: subs.slice(0, 100) }));
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: 1e6, y: 0 }, { x: 0, y: 0 }] }] }), /coordenada inválida/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: 0, y: 0, out: [0, -1e6] }, { x: 0, y: 0 }] }] }), /coordenada inválida/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: line() }], viewBox: [0, 0, 1e6, 1] }), /coordenada inválida/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: line() }], viewBox: [0, 0, -1, 1] }), /viewBox/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [] }), /entre 1 y 100 subtrayectos/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [] }] }), /necesita una lista de puntos/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: 0, y: 0, z: 1 }] }] }), /z/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: "$a", y: 0 }] }] }), /coordenada inválida/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: [{ x: Number.NaN, y: 0 }] }] }), /coordenada inválida/);
  assert.throws(() => parseNodeInput({ type: "polygon", pointCount: 2 }), /pointCount: un entero entre 3 y 60/);
  assert.throws(() => parseNodeInput({ type: "star", pointCount: 61 }), /pointCount: un entero entre 3 y 60/);
  assert.throws(() => parseNodeInput({ type: "star", pointCount: 5.5 }), /pointCount/);
  assert.doesNotThrow(() => parseNodeInput({ type: "star", pointCount: 60 }));
  assert.throws(() => parseNodeInput({ type: "star", innerRadius: 0 }), /innerRadius/);
  assert.throws(() => parseNodeInput({ type: "star", innerRadius: 1.5 }), /innerRadius/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: line() }], fillRule: "odd" }), /fillRule/);
  assert.throws(() => parseNodeInput({ type: "path", paths: [{ points: line() }], endArrow: "arrow" }), /triangle/);
});

test("update de vectores: el esquema valida los valores (las claves por tipo, vectorPropProblem en applyOps)", () => {
  assert.deepEqual(parseUpdateProps({ pointCount: 8, innerRadius: null }), { pointCount: 8, innerRadius: null });
  assert.throws(() => parseUpdateProps({ pointCount: 61 }), /props\.pointCount/);
  assert.throws(() => parseUpdateProps({ paths: [{ points: [{ x: 2e5, y: 0 }] }] }), /props\.paths/);
});

const comp = (): JavNode => ({
  id: "card", type: "frame", reusable: true,
  children: [
    { id: "card-star", type: "star", width: 20, height: 20, pointCount: 5 },
    { id: "card-box", type: "rect", width: 20, height: 20 },
  ],
});

test("overrides con claves por tipo del destino (validateDocument)", () => {
  const ok = doc([comp(), { id: "i", type: "instance", ref: "card", overrides: { "card-star": { pointCount: 7 }, "card-box": { radius: [1, 2, 3, 4] } } }]);
  assert.doesNotThrow(() => validateDocument(ok));
  const bad = doc([comp(), { id: "i", type: "instance", ref: "card", overrides: { "card-star": { radius: [1, 2, 3, 4] } } }]);
  assert.throws(() => validateDocument(bad), /overrides\.card-star: un star admite un solo radio/);
  const bad2 = doc([comp(), { id: "i", type: "instance", ref: "card", overrides: { "card-box": { innerRadius: 0.5 } } }]);
  assert.throws(() => validateDocument(bad2), /overrides\.card-box: "innerRadius" solo vale en nodos star/);
});

test("repairDocument quita las claves que el tipo no admite y los paths inválidos", () => {
  const d = doc([
    comp(),
    {
      id: "f", type: "frame", children: [
        { id: "s1", type: "star", layout: "horizontal", width: "fill", radius: [1, 2, 3, 4], pointCount: 99, name: "Estrella" } as JavNode,
        { id: "p1", type: "path", width: 10, height: 10, paths: [{ points: [{ x: 1e9, y: 0 }] }] } as JavNode,
        { id: "r1", type: "rect", paths: [{ points: line() }], strokeCap: "round" } as JavNode,
      ],
    },
    { id: "i", type: "instance", ref: "card", overrides: { "card-star": { layout: "vertical", pointCount: 6 }, "card-box": { viewBox: [0, 0, 1, 1] } } } as JavNode,
  ]);
  const dropped = repairDocument(d);
  assert.deepEqual(dropped.sort(), [
    "i/card-box.viewBox", "i/card-star.layout", "p1.paths", "r1.paths", "r1.strokeCap", "s1.layout", "s1.pointCount", "s1.radius", "s1.width",
  ].sort());
  // Un path sin paths (reparado) se puede abrir: se pinta vacío.
  assert.doesNotThrow(() => validateDocument(d));
  const [, frame, inst] = d.pages[0].children;
  assert.deepEqual(frame.children?.[0], { id: "s1", type: "star", name: "Estrella" });
  assert.deepEqual(inst.overrides, { "card-star": { pointCount: 6 } });
});

test("un documento con vectores válidos valida y repairDocument no lo cambia", () => {
  const d = doc([{
    id: "f", type: "frame", children: [
      { id: "p", type: "path", x: 0, y: 0, width: 24, height: 0, viewBox: [0, 0, 24, 0], strokeCap: "round", endArrow: "line", stroke: { color: "#000", width: 2 }, paths: [{ points: [{ x: 0, y: 0 }, { x: 24, y: 0 }] }] },
      { id: "g", type: "polygon", width: 40, height: 40, pointCount: 6, radius: 2, fill: "#f00" },
      { id: "s", type: "star", width: 40, height: 40, innerRadius: 0.5, strokeJoin: "round" },
    ],
  }]);
  const before = structuredClone(d);
  validateDocument(d);
  assert.deepEqual(repairDocument(d), []);
  assert.deepEqual(d, before);
});

test("validateDocument rechaza claves de otro tipo en un vector guardado", () => {
  assert.throws(() => validateDocument(doc([{ id: "s", type: "star", gap: 4 } as JavNode])), /pages\[0\]\.children\[0\]: un star no admite "gap"/);
  assert.throws(() => validateDocument(doc([{ id: "r", type: "rect", fillRule: "evenodd" } as JavNode])), /"fillRule" solo vale en nodos path/);
});

test("speakerNotes (spec 036): solo en frames, ≤ 5000, sin control, fuera de overrides; repairDocument la suelta", () => {
  assert.equal(parseNodeInput({ type: "frame", speakerNotes: "Uno\n\tdos" }).speakerNotes, "Uno\n\tdos");
  assert.throws(() => parseNodeInput({ type: "rect", speakerNotes: "x" }), /speakerNotes/);
  assert.throws(() => parseNodeInput({ type: "frame", speakerNotes: "a".repeat(5001) }), /speakerNotes/);
  assert.throws(() => parseNodeInput({ type: "frame", speakerNotes: "a\rb" }), /speakerNotes/);
  assert.throws(() => parseNodeInput({ type: "instance", ref: "c", overrides: { a: { speakerNotes: "x" } } }), /speakerNotes/);
  assert.deepEqual(parseUpdateProps({ speakerNotes: null }), { speakerNotes: null });
  const d = doc([
    { id: "f", type: "frame", width: 10, height: 10, speakerNotes: "bien" },
    { id: "e", type: "ellipse", width: 10, height: 10, speakerNotes: "mal" } as JavNode,
    { id: "g", type: "frame", width: 10, height: 10, speakerNotes: "\u0000" },
  ]);
  const dropped = repairDocument(d);
  assert.ok(dropped.includes("e.speakerNotes") && dropped.includes("g.speakerNotes") && !dropped.includes("f.speakerNotes"));
  assert.equal(validateDocument(d).pages[0]!.children[0]!.speakerNotes, "bien");
});
