import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyFontsPatch, fontUses, type FontInput } from "../../../src/core/model/fontsPatch.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode, Variable } from "../../../src/core/model/types.ts";

const fixture = (name: string) => readFileSync(new URL(`../../fixtures/fonts/${name}`, import.meta.url)).toString("base64");
const WOFF2 = fixture("inter-vietnamese-wght-normal.woff2");
const TTF = fixture("acme-bold-italic.ttf");
const OTF = fixture("acme-regular.otf");
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...new Array(56).fill(0)]).toString("base64");
const TTC = Buffer.from([..."ttcf"].map((c) => c.charCodeAt(0)).concat(new Array(40).fill(0))).toString("base64");

/** Como el servidor, pero el peso y el estilo entran en el hash para poder subir el mismo archivo con otros datos en las pruebas. */
const idsFor = (input: FontInput) => `f-${createHash("sha256").update(`${input.data}|${input.weight}|${input.style}`).digest("hex").slice(0, 12)}`;
const byBytes = (input: FontInput) => `f-${createHash("sha256").update(Buffer.from(input.data, "base64")).digest("hex").slice(0, 12)}`;

function doc(children: JavNode[] = [], variables: Record<string, Variable> = {}): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "t",
    variables,
    pages: [{ id: "page-1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: "x", updatedAt: "x" },
  };
}
const input = (over: Partial<FontInput> = {}): FontInput => ({ family: "Acme Sans", weight: 400, style: "normal", file: "AcmeSans-Regular.woff2", data: WOFF2, ...over });

test("añadir dos pesos de una familia en un parche", () => {
  const source = doc();
  const before = structuredClone(source);
  const r = applyFontsPatch(source, { add: [input(), input({ weight: 700, file: "AcmeSans-Bold.woff2" })] }, idsFor);
  assert.equal(r.ids.length, 2);
  assert.ok(r.ids.every((id) => /^f-[a-f0-9]{12}$/.test(id)));
  assert.equal(r.summary, "Fuentes: Acme Sans (400, 700)");
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.doc.fonts![r.ids[1]], { family: "Acme Sans", weight: 700, style: "normal", format: "woff2", data: WOFF2, file: "AcmeSans-Bold.woff2" });
  assert.deepEqual(source, before, "la entrada no se muta");
  validateDocument(r.doc);
});

test("el formato sale de los magic bytes y la extensión tiene que coincidir", () => {
  const r = applyFontsPatch(doc(), { add: [input({ file: "a.ttf", data: TTF }), input({ file: "b.OTF", data: OTF, weight: 500 })] }, idsFor);
  assert.deepEqual(r.ids.map((id) => r.doc.fonts![id].format), ["ttf", "otf"]);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ file: "AcmeSans.ttf" })] }, idsFor), /La extensión no coincide con el contenido del archivo\./);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ file: "sin-extension" })] }, idsFor), /La extensión no coincide/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ file: "falsa.ttf", data: PNG })] }, idsFor), /«falsa\.ttf»: El archivo no es una fuente válida \(TTF, OTF, WOFF o WOFF2\)\./);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ file: "c.ttc", data: TTC })] }, idsFor), /Las colecciones \(\.ttc\) no se admiten/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ data: "no base64" })] }, idsFor), /no es una fuente válida/);
});

test("nombre de archivo saneado y validación de familia, peso y estilo", () => {
  const r = applyFontsPatch(doc(), { add: [input({ file: "../../x/Acme\u0000*/Sans.woff2" })] }, idsFor);
  assert.equal(r.doc.fonts![r.ids[0]].file, "Sans.woff2");
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ family: "Acme\"; }" })] }, idsFor), /Familia: solo letras, números, espacios, puntos, _ y - \(máx\. 64\)\./);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ family: "$var" })] }, idsFor), /Familia/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ weight: 0 })] }, idsFor), /peso/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ weight: 400.5 })] }, idsFor), /peso/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ style: "oblique" as "italic" })] }, idsFor), /style/);
  assert.throws(() => applyFontsPatch(doc(), { add: [input()] }, () => "f-mal"), /id de fuente inválido/);
  assert.throws(() => applyFontsPatch(doc(), {}, idsFor), /nada que añadir/);
});

test("duplicado → error con copy; el mismo archivo otra vez no se duplica", () => {
  const first = applyFontsPatch(doc(), { add: [input()] }, idsFor).doc;
  assert.throws(
    () => applyFontsPatch(first, { add: [input({ family: "acme sans", file: "otra.ttf", data: TTF })] }, idsFor),
    /Ya existe «acme sans» 400 normal en este documento\./,
  );
  const once = applyFontsPatch(doc(), { add: [input()] }, byBytes).doc;
  const again = applyFontsPatch(once, { add: [input({ family: "Otra" })] }, byBytes);
  assert.equal(Object.keys(again.doc.fonts!).length, 1);
  assert.match(again.warnings[0], /ya está en el documento como «Acme Sans» 400 normal/);
});

