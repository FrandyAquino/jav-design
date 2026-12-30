import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { parseNodeInput, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { walk } from "../../../src/core/model/tree.ts";
import { CLIPBOARD_MARK, pasteOps } from "../../../src/core/operations/edit.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { linkAt, rangeHas, remapRuns, setLink, textRunsKey, textRunsProblem, textSegments, toggleMark, type TextRun } from "../../../src/core/model/textRuns.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

const NORMAL = { bold: false, italic: false };
const TEXT = "Hola 😀 mundo";

test("valida forma, coherencia, pares sustitutos, enlaces y tipo", () => {
  const runs = [{ start: 0, end: 4, bold: true }, { start: 5, end: 7, italic: true, href: "https://jav.design" }];
  assert.deepEqual(parseNodeInput({ type: "text", text: TEXT, textRuns: runs }).textRuns, runs);
  assert.throws(() => parseNodeInput({ type: "rect", textRuns: runs }), /solo un nodo de texto/);
  assert.throws(() => parseNodeInput({ type: "text", text: TEXT, textRuns: [{ start: 0, end: 6, bold: true }] }), /emoji/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abc", textRuns: [{ start: 0, end: 9, bold: true }] }), /final del texto/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abcd", textRuns: [{ start: 0, end: 2, bold: true }, { start: 1, end: 3, italic: true }] }), /solaparse/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abcd", textRuns: [{ start: 0, end: 2, bold: true }, { start: 2, end: 3, bold: true }] }), /contiguos/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abcd", textRuns: [{ start: 0, end: 2 }] }), /bold, italic o href/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abcd", textRuns: [{ start: 0, end: 2, href: "javascript:alert(1)" }] }), /enlace no permitido/);
  assert.throws(() => parseNodeInput({ type: "text", text: "abcd", textRuns: [{ start: 0, end: 2, bold: true, html: "<b>" }] }));
  assert.throws(() => parseNodeInput({ type: "text", text: "a".repeat(600), textRuns: Array.from({ length: 257 }, (_, i) => ({ start: i * 2, end: i * 2 + 1, bold: true })) }), /máximo 256/);
});

test("remapeo: lo común conserva marcas, lo insertado hereda de la izquierda y el enlace no se extiende al borde", () => {
  const runs: TextRun[] = [{ start: 2, end: 7, bold: true }];
  // Mismo texto = mismos tramos.
  assert.deepEqual(remapRuns(TEXT, runs, TEXT), runs);
  // Insertar dentro del tramo lo amplía (IME, emoji, salto de línea).
  assert.deepEqual(remapRuns(TEXT, runs, "Hola 日本😀 mundo"), [{ start: 2, end: 9, bold: true }]);
  assert.deepEqual(remapRuns(TEXT, runs, "Hola 😀👍\n mundo"), [{ start: 2, end: 10, bold: true }]);
  // Borrar el tramo entero lo quita; borrar antes lo desplaza.
  assert.equal(remapRuns(TEXT, runs, "Homundo"), undefined);
  assert.deepEqual(remapRuns(TEXT, runs, "la 😀 mundo"), [{ start: 0, end: 5, bold: true }]);
  // Al final de un enlace se escribe sin enlace pero con negrita.
  const link: TextRun[] = [{ start: 0, end: 4, bold: true, href: "https://a.b" }];
  assert.deepEqual(remapRuns("Hola", link, "Hola!"), [{ start: 0, end: 4, bold: true, href: "https://a.b" }, { start: 4, end: 5, bold: true }]);
  // Dentro del enlace sí sigue el enlace.
  assert.deepEqual(remapRuns("Hola", link, "Hoola"), [{ start: 0, end: 5, bold: true, href: "https://a.b" }]);
  // Nunca corta un emoji aunque el cambio comparta su primera mitad.
  const emoji: TextRun[] = [{ start: 0, end: 2, italic: true }];
  const out = remapRuns("😀", emoji, "😃");
  assert.equal(textRunsProblem("😃", out ?? []), null);
});

