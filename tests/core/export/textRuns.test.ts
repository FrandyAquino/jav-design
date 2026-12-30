import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { buildReactPackage } from "../../../src/core/export/reactPackage.ts";
import { parsePptxScene } from "../../../src/core/export/pptxScene.ts";
import { prepareShareDocument, validateShareHtml } from "../../../src/core/export/shareHtml.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** U9: el formato por tramos sale en HTML, React, paquete y PPTX con la misma representación que el lienzo. */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-12-29T00:00:00.000Z";
  return validateDocument({ format: "jav", version: 2, name: "Tramos", variables: {}, pages: [{ id: "p1", name: "Página", children }], meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now } });
}
const RUNS = [{ start: 0, end: 4, bold: true }, { start: 5, end: 7, italic: true }, { start: 8, end: 11, href: "https://jav.design" }];
const screen = (extra: Partial<JavNode> = {}): JavNode => ({ id: "screen", type: "frame", width: 400, height: 200, layout: "vertical", children: [{ id: "t", type: "text", text: "Hola 😀 ver más", textRuns: RUNS, ...extra }] });

test("HTML: strong/em/a con estilos explícitos y texto escapado; sin tramos, igual que antes", () => {
  const html = exportHtml(docWith([screen()]));
  assert.match(html, /<strong style="font-weight:700">Hola<\/strong> <em style="font-style:italic">😀<\/em> <a href="https:\/\/jav\.design" target="_blank" rel="noopener noreferrer" style="color:inherit;text-decoration-line:underline">ver<\/a> más/);
  const plain = exportHtml(docWith([{ id: "screen", type: "frame", width: 400, height: 200, children: [{ id: "t", type: "text", text: "<b>Hola</b>" }] }]));
  assert.match(plain, />&lt;b&gt;Hola&lt;\/b&gt;</);
  assert.doesNotMatch(plain, /<strong|<em/);
});

test("quitar la marca del nodo: tramo bold:false / italic:false dentro de un nodo en negrita y cursiva", () => {
  const html = exportHtml(docWith([screen({ fontWeight: 700, fontStyle: "italic", textRuns: [{ start: 0, end: 4, bold: false, italic: false }] })]));
  assert.match(html, /<span style="font-weight:400"><span style="font-style:normal">Hola<\/span><\/span>/);
});

test("enlace de tramo dentro de un enlace del nodo: sin <a> anidado, con aviso", () => {
  const html = exportHtml(docWith([screen({ href: "https://otro.example" })]));
  assert.equal((html.match(/<a /g) ?? []).length, 1);
  assert.match(html, /enlace de un tramo omitido/);
  assert.match(html, /<span style="text-decoration-line:underline">ver<\/span>/);
  const { tsx, warnings } = exportReact(docWith([screen({ href: "https://otro.example" })]), "screen");
  assert.equal((tsx.match(/<a /g) ?? []).length, 1);
  assert.ok(warnings.some((w) => /Enlace de un tramo omitido/.test(w)));
});

test("React: mismas etiquetas con clases de Tailwind", () => {
  const { tsx } = exportReact(docWith([screen()]), "screen");
  assert.match(tsx, /<strong className="font-bold">Hola<\/strong>\{" "\}<em className="italic">😀<\/em>\{" "\}<a href="https:\/\/jav\.design" target="_blank" rel="noopener noreferrer" className="underline text-inherit">ver<\/a>\{" más"\}/);
});

const component = (): JavNode[] => [
  { id: "card", type: "frame", name: "Card", reusable: true, width: 200, height: 80, layout: "vertical", children: [{ id: "card-title", type: "text", text: "Precio bajo", textRuns: [{ start: 0, end: 6, italic: true }] }] },
];

test("React: la función conserva el formato del texto por defecto; una instancia con otro texto con formato se expande", () => {
  const doc = docWith([...component(), { id: "screen", type: "frame", width: 400, height: 300, layout: "vertical", children: [
    { id: "same", type: "instance", ref: "card" },
    { id: "other", type: "instance", ref: "card", overrides: { "card-title": { text: "Precios bajos" } } },
    { id: "own", type: "instance", ref: "card", overrides: { "card-title": { text: "Oferta", textRuns: [{ start: 0, end: 6, bold: true }] } } },
  ] }]);
  const { tsx, warnings } = exportReact(doc, "screen");
  // Función: formato del texto por defecto y valor nuevo sin formato (con aviso honesto).
  assert.match(tsx, /\{title === "Precio bajo" \? <span><em className="italic">Precio<\/em>\{" bajo"\}<\/span> : title\}/);
  assert.ok(warnings.some((w) => /valor nuevo de la prop en tiempo de ejecución se pinta sin formato/.test(w)));
  // Mismo texto = llamada sin prop; otro texto con formato remapeado y texto con sus propios tramos = en línea.
  assert.match(tsx, /<Card className=/);
  assert.match(tsx, /<em className="italic">Precios bajos<\/em>/);
  assert.match(tsx, /<strong className="font-bold">Oferta<\/strong>/);
});