test("rango variable: se valida, se guarda y se compara por el descriptor completo", () => {
  const range: NonNullable<FontInput["weightRange"]> = [100, 900];
  const first = applyFontsPatch(doc(), { add: [input({ weightRange: range })] }, byBytes);
  const id = first.ids[0]!;
  const saved = first.doc.fonts![id]!;
  assert.deepEqual(saved.weightRange, [100, 900]);
  assert.notEqual(saved.weightRange, range);
  assert.match(first.summary, /100–900/);
  assert.deepEqual(validateDocument(JSON.parse(JSON.stringify(first.doc))).fonts![id]!.weightRange, [100, 900]);
  assert.throws(() => applyFontsPatch(first.doc, { add: [input({ weight: 700, weightRange: range, data: TTF, file: "otra.ttf" })] }, byBytes), /Ya existe «Acme Sans» 100 900 normal/);
  const fixed = applyFontsPatch(first.doc, { add: [input({ data: TTF, file: "fija.ttf" })] }, byBytes);
  assert.equal(Object.values(validateDocument(fixed.doc).fonts!).length, 2);
  const invalid = [[0, 900], [100, 1001], [900, 100], [400, 400], [100, Infinity], [NaN, 900], ["100", 900], [100, 900, 1000], null];
  for (const value of invalid) {
    const weightRange = value as FontInput["weightRange"];
    assert.throws(() => applyFontsPatch(doc(), { add: [input({ weightRange })] }, byBytes), /rango de pesos/);
    assert.throws(() => validateDocument({ ...first.doc, fonts: { [id]: { ...saved, weightRange } } }));
  }
});

test("límites: 16 archivos y 24 MB", () => {
  let d = doc();
  for (let w = 1; w <= 16; w++) d = applyFontsPatch(d, { add: [input({ weight: w * 10 })] }, idsFor).doc;
  assert.throws(() => applyFontsPatch(d, { add: [input({ weight: 999 })] }, idsFor), /Este documento ya tiene 16 archivos de fuente; quita alguno antes\./);
  // Archivos de ~3,9 MB (woff2 válido + relleno: el formato solo mira la cabecera y que no esté truncado).
  const big = Buffer.alloc(3_900_000);
  Buffer.from(WOFF2, "base64").copy(big);
  const bigB64 = big.toString("base64");
  let heavy = doc();
  for (let w = 1; w <= 6; w++) heavy = applyFontsPatch(heavy, { add: [input({ weight: w * 100, data: bigB64 })] }, idsFor).doc;
  assert.throws(() => applyFontsPatch(heavy, { add: [input({ weight: 700, data: bigB64 })] }, idsFor), /Las fuentes del documento superarían 24 MB\./);
  const tooBig = Buffer.alloc(4 * 1024 * 1024 + 1);
  Buffer.from(WOFF2, "base64").copy(tooBig);
  assert.throws(() => applyFontsPatch(doc(), { add: [input({ data: tooBig.toString("base64") })] }, idsFor), /La fuente pesa más de 4 MB\./);
});

test("quitar una familia usada avisa con el número de textos; quitar la última borra la clave", () => {
  const texts: JavNode[] = [
    { id: "a", type: "text", text: "a", fontFamily: "Acme Sans" },
    { id: "b", type: "text", text: "b", fontFamily: "$marca" },
    { id: "c", type: "text", text: "c", fontFamily: "Roboto" },
  ];
  const added = applyFontsPatch(doc(texts, { marca: { type: "string", value: "acme sans" } }), { add: [input(), input({ weight: 700 })] }, idsFor);
  const [regular, bold] = added.ids;
  const one = applyFontsPatch(added.doc, { remove: [bold] }, idsFor);
  assert.deepEqual(one.warnings, [], "la familia sigue teniendo un archivo");
  assert.equal(one.summary, "Quitada la fuente Acme Sans");
  const all = applyFontsPatch(one.doc, { remove: [regular] }, idsFor);
  assert.deepEqual(all.warnings, ["2 textos usan «Acme Sans»: se verán con la fuente de reserva."]);
  assert.ok(!("fonts" in all.doc));
  assert.ok("fonts" in one.doc, "la entrada no se muta");
  assert.throws(() => applyFontsPatch(all.doc, { remove: [regular] }, idsFor), /no existe/);
  assert.throws(() => applyFontsPatch(added.doc, { remove: ["__proto__"] }, idsFor), /no existe/);
});

test("fontUses: overrides, instancias y $variables con modos", () => {
  const d = doc(
    [
      { id: "card", type: "frame", reusable: true, children: [{ id: "card-t", type: "text", text: "x", fontFamily: "$marca" }] },
      { id: "i1", type: "instance", ref: "card" },
      { id: "i2", type: "instance", ref: "card", theme: { modo: "oscuro" } },
      { id: "i3", type: "instance", ref: "card", overrides: { "card-t": { fontFamily: "Acme Sans" } } },
      { id: "t", type: "text", text: "y", fontFamily: "ACME SANS" },
    ],
    { marca: { type: "string", value: "Roboto", axis: "modo", values: { oscuro: "Acme Sans" } } },
  );
  d.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }];
  assert.deepEqual(fontUses(d, "Acme Sans").sort(), ["i2/card-t", "i3/card-t", "t"]);
  assert.deepEqual(fontUses(d, "roboto").sort(), ["card-t", "i1/card-t"]);
  assert.deepEqual(fontUses(d, "Inter"), []);
});