test("alternar negrita/cursiva respeta el estilo del nodo y deja tramos canónicos", () => {
  const on = toggleMark("Hola mundo", undefined, 0, 4, "bold", NORMAL);
  assert.deepEqual(on, [{ start: 0, end: 4, bold: true }]);
  assert.equal(rangeHas("Hola mundo", on, 0, 4, "bold", NORMAL), true);
  assert.equal(toggleMark("Hola mundo", on, 0, 4, "bold", NORMAL), undefined);
  // Nodo en negrita: quitarla a una palabra guarda `bold: false`.
  const off = toggleMark("Hola mundo", undefined, 5, 10, "bold", { bold: true, italic: false });
  assert.deepEqual(off, [{ start: 5, end: 10, bold: false }]);
  // Cursiva en nodo cursiva: quitarla da `italic: false`.
  assert.deepEqual(toggleMark("ab", undefined, 0, 1, "italic", { bold: false, italic: true }), [{ start: 0, end: 1, italic: false }]);
  // Un rango que corta un emoji se amplía.
  assert.deepEqual(toggleMark(TEXT, undefined, 5, 6, "bold", NORMAL), [{ start: 5, end: 7, bold: true }]);
});

test("enlaces por rango y segmentos para pintar", () => {
  const runs = setLink("Ver más aquí", [{ start: 0, end: 3, bold: true }], 8, 12, "https://jav.design");
  assert.deepEqual(runs, [{ start: 0, end: 3, bold: true }, { start: 8, end: 12, href: "https://jav.design" }]);
  assert.equal(linkAt("Ver más aquí", runs, 8, 12), "https://jav.design");
  assert.equal(linkAt("Ver más aquí", runs, 0, 12), null);
  assert.deepEqual(textSegments("Ver más aquí", runs), [{ text: "Ver", bold: true }, { text: " más " }, { text: "aquí", href: "https://jav.design" }]);
  assert.equal(setLink("Ver más aquí", runs, 8, 12, null)?.length, 1);
});

const doc = (): JavDocument => {
  const d = blankDocument("Runs");
  d.pages[0]!.children = [
    { id: "t", type: "text", text: "Hola mundo", textRuns: [{ start: 5, end: 10, bold: true }] },
    { id: "card", type: "frame", reusable: true, children: [{ id: "card-title", type: "text", text: "Precio bajo", textRuns: [{ start: 0, end: 6, italic: true }] }] },
    { id: "inst", type: "instance", ref: "card" },
  ];
  return validateDocument(d);
};

test("update de texto remapea los tramos en el mismo lote; tramos explícitos inválidos fallan entero", () => {
  const d = doc();
  // «gran » entra tras un espacio sin marcas: queda normal y «mundo» conserva la negrita desplazada.
  const r = applyOps(d, [{ op: "update", id: "t", props: { text: "Hola gran mundo" } }]);
  assert.deepEqual(r.doc.pages[0]!.children[0]!.textRuns, [{ start: 10, end: 15, bold: true }]);
  const inside = applyOps(d, [{ op: "update", id: "t", props: { text: "Hola mun-do" } }]);
  assert.deepEqual(inside.doc.pages[0]!.children[0]!.textRuns, [{ start: 5, end: 11, bold: true }]);
  assert.throws(() => applyOps(d, [{ op: "update", id: "t", props: { text: "Hi", textRuns: [{ start: 0, end: 5, bold: true }] } }]), /final del texto/);
  // El documento de entrada no cambia (todo o nada).
  assert.equal(d.pages[0]!.children[0]!.text, "Hola mundo");
  // Borrar todo el texto deja de guardar tramos.
  assert.equal(applyOps(d, [{ op: "update", id: "t", props: { text: "" } }]).doc.pages[0]!.children[0]!.textRuns, undefined);
});