test("React: una propiedad de texto con valor distinto del predeterminado conserva su formato remapeado", () => {
  const comps = component();
  comps[0]!.componentProps = [{ id: "label", name: "Etiqueta", type: "text", default: "Precio bajo" }];
  comps[0]!.children![0]!.bind = { text: "label" };
  const doc = docWith([...comps, { id: "screen", type: "frame", width: 400, height: 300, layout: "vertical", children: [
    { id: "def", type: "instance", ref: "card" },
    { id: "val", type: "instance", ref: "card", propValues: { label: "Precio rebajado" } },
  ] }]);
  const { tsx } = exportReact(doc, "screen");
  assert.match(tsx, /\{label === "Precio bajo" \? <span><em className="italic">Precio<\/em>\{" bajo"\}<\/span> : label\}/);
  assert.match(tsx, /<em className="italic">Precio<\/em>\{" rebajado"\}/);
  assert.doesNotMatch(tsx, /label="Precio rebajado"/);
});

test("paquete React: los enlaces se quitan (límite existente) y negrita/cursiva y el subrayado del enlace se conservan", () => {
  const pkg = buildReactPackage(docWith([screen()]), "screen", { docId: "d", revision: "1" });
  const files = pkg.files.map((f) => (typeof f.data === "string" ? f.data : "")).join("\n");
  assert.doesNotMatch(files, /jav\.design/);
  assert.doesNotMatch(files, /<a |href=/);
  assert.match(files, /<span className="underline">ver<\/span>/);
  assert.match(files, /<strong className="font-bold">Hola<\/strong>/);
  assert.match(files, /<em className="italic">😀<\/em>/);
});

test("compartir: el HTML con tramos pasa la validación de etiquetas", () => {
  const html = exportHtml(docWith([screen()]));
  const body = html.slice(html.indexOf("<body"), html.lastIndexOf("</body>") + 7);
  const problems = validateShareHtml(`<!doctype html><html><head><meta charset="utf-8"><title>x</title></head>${body.replace(/ target="_blank"/g, "")}</html>`).problems;
  assert.ok(!problems.some((p) => /etiqueta no permitida: (em|strong)/.test(p)), problems.join("; "));
});

test("PPTX: trozos con formato absoluto; deben coincidir con el texto", () => {
  const base = { docId: "d", pageId: "p", revision: "1", documentHash: "a".repeat(64), warnings: [] };
  const box = { name: "t", x: 0, y: 0, width: 100, height: 20, rotation: 0, opacity: 1, fontFace: "Inter", fontSize: 16, color: "000000", bold: false, italic: false, align: "left" as const };
  const parts = [{ text: "Hola ", bold: true, italic: false, underline: false }, { text: "mundo", bold: false, italic: true, underline: true }];
  const scene = parsePptxScene({ ...base, slides: [{ id: "s", name: "S", width: 100, height: 100, objects: [{ ...box, kind: "text", text: "Hola mundo", parts }] }] });
  assert.deepEqual((scene.slides[0]!.objects[0] as { parts?: unknown }).parts, parts);
  assert.throws(() => parsePptxScene({ ...base, slides: [{ id: "s", name: "S", width: 100, height: 100, objects: [{ ...box, kind: "text", text: "Otro", parts }] }] }), /no coinciden/);
});

test("alineación vertical: un único contenedor en línea dentro de la caja flex (HTML y React)", () => {
  const doc = docWith([{ id: "screen", type: "frame", width: 400, height: 200, children: [{ id: "t", type: "text", width: 300, height: 100, verticalAlign: "middle", text: "Hola mundo", textRuns: [{ start: 0, end: 4, bold: true }] }] }]);
  const html = exportHtml(doc);
  assert.match(html, /display:flex;flex-direction:column;justify-content:center"[^>]*><span><strong style="font-weight:700">Hola<\/strong> mundo<\/span><\/div>/);
  const { tsx } = exportReact(doc, "screen");
  assert.match(tsx, /flex flex-col justify-center"><span><strong className="font-bold">Hola<\/strong>\{" mundo"\}<\/span><\/p>/);
});

test("React y paquete: una instancia cuyo texto coincide con la capa pero no con el defecto de la prop conserva sus marcas", () => {
  const doc = docWith([
    { id: "card", type: "frame", name: "Card", reusable: true, width: 200, height: 80, layout: "vertical", componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "ab more" }], children: [{ id: "card-t", type: "text", text: "ab", bind: { text: "label" }, textRuns: [{ start: 0, end: 1, bold: true }] }] },
    { id: "screen", type: "frame", width: 400, height: 300, layout: "vertical", children: [{ id: "i", type: "instance", ref: "card", overrides: { "card-t": { text: "ab" } } }] },
  ]);
  const { tsx } = exportReact(doc, "screen");
  assert.doesNotMatch(tsx, /<Card label="ab"/);
  assert.match(tsx, /<span><strong className="font-bold">a<\/strong>b<\/span>/);
  const pkg = buildReactPackage(doc, "screen", { docId: "d", revision: "1" });
  const files = pkg.files.map((f) => (typeof f.data === "string" ? f.data : "")).join("\n");
  assert.match(files, /<span><strong className="font-bold">a<\/strong>b<\/span>/);
  assert.match(exportHtml(doc), /<span><strong style="font-weight:700">a<\/strong>b<\/span>/);
});