test("guarda de edición concurrente con expectedTextRuns", () => {
  const d = doc();
  const key = textRunsKey("Hola mundo", [{ start: 5, end: 10, bold: true }]);
  assert.doesNotThrow(() => applyOps(d, [{ op: "update", id: "t", expectedTextRuns: key, props: { text: "Hola mundo!", textRuns: [{ start: 5, end: 11, bold: true }] } }]));
  assert.throws(() => applyOps(d, [{ op: "update", id: "t", expectedTextRuns: textRunsKey("Otro", undefined), props: { text: "x" } }]), /cambió mientras lo editabas/);
});

test("overrides y props de texto: una sola regla de remapeo; runs en override exigen su text", () => {
  const d = doc();
  const same = applyOps(d, [{ op: "update", id: "inst/card-title", props: { text: "Precio bajo" } }]).doc;
  const inst = same.pages[0]!.children[2]!;
  assert.deepEqual(expandInstance(same, inst)?.children?.[0]?.textRuns, [{ start: 0, end: 6, italic: true }]);
  const other = applyOps(d, [{ op: "update", id: "inst/card-title", props: { text: "Precios bajos" } }]).doc;
  assert.deepEqual(expandInstance(other, other.pages[0]!.children[2]!)?.children?.[0]?.textRuns, [{ start: 0, end: 13, italic: true }]);
  // (lo que cambia empieza tras «Precio», en cursiva: la parte nueva hereda esa cursiva)
  assert.throws(() => applyOps(d, [{ op: "update", id: "inst/card-title", props: { textRuns: [{ start: 0, end: 2, bold: true }] } }]), /necesita su propio text/);
  const own = applyOps(d, [{ op: "update", id: "inst/card-title", props: { text: "Oferta", textRuns: [{ start: 0, end: 6, bold: true }] } }]).doc;
  assert.deepEqual(expandInstance(own, own.pages[0]!.children[2]!)?.children?.[0]?.textRuns, [{ start: 0, end: 6, bold: true }]);
  // `[]` en un override = sin formato frente al del componente; en un nodo se omite.
  const bare = applyOps(d, [{ op: "update", id: "inst/card-title", props: { text: "Precio bajo", textRuns: [] } }]).doc;
  assert.equal(expandInstance(bare, bare.pages[0]!.children[2]!)?.children?.[0]?.textRuns, undefined);
  assert.throws(() => parseNodeInput({ type: "text", text: "a", textRuns: [] }), /omite el campo/);
  // Editar después solo el texto del override remapea sus propios tramos.
  const edited = applyOps(own, [{ op: "update", id: "inst/card-title", props: { text: "Oferta!" } }]).doc;
  assert.deepEqual(edited.pages[0]!.children[2]!.overrides?.["card-title"]?.textRuns, [{ start: 0, end: 7, bold: true }]);
});

test("duplicar y pegar del portapapeles copian texto, tramos y overrides con formato", () => {
  const r = applyOps(doc(), [{ op: "duplicate", id: "t", as: "copia" }]);
  const copy = r.doc.pages[0]!.children[1]!;
  assert.deepEqual(copy.textRuns, [{ start: 5, end: 10, bold: true }]);
  const withOwn = applyOps(doc(), [{ op: "update", id: "inst/card-title", props: { text: "Oferta", textRuns: [{ start: 0, end: 6, bold: true }] } }]).doc;
  const nodes = [structuredClone(withOwn.pages[0]!.children[0]!), structuredClone(withOwn.pages[0]!.children[2]!)];
  const out = applyOps(withOwn, pasteOps(withOwn, { kind: CLIPBOARD_MARK, nodes, bounds: {} } as never, null)).doc;
  const [text, inst] = out.pages[0]!.children.slice(-2);
  assert.deepEqual(text!.textRuns, [{ start: 5, end: 10, bold: true }]);
  assert.deepEqual(expandInstance(out, inst!)?.children?.[0]?.textRuns, [{ start: 0, end: 6, bold: true }]);
});

test("un documento plano abre y se repara sin cambios; tramos incoherentes guardados se descartan al reparar", () => {
  const plain = blankDocument("Plano");
  plain.pages[0]!.children = [{ id: "p", type: "text", text: "Sin formato" }];
  const before = JSON.stringify(plain);
  assert.deepEqual(repairDocument(structuredClone(plain)), []);
  assert.equal(JSON.stringify(validateDocument(structuredClone(plain))), before);
  const broken = blankDocument("Roto") as JavDocument;
  broken.pages[0]!.children = [{ id: "b", type: "text", text: "ab", textRuns: [{ start: 0, end: 9, bold: true }] }];
  assert.throws(() => validateDocument(structuredClone(broken)));
  const repaired = structuredClone(broken);
  assert.deepEqual(repairDocument(repaired), ["b.textRuns"]);
  assert.equal(validateDocument(repaired).pages[0]!.children[0]!.textRuns, undefined);
});

test("validateDocument rechaza un override guardado con tramos sin su texto o incoherentes; repair los quita", () => {
  const bad = doc();
  bad.pages[0]!.children[2]!.overrides = { "card-title": { textRuns: [{ start: 0, end: 2, bold: true }] } };
  assert.throws(() => validateDocument(structuredClone(bad)), /necesita su propio text/);
  const far = doc();
  far.pages[0]!.children[2]!.overrides = { "card-title": { text: "ab", textRuns: [{ start: 0, end: 9, bold: true }] } };
  assert.throws(() => validateDocument(structuredClone(far)), /final del texto/);
  const repaired = structuredClone(bad);
  assert.deepEqual(repairDocument(repaired), ["inst/card-title.textRuns"]);
  assert.equal(validateDocument(repaired).pages[0]!.children[2]!.overrides, undefined);
});

test("cambiar una propiedad de texto tras un override con formato lo quita entero en el mismo lote", () => {
  const d = doc();
  const card = d.pages[0]!.children[1]!;
  card.componentProps = [{ id: "label", name: "Etiqueta", type: "text", default: "Precio bajo" }];
  card.children![0]!.bind = { text: "label" };
  const rich = applyOps(validateDocument(d), [{ op: "update", id: "inst/card-title", props: { text: "Oferta", textRuns: [{ start: 0, end: 6, bold: true }] } }]).doc;
  const r = applyOps(rich, [{ op: "setInstance", id: "inst", props: { label: "Precio rebajado" } }]);
  const inst = r.doc.pages[0]!.children[2]!;
  assert.equal(inst.overrides?.["card-title"], undefined);
  // La prop manda y las marcas del componente se remapean con la regla única.
  assert.deepEqual(expandInstance(r.doc, inst)?.children?.[0]?.textRuns, [{ start: 0, end: 6, italic: true }]);
});

test("el tope de 256 tramos vale para el texto resuelto: texto, propiedad y override rechazan el lote entero", () => {
  const text = "ab".repeat(256);
  const runs: TextRun[] = Array.from({ length: 256 }, (_, i) => (i === 255 ? { start: 510, end: 512, bold: true, href: "https://a.b" } : { start: i * 2, end: i * 2 + 1, bold: true }));
  // La regla no cambia en el tope: escribir al final del enlace no lo extiende (257 tramos).
  assert.equal(remapRuns(text, runs, `${text}!`)?.length, 257);
  assert.deepEqual(remapRuns(text, runs, `${text}!`)?.at(-1), { start: 512, end: 513, bold: true });
  const d = blankDocument("Tope");
  d.pages[0]!.children = [
    { id: "big", type: "text", text, textRuns: runs },
    { id: "c", type: "frame", reusable: true, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: text }], children: [{ id: "c-t", type: "text", text, textRuns: runs, bind: { text: "label" } }] },
    { id: "i", type: "instance", ref: "c" },
  ];
  const ok = validateDocument(d);
  assert.throws(() => applyOps(ok, [{ op: "update", id: "big", props: { text: `${text}!` } }]), /máximo 256 tramos/);
  assert.throws(() => applyOps(ok, [{ op: "setInstance", id: "i", props: { label: `${text}!` } }]), /máximo 256 tramos en el texto resuelto/);
  assert.throws(() => applyOps(ok, [{ op: "update", id: "i/c-t", props: { text: `${text}?` } }]), /máximo 256 tramos en el texto resuelto/);
  // Todo o nada: el documento de entrada no cambia.
  assert.equal(ok.pages[0]!.children[2]!.propValues, undefined);
  // Guardado por otra vía: la validación lo rechaza y la reparación devuelve la instancia al texto del componente.
  const stored = structuredClone(ok);
  stored.pages[0]!.children[2]!.propValues = { label: `${text}!` };
  assert.throws(() => validateDocument(structuredClone(stored)), /texto resuelto/);
  const repaired = structuredClone(stored);
  // La reparación conserva el texto y la propiedad: solo quita el formato de esa capa, y lo dice.
  assert.deepEqual(repairDocument(repaired), ["i/c-t.textRuns"]);
  const fixed = validateDocument(repaired);
  const inst = fixed.pages[0]!.children[2]!;
  assert.deepEqual(inst.propValues, { label: `${text}!` });
  assert.deepEqual(inst.overrides, { "c-t": { text: `${text}!`, textRuns: [] } });
  assert.equal(expandInstance(fixed, inst)?.children?.[0]?.text, `${text}!`);
});