test("React: composición prop + override + componente usa la instancia resuelta (props y luego overrides)", () => {
  const comp = (): JavNode => ({ id: "card", type: "frame", name: "Card", reusable: true, width: 200, height: 80, layout: "vertical", componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "ab" }], children: [{ id: "card-t", type: "text", text: "ab", bind: { text: "label" }, textRuns: [{ start: 0, end: 1, bold: true }] }] });
  const doc = docWith([comp(), { id: "screen", type: "frame", width: 400, height: 300, layout: "vertical", children: [
    // Prop «xb» y luego override «ab»: el resolvedor común da «ab» sin formato (remapeo desde «xb»).
    { id: "mix", type: "instance", ref: "card", propValues: { label: "xb" }, overrides: { "card-t": { text: "ab" } } },
    // Solo la prop por defecto: la llamada pinta lo mismo que el lienzo.
    { id: "plain", type: "instance", ref: "card" },
  ] }]);
  const { tsx } = exportReact(doc, "screen");
  const screenFn = tsx.slice(tsx.indexOf("export function Screen"));
  // La instancia mezclada no se llama (la función pondría «a» en negrita) y sale en línea sin formato.
  assert.equal((screenFn.match(/<Card /g) ?? []).length, 1);
  assert.match(screenFn, /<p [^>]*>ab<\/p>/);
  assert.match(exportHtml(doc), /<p [^>]*>ab<\/p>|>ab<\/div>/);
});

test("React y paquete: override de solo texto distinto del defecto conserva las marcas resueltas (no llamada plana)", () => {
  const build = (text: string) => docWith([
    { id: "card", type: "frame", name: "Card", reusable: true, width: 200, height: 80, layout: "vertical", componentProps: [{ id: "label", name: "Etiqueta", type: "text", default: "ab" }], children: [{ id: "card-t", type: "text", text: "ab", bind: { text: "label" }, textRuns: [{ start: 0, end: 1, bold: true }] }] },
    { id: "screen", type: "frame", width: 400, height: 300, layout: "vertical", children: [{ id: "i", type: "instance", ref: "card", overrides: { "card-t": { text } } }] },
  ]);
  // «a»: se borra la «b» y queda la «a» en negrita (lienzo y HTML); la llamada la pintaría plana → en línea.
  const a = build("a");
  assert.match(exportHtml(a), /<span><strong style="font-weight:700">a<\/strong><\/span><\/div>\n {6}<\/div>/);
  const ra = exportReact(a, "screen").tsx;
  assert.doesNotMatch(ra.slice(ra.indexOf("export function Screen")), /<Card /);
  assert.match(ra.slice(ra.indexOf("export function Screen")), /<span><strong className="font-bold">a<\/strong><\/span>/);
  const files = buildReactPackage(a, "screen", { docId: "d", revision: "1" }).files.map((f) => (typeof f.data === "string" ? f.data : "")).join("\n");
  assert.match(files.slice(files.indexOf("export function Screen")), /<span><strong className="font-bold">a<\/strong><\/span>/);
  // «b»: la «b» común conserva sus marcas (sin formato); la llamada pinta lo mismo, así que sigue siendo llamada.
  const rb = exportReact(build("b"), "screen").tsx;
  assert.match(rb.slice(rb.indexOf("export function Screen")), /<Card label="b"/);
});

test("compartir: un enlace de tramo a este equipo pierde el destino pero conserva el subrayado; los externos siguen", () => {
  const doc = docWith([{ id: "screen", type: "frame", width: 400, height: 200, children: [{ id: "t", type: "text", text: "Ver guía y web", textRuns: [{ start: 4, end: 8, href: "/guide" }, { start: 11, end: 14, href: "https://jav.design" }] }] }]);
  const prepared = prepareShareDocument(doc);
  const html = exportHtml(prepared);
  assert.doesNotMatch(html, /\/guide|href="#"/);
  assert.match(html, /<span style="text-decoration-line:underline">guía<\/span>/);
  assert.match(html, /<a href="https:\/\/jav\.design"[^>]*>web<\/a>/);
  // El documento original no cambia.
  assert.equal(doc.pages[0]!.children[0]!.children![0]!.textRuns![0]!.href, "/guide");
});