test("reparar el tope: el origen puede ser el valor por defecto de la propiedad o una instancia anidada", () => {
  const text = "ab".repeat(256);
  const runs: TextRun[] = Array.from({ length: 256 }, (_, i) => (i === 255 ? { start: 510, end: 512, bold: true, href: "https://a.b" } : { start: i * 2, end: i * 2 + 1, bold: true }));
  const d = blankDocument("Origen") as JavDocument;
  d.pages[0]!.children = [
    // El defecto de la propiedad difiere del texto de la capa: cualquier instancia sin valor resuelve 257.
    { id: "c", type: "frame", reusable: true, componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: `${text}!` }], children: [{ id: "c-t", type: "text", text, textRuns: runs, bind: { text: "label" } }] },
    { id: "plain", type: "instance", ref: "c" },
    // Un componente que anida una instancia de «c» y una instancia de ese componente.
    { id: "outer", type: "frame", reusable: true, children: [{ id: "nested", type: "instance", ref: "c" }] },
    { id: "o", type: "instance", ref: "outer" },
  ];
  // Contenido independiente de la instancia que no debe perderse al reparar.
  (d.pages[0]!.children[0]!.componentProps as unknown[]).push({ id: "note", name: "Nota", type: "text", default: "x" });
  d.pages[0]!.children[0]!.children!.push({ id: "other-t", type: "text", text: "otro" });
  d.pages[0]!.children[1]!.propValues = { note: "KEEP THIS" };
  d.pages[0]!.children[1]!.overrides = { "other-t": { text: "KEEP OVERRIDE" } };
  assert.throws(() => validateDocument(structuredClone(d)), /texto resuelto/);
  const repaired = structuredClone(d);
  const notes = repairDocument(repaired);
  assert.deepEqual(repaired.pages[0]!.children[1]!.propValues, { note: "KEEP THIS" });
  assert.equal(repaired.pages[0]!.children[1]!.overrides?.["other-t"]?.text, "KEEP OVERRIDE");
  assert.ok(notes.includes("plain/c-t.textRuns") && notes.includes("nested/c-t.textRuns"), notes.join(", "));
  const fixed = validateDocument(repaired);
  // Texto visible intacto en la instancia directa y en la anidada a través de «o».
  const plain = fixed.pages[0]!.children[1]!;
  assert.equal(expandInstance(fixed, plain)?.children?.[0]?.text, `${text}!`);
  const o = expandInstance(fixed, fixed.pages[0]!.children[3]!)!;
  let nestedText = "";
  walk([o], (n) => { if (n.type === "text" && n.id.endsWith("/c-t")) nestedText = n.text ?? ""; });
  assert.equal(nestedText, `${text}!`);
});
