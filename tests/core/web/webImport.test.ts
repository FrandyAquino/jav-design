import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { MAX_CREATED_PER_BATCH } from "../../../src/core/operations/limits.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import {
  MAX_WEB_CREATED, MAX_WEB_OUTPUT_DEPTH, MAX_WEB_WARNINGS, WEB_WARNINGS, webImportOp, webTreeToNode, type WebImageRef,
} from "../../../src/core/web/webImport.ts";
import { parseWebTree, WEB_LIMITS, WebTreeError, type WebTree } from "../../../src/core/web/webTree.ts";
import { resolveAttachmentSources, type AttachmentSource } from "../../../src/server/storage/attachments.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures/web");
const fixture = (name: string) => parseWebTree(readFileSync(join(FIXTURES, name), "utf8"));
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48"><title>CANARIO alt</title><path id="CANARIO-path" d="M0 0 L48 0 L48 48 Z" fill="#111111"/></svg>';
const basicImages = (): Map<number, WebImageRef> => new Map<number, WebImageRef>([[0, { src: PNG, width: 640, height: 400 }], [2, { svg: ICON_SVG }]]);

const FONT = { families: ["Inter"], size: 16, weight: 400, italic: false, lineHeight: null, letterSpacing: 0, color: "rgb(0, 0, 0)", align: "left", transform: "none", decoration: "none" };
const textNode = (x: number, y: number, t = "Hola") => ({ k: "text", tag: "p", box: { x, y, w: 100, h: 20 }, text: t, font: FONT, mixed: false });
const painted = (x: number, y: number, w: number, h: number, children: unknown[] = [], tag = "div") => ({ k: "box", tag, box: { x, y, w, h }, style: { bg: "rgb(240, 240, 240)" }, children });
const treeOf = (children: unknown[], extra: Record<string, unknown> = {}): WebTree =>
  parseWebTree({
    v: 1,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h: 1000, measuredH: 1000, bg: "rgb(255, 255, 255)" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1000 }, style: {}, children },
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
    ...extra,
  });
const opts = (images: Map<number, WebImageRef> = new Map()) => ({ name: "localhost · Escritorio 1440", images });

function* walk(n: NodeInput): Generator<NodeInput> {
  yield n;
  for (const c of n.children ?? []) yield* walk(c);
}
const all = (n: NodeInput) => [...walk(n)];
function* walkJav(n: JavNode): Generator<JavNode> {
  yield n;
  for (const c of n.children ?? []) yield* walkJav(c);
}
const named = (root: NodeInput, name: string) => all(root).filter((n) => n.name === name);
/** Aplica el insert en un documento en blanco (zod + safe.ts + normalización). */
const apply = (op: Op) => {
  const result = applyOps(blankDocument("Prueba"), [op]);
  return { result, frame: result.doc.pages[0]!.children[0]! };
};
/** S9 sobre el JSON entero del resultado. */
function assertNoExecutables(value: unknown) {
  const json = JSON.stringify(value);
  assert.doesNotMatch(json, /"href"/);
  assert.doesNotMatch(json, /"src":"https?:/);
  assert.doesNotMatch(json, /data:image\/svg\+xml/i);
  assert.doesNotMatch(json, /<script|<div|onclick|javascript:|foreignObject/i);
}
/** Ningún nombre de capa sale de la página. */
function assertCatalogNames(root: NodeInput, rootName: string) {
  const allowed = new Set([
    rootName, "Cabecera", "Navegación", "Principal", "Pie", "Sección", "Artículo", "Lateral", "Formulario", "Botón", "Enlace", "Lista",
    "Elemento de lista", "Título", "Imagen", "Campo", "SVG", "Imagen no disponible", "Iframe", "Vídeo", "Lienzo", "Contenido incrustado",
  ]);
  for (const n of all(root)) if (n.name !== undefined) assert.ok(allowed.has(n.name), `nombre fuera de catálogo: ${n.name}`);
  for (const n of all(root)) if (n.type === "text") assert.equal(n.name, undefined);
}

test("basic.json: frame raíz con el tamaño del viewport, fondo de página y recorte", () => {
  const { node, stats } = webTreeToNode(fixture("basic.json"), { ...opts(basicImages()), x: 120, y: 0 });
  assert.equal(node.type, "frame");
  assert.equal(node.name, "localhost · Escritorio 1440");
  assert.deepEqual([node.x, node.y, node.width, node.height], [120, 0, 1440, 1400]);
  assert.equal(node.fill, "#ffffff");
  assert.equal(node.clip, true);
  assert.equal(stats.nodes, all(node).length);
  assert.ok(stats.texts >= 7 && stats.images === 1 && stats.svgs === 3 && stats.placeholders === 1, JSON.stringify(stats));
  // El body tenía el mismo fondo que la página: se aplana, sin un frame duplicado encima.
  assert.equal(node.children![0]!.name, "Cabecera");
});

test("aplanado de cajas sin pintura y coordenadas relativas al padre con pintura", () => {
  const { node } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  const header = named(node, "Cabecera")[0]!;
  assert.deepEqual([header.x, header.y, header.width, header.height], [0, 0, 1440, 80]);
  // div y nav no pintan: el texto «Precios» sube a la cabecera con (130, 30) de página → (130, 30) relativo.
  assert.equal(named(node, "Navegación").length, 0);
  const link = header.children!.find((c) => c.type === "text")!;
  assert.equal(link.text, "Precios");
  assert.deepEqual([link.x, link.y, link.width, link.height], [130, 30, "hug", "hug"]); // una línea: hug, sin salto
  // Tarjeta dentro de la sección: (40, 540) de página → (40, 40) relativo a la sección en y = 500.
  const section = named(node, "Sección")[0]!;
  assert.equal(section.y, 500);
  const card = section.children![0]!;
  assert.deepEqual([card.x, card.y], [40, 40]);
  const h3 = card.children!.find((c) => c.type === "text")!;
  assert.deepEqual([h3.x, h3.y], [24, 24]);
});

test("borde uniforme, por lados y discontinuo; radio, sombras, opacidad y recorte", () => {
  const { node } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  const header = named(node, "Cabecera")[0]!;
  assert.deepEqual(header.fill, "#0f172a");
  assert.deepEqual(header.stroke, { color: "#334155", width: 1, sides: ["bottom"], align: "inside" });
  const [card1, card2] = named(node, "Sección")[0]!.children!;
  assert.deepEqual(card1!.stroke, { color: "#e2e8f0", width: 1, align: "inside" });
  assert.equal(card1!.radius, 16);
  assert.deepEqual(card1!.shadow, [
    { x: 0, y: 4, blur: 12, color: "#0000001a" },
    { x: 0, y: 1, blur: 2, spread: -1, color: "#0000000f" },
  ]);
  assert.equal(card1!.opacity, 0.95);
  assert.equal(card1!.clip, true);
  assert.deepEqual(card2!.stroke, { color: "#2563eb", width: 2, align: "inside", style: "dashed" });
  assert.deepEqual(card2!.radius, [16, 4, 16, 4]);
  // Pie con oklch() → hex.
  assert.match(String(named(node, "Pie")[0]!.fill), /^#[0-9a-f]{6}$/);
});

test("degradado → color de reserva + aviso; texto con familia de Google, desconocida (Inter, sin el nombre) y mixed", () => {
  const { node, warnings } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  assert.equal(named(node, "Sección")[0]!.fill, "#f8fafc");
  const texts = all(node).filter((n) => n.type === "text");
  const h1 = texts.find((t) => t.text?.startsWith("CANARIO"))!;
  assert.equal(h1.fontFamily, "Roboto"); // «roboto» → nombre canónico
  assert.equal(h1.fontSize, 48);
  assert.equal(h1.fontWeight, 700);
  assert.equal(h1.lineHeight, 1.333);
  assert.equal(h1.letterSpacing, -1.2);
  assert.equal(h1.textAlign, "center");
  assert.equal(h1.textTransform, "uppercase");
  const p = texts.find((t) => t.text?.startsWith("Un párrafo"))!;
  assert.equal(p.fontFamily, "Inter");
  assert.equal(p.fontStyle, "italic");
  assert.equal(p.textDecoration, "underline");
  assert.equal(p.textAlign, undefined); // justify → left (por defecto)
  assert.equal(p.color, "#0f172acc");
  assert.equal(p.lineHeight, undefined); // normal
  const foot = texts.find((t) => t.text === "© 2026")!;
  assert.equal(foot.fontFamily, "Lato");
  assert.equal(foot.textAlign, "right");
  assert.ok(warnings.includes(WEB_WARNINGS.fonts(1)));
  assert.ok(warnings.includes(WEB_WARNINGS.gradients(1)));
  assert.ok(warnings.includes(WEB_WARNINGS.mixed(1)));
  assert.ok(warnings.includes(WEB_WARNINGS.pseudo(3)));
  for (const w of warnings) assert.doesNotMatch(w, /CANARIO|Inventada|Roboto|ejemplo/);
});

test("imágenes: con adjunto, sin adjunto (rect gris), { svg } → frame de vectores; nunca http ni SVG como src", () => {
  const { node, warnings } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  const img = all(node).find((n) => n.type === "image")!;
  assert.deepEqual([img.name, img.src, img.fit, img.x, img.y, img.width, img.height, img.radius], ["Imagen", PNG, "cover", 40, 260, 320, 200, 12]);
  const gray = named(node, "Imagen no disponible");
  assert.equal(gray.length, 1);
  assert.deepEqual([gray[0]!.type, gray[0]!.fill, gray[0]!.x], ["rect", "#e5e7eb", 380]);
  const icon = named(node, "SVG").find((n) => n.x === 720)!;
  assert.equal(icon.type, "frame");
  assert.equal(icon.clip, true);
  assert.ok(icon.children!.some((c) => c.type === "path"));
  assert.ok(warnings.includes(WEB_WARNINGS.images(1)));

  // Un `src` remoto o SVG en el mapa se trata como no disponible (S9).
  const hostile = new Map<number, WebImageRef>([
    [0, { src: "https://ejemplo.com/foto.png", width: 1, height: 1 }],
    [1, { src: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=", width: 1, height: 1 }],
    [2, { src: "attachment:../../etc/passwd", width: 1, height: 1 }],
  ]);
  const bad = webTreeToNode(fixture("basic.json"), opts(hostile));
  assert.equal(all(bad.node).filter((n) => n.type === "image").length, 0);
  assert.equal(named(bad.node, "Imagen no disponible").length, 3);
  assert.ok(bad.warnings.includes(WEB_WARNINGS.images(3)));
  // `attachment:<id>` del servidor sí vale.
  const att = webTreeToNode(fixture("basic.json"), opts(new Map([[0, { src: `attachment:${"a".repeat(32)}`, width: 1, height: 1 }]])));
  assert.equal(all(att.node).find((n) => n.type === "image")!.src, `attachment:${"a".repeat(32)}`);
});

test("SVG en línea: escalado a su caja, sin nombres de la página y sin nada ejecutable", () => {
  const { node } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  const logo = named(node, "SVG").find((n) => n.x === 40)!;
  assert.deepEqual([logo.width, logo.height], [40, 40]);
  const rect = logo.children!.find((c) => c.type === "rect")!;
  // 24 → 40: rect de 20 en (2, 2) pasa a 33,33 en (3,33, 3,33).
  assert.deepEqual([rect.x, rect.y, rect.width, rect.height], [3.33, 3.33, 33.33, 33.33]);
  for (const n of all(logo).slice(1)) assert.equal(n.name, undefined);
  const hostileSvg = named(node, "SVG").find((n) => n.x === 920)!;
  assertNoExecutables(hostileSvg);
  assert.ok(all(hostileSvg).every((n) => n.type !== "text"));
});

test("placeholder y campos (contraseña enmascarada, placeholder en gris, botón)", () => {
  const { node } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  const iframe = named(node, "Iframe")[0]!;
  assert.equal(iframe.type, "rect");
  assert.equal(iframe.fill, "#e5e7eb");
  assert.deepEqual(iframe.stroke, { color: "#9ca3af", width: 1, align: "inside", style: "dashed" });
  const fields = named(node, "Campo");
  assert.equal(fields.length, 2);
  assert.equal(fields[0]!.children![0]!.text, "••••••••");
  assert.equal(fields[1]!.children![0]!.color, "#9ca3af");
  const button = named(node, "Botón")[0]!;
  assert.equal(button.fill, "#2563eb");
  assert.equal(button.justify, "center");
  assert.equal(button.children![0]!.text, "Empezar");
  assert.equal(button.children![0]!.color, "#ffffff");
});

test("nombres solo del catálogo; ninguno de la página (canario en textos, título, id y alt)", () => {
  const { node } = webTreeToNode(fixture("basic.json"), opts(basicImages()));
  assertCatalogNames(node, "localhost · Escritorio 1440");
  for (const n of all(node)) assert.doesNotMatch(n.name ?? "", /CANARIO/);
  // El nombre de la raíz se sanea (una línea, tope) y nunca queda vacío.
  assert.equal(webTreeToNode(fixture("basic.json"), { name: "a\nb\u0000c", images: new Map() }).node.name, "a b c");
  assert.equal(webTreeToNode(fixture("basic.json"), { name: "   ", images: new Map() }).node.name, "Web");
});

test("el insert pasa applyOps en un documento en blanco y no lleva href, http en src ni data:image/svg+xml", () => {
  const { op, warnings, stats } = webImportOp(fixture("basic.json"), opts(basicImages()), null);
  assert.equal(op.op, "insert");
  assert.equal((op as { as?: string }).as, "web");
  assert.equal((op as { parent?: unknown }).parent, null);
  const { result, frame } = apply(op);
  assert.equal(result.bindings.web, frame.id);
  assert.equal(frame.name, "localhost · Escritorio 1440");
  assert.equal([...walkJav(frame)].length, stats.nodes);
  assertNoExecutables(result.doc.pages[0]);
  assert.ok(warnings.length <= MAX_WEB_WARNINGS);
  // Dentro de un frame existente (parent por id).
  const doc = applyOps(blankDocument("P"), [{ op: "insert", node: { type: "frame", width: 10, height: 10 }, as: "p" }]);
  const parent = doc.bindings.p!;
  const nested = webImportOp(fixture("basic.json"), opts(basicImages()), parent);
  const after = applyOps(doc.doc, [nested.op]);
  assert.equal(after.doc.pages[0]!.children[0]!.children![0]!.id, after.bindings.web);
});

test("hostile.json también pasa applyOps sin nada ejecutable", () => {
  const { op } = webImportOp(fixture("hostile.json"), opts(), null);
  const { result } = apply(op);
  assertNoExecutables(result.doc.pages[0]);
  const text = [...walkJav(result.doc.pages[0]!.children[0]!)].find((n) => n.type === "text")!;
  assert.equal(text.text, "<img src=x onerror=alert(1)>"); // es contenido (texto plano), no HTML
  assert.equal(text.fontFamily, "Roboto");
});

test("corte a MAX_CREATED_PER_BATCH − 100 en orden de documento contando los SVG; nada a medias", () => {
  // 1400 textos + 40 SVG de 30 rectángulos (31 nodos cada uno) > 1900.
  const rects = Array.from({ length: 30 }, (_, i) => `<rect x="${i}" y="0" width="1" height="1" fill="#000"/>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="1">${rects}</svg>`;
  const svgs = Array.from({ length: 40 }, () => svg);
  const kids = [
    ...Array.from({ length: 40 }, (_, i) => ({ k: "svg", box: { x: 0, y: i, w: 30, h: 1 }, svg: i })),
    ...Array.from({ length: 1400 }, (_, i) => textNode(0, i)),
  ];
  const tree = treeOf(kids, { svgs });
  const { node, warnings, stats } = webTreeToNode(tree, opts());
  assert.ok(stats.nodes <= MAX_WEB_CREATED, `${stats.nodes}`);
  assert.equal(stats.nodes, all(node).length);
  assert.equal(stats.svgs, 40);
  assert.ok(stats.skipped > 0);
  assert.ok(warnings.includes(WEB_WARNINGS.nodes(stats.nodes)));
  // Cada SVG entra entero (31 nodos) o no entra.
  for (const s of named(node, "SVG")) assert.equal(s.children!.length, 30);
  const ys = node.children!.filter((c) => c.type === "text").map((c) => c.y as number);
  assert.deepEqual(ys, Array.from({ length: ys.length }, (_, i) => i)); // los primeros en orden
  const { result } = apply(webImportOp(tree, opts(), null).op);
  assert.ok([...walkJav(result.doc.pages[0]!.children[0]!)].length <= MAX_CREATED_PER_BATCH);
});

test("profundidad: 48 cajas pintadas con una imagen al fondo → ≤ 24 niveles y el adjunto se resuelve", async () => {
  let deepest: unknown = { k: "image", tag: "img", box: { x: 50, y: 50, w: 10, h: 10 }, style: {}, image: 0, fit: "cover" };
  for (let i = 0; i < 46; i++) deepest = painted(i, i, 500 - i, 500 - i, [deepest]);
  const tree = treeOf([deepest], { images: ["https://ejemplo.com/a.png"] });
  const id = "b".repeat(32);
  const { op } = webImportOp(tree, opts(new Map([[0, { src: `attachment:${id}`, width: 10, height: 10 }]])), null);
  let depth = 0;
  const measure = (n: NodeInput, d: number) => {
    depth = Math.max(depth, d);
    for (const c of n.children ?? []) measure(c, d + 1);
  };
  measure((op as { node: NodeInput }).node, 0);
  assert.ok(depth <= MAX_WEB_OUTPUT_DEPTH, `${depth}`);
  // Las cajas siguen todas (con pintura): las que no caben de hondo van al lado, no se pierden.
  assert.equal(all((op as { node: NodeInput }).node).filter((n) => n.type === "frame").length, 47);
  // El batch real resuelve `attachment:` recorriendo como mucho 64 niveles: debe llegar a la imagen.
  const store: AttachmentSource = {
    info: async (x: string) => (x === id ? ({ id, bytes: 100, type: "png" } as unknown as Awaited<ReturnType<AttachmentSource["info"]>>) : null),
    dataUri: async () => PNG,
  };
  const [resolved] = await resolveAttachmentSources([op], store);
  const { result } = apply(resolved!);
  const image = [...walkJav(result.doc.pages[0]!.children[0]!)].find((n) => n.type === "image")!;
  assert.equal(image.src, PNG);
});

test("elemento: frame del tamaño del elemento con sus hijos en (0, 0)", () => {
  const section = painted(100, 500, 390, 300, [textNode(120, 520)], "section");
  const tree = parseWebTree({
    v: 1,
    viewport: { w: 390, h: 844 },
    page: { w: 390, h: 2000, measuredH: 2000, bg: "rgb(250, 250, 250)" },
    root: section,
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
  const { node } = webTreeToNode(tree, { name: "x", images: new Map() });
  assert.deepEqual([node.width, node.height, node.fill], [390, 300, "#fafafa"]);
  const inner = node.children![0]!;
  assert.deepEqual([inner.name, inner.x, inner.y], ["Sección", 0, 0]);
  assert.deepEqual([inner.children![0]!.x, inner.children![0]!.y], [20, 20]);
  // Forzado como página entera, el mismo árbol usa el viewport.
  assert.equal(webTreeToNode(tree, { name: "x", images: new Map(), element: false }).node.width, 390);
});

test("alto de página: lo de debajo de 16 000 px no entra y se avisa con la altura medida", () => {
  const tree = treeOf([textNode(0, 10), textNode(0, 15_990), textNode(0, 16_500)], {
    page: { w: 1440, h: 30_000, measuredH: 30_000, bg: "rgb(255,255,255)" },
  });
  const { node, warnings, stats } = webTreeToNode(tree, opts());
  assert.equal(node.height, WEB_LIMITS.maxPageHeight);
  assert.equal(node.children!.length, 2);
  assert.equal(stats.skipped, 1);
  assert.equal(warnings[0], "La página medía 30 000 px de alto; se importaron los primeros 16 000.");
});

test("SVG que no se puede convertir → rectángulo gris con aviso; transformados y bloqueadas en el catálogo", () => {
  const tree = treeOf(
    [
      { k: "svg", box: { x: 0, y: 0, w: 10, h: 10 }, svg: 0 },
      { k: "box", tag: "div", box: { x: 0, y: 20, w: 10, h: 10 }, style: { bg: "red", transformed: true }, children: [] },
    ],
    { svgs: ["<svg><!DOCTYPE x></svg>"] },
  );
  const { node, warnings } = webTreeToNode(tree, { ...opts(), blocked: 7 });
  assert.equal(named(node, "Imagen no disponible").length, 1);
  assert.deepEqual(warnings, [WEB_WARNINGS.images(1), WEB_WARNINGS.transformed(1), WEB_WARNINGS.blocked(7)]);
  assert.equal(WEB_WARNINGS.blocked(1), "Se bloqueó 1 petición de la página (otros orígenes, conexiones o direcciones no permitidas).");
  assert.equal(WEB_WARNINGS.nodes(1500), "Se importaron 1 500 capas; el resto de la página no entró (máx. 1 500).");
});

test("como mucho 8 avisos", () => {
  const tree = treeOf(
    [
      { k: "image", tag: "img", box: { x: 0, y: 0, w: 10, h: 10 }, style: {}, image: 0, fit: "cover" },
      { k: "box", tag: "div", box: { x: 0, y: 0, w: 10, h: 10 }, style: { gradientStops: ["red", "blue"], transformed: true }, children: [] },
      { k: "placeholder", tag: "video", box: { x: 0, y: 0, w: 10, h: 10 } },
      { k: "text", tag: "p", box: { x: 0, y: 0, w: 10, h: 10 }, text: "x", font: { ...FONT, families: ["Nope"] }, mixed: true },
    ],
    { images: ["https://e.com/a.png"], page: { w: 1440, h: 20_000, measuredH: 20_000, bg: "#fff" }, counts: { pseudo: 2, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: true, depth: false, height: true, text: false } } },
  );
  const { warnings } = webTreeToNode(tree, { ...opts(), blocked: 3 });
  assert.equal(warnings.length, MAX_WEB_WARNINGS);
  assert.equal(warnings[0], WEB_WARNINGS.height(20_000));
});

test("página sin nada que importar → WebTreeError «empty»", () => {
  const tree = treeOf([{ k: "box", tag: "div", box: { x: 0, y: 0, w: 10, h: 10 }, style: {}, children: [] }]);
  assert.throws(() => webTreeToNode(tree, opts()), (e: unknown) => e instanceof WebTreeError && e.code === "empty");
});

test("rendimiento orientativo: 1500 nodos se parsean y convierten en poco tiempo", () => {
  const kids = Array.from({ length: 30 }, (_, i) => painted(0, i * 40, 1000, 40, Array.from({ length: 48 }, (_, j) => textNode(j * 10, i * 40 + 5))));
  const raw = JSON.stringify({
    v: 1,
    viewport: { w: 1440, h: 900 },
    page: { w: 1440, h: 1400, measuredH: 1400, bg: "#fff" },
    root: { k: "box", tag: "body", box: { x: 0, y: 0, w: 1440, h: 1400 }, style: {}, children: kids },
    images: [],
    svgs: [],
    counts: { pseudo: 0, mixed: 0, transformed: 0, gradients: 0, placeholders: 0, lazy: 0, cut: { nodes: false, depth: false, height: false, text: false } },
  });
  const t0 = performance.now();
  const { stats } = webTreeToNode(parseWebTree(raw), opts());
  const ms = performance.now() - t0;
  assert.ok(stats.nodes > 1400);
  assert.ok(ms < 2000, `${ms} ms`); // sin umbral duro real (spec: < 50 ms orientativo)
});

test("texto de una línea: hug a la izquierda; centrado/derecha con +15 % y ancla fija; varias líneas con ancho medido", () => {
  const line = (box: { x: number; y: number; w: number; h: number }, font: Record<string, unknown>, t = "Diseña con tu web") =>
    ({ k: "text", tag: "p", box, text: t, font: { ...FONT, ...font }, mixed: false });
  const tree = treeOf([
    line({ x: 10, y: 0, w: 100, h: 22 }, {}), // normal: 16 × 1,4 = 22,4 → una línea
    line({ x: 10, y: 50, w: 100, h: 20 }, { align: "center" }),
    line({ x: 10, y: 100, w: 100, h: 24 }, { align: "right", lineHeight: 24 }),
    line({ x: 10, y: 150, w: 100, h: 48 }, { lineHeight: 24 }), // dos líneas en la web
    line({ x: 10, y: 200, w: 100, h: 20 }, {}, "Pie de\npágina"), // salto explícito
  ]);
  const { node } = webTreeToNode(tree, opts());
  const texts = [...walk(node)].filter((n) => n.type === "text");
  assert.equal(texts.length, 5);
  const [left, center, right, multi, br] = texts as [NodeInput, NodeInput, NodeInput, NodeInput, NodeInput];
  assert.deepEqual([left.x, left.width, left.height], [10, "hug", "hug"]);
  // 100 × 1,15 = 115 → 116; 16 px de margen: centro en 60 (10 − 8 … 106), borde derecho en 110 (10 − 16 … 110).
  assert.deepEqual([center.x, center.width, center.textAlign], [2, 116, "center"]);
  assert.equal((center.x as number) + (center.width as number) / 2, 60);
  assert.deepEqual([right.x, right.width, right.textAlign], [-6, 116, "right"]);
  assert.equal((right.x as number) + (right.width as number), 110);
  assert.deepEqual([multi.x, multi.width], [10, 101]);
  assert.deepEqual([br.x, br.width], [10, 101]);
});

// ── Auto layout inferido y textos con estilos mezclados ─────────────────────────────────────

const flexBox = (box: { x: number; y: number; w: number; h: number }, flex: Record<string, unknown>, children: unknown[], style: Record<string, unknown> = {}) =>
  ({ k: "box", tag: "div", box, style, children, flex: { dir: "row", wrap: false, align: "normal", justify: "normal", gap: [0, 0], pad: [0, 0, 0, 0], ...flex } });
const card = (x: number, y: number, w = 100, h = 60) => painted(x, y, w, h);

test("flex en fila con hueco uniforme → auto layout horizontal; los hijos sin x/y y Jav los pone donde estaban", () => {
  // Contenedor en (100, 100) 400 × 100 con padding 20 + borde 0, hueco 24, align center.
  const tree = treeOf([
    flexBox({ x: 100, y: 100, w: 400, h: 100 }, { align: "center", gap: [24, 24], pad: [20, 20, 20, 20] }, [card(120, 120), card(244, 125, 100, 50), card(368, 120)], { bg: "rgb(250, 250, 250)" }),
  ]);
  const { node } = webTreeToNode(tree, opts());
  const row = node.children![0]!;
  assert.deepEqual([row.layout, row.gap, row.padding, row.align, row.justify], ["horizontal", 24, 20, "center", undefined]);
  for (const kid of row.children!) assert.deepEqual([kid.x, kid.y, kid.width], [undefined, undefined, 100]);
  const { result } = apply({ op: "insert", parent: null, node, as: "web" });
  assert.ok(result.doc.pages[0]!.children.length === 1);
});

test("flex en columna sin pintura: se conserva como frame (no se aplana) y sus hijos sin pintura también", () => {
  const tree = treeOf([
    flexBox({ x: 0, y: 0, w: 300, h: 200 }, { dir: "column", gap: [10, 0] }, [
      { k: "box", tag: "div", box: { x: 0, y: 0, w: 300, h: 50 }, style: {}, children: [textNode(0, 10)] },
      card(0, 60, 300, 50),
    ]),
  ]);
  const { node } = webTreeToNode(tree, opts());
  const col = node.children![0]!;
  assert.equal(col.type, "frame");
  assert.equal(col.fill, undefined);
  assert.deepEqual([col.layout, col.gap, col.padding], ["vertical", 10, undefined]);
  assert.equal(col.children!.length, 2);
  assert.equal(col.children![0]!.type, "frame"); // la caja sin pintura es un hijo del layout
  assert.equal(col.children![0]!.children![0]!.y, 10); // y su texto, libre dentro
});

test("huecos irregulares, solapes o align-self → sin auto layout (posiciones libres de siempre)", () => {
  const irregular = treeOf([flexBox({ x: 0, y: 0, w: 500, h: 60 }, { gap: [0, 10] }, [card(0, 0), card(110, 0), card(240, 0)], { bg: "#eee" })]);
  const a = webTreeToNode(irregular, opts()).node.children![0]!;
  assert.equal(a.layout, undefined);
  assert.deepEqual(a.children!.map((c) => c.x), [0, 110, 240]);
  const misaligned = treeOf([flexBox({ x: 0, y: 0, w: 500, h: 100 }, { align: "flex-start" }, [card(0, 0), card(100, 30)], { bg: "#eee" })]);
  assert.equal(webTreeToNode(misaligned, opts()).node.children![0]!.layout, undefined);
  const evenly = treeOf([flexBox({ x: 0, y: 0, w: 500, h: 60 }, { justify: "space-evenly" }, [card(100, 0), card(300, 0)], { bg: "#eee" })]);
  assert.equal(webTreeToNode(evenly, opts()).node.children![0]!.layout, undefined);
});

test("justify space-between y end; hijo absolute fuera del flujo; texto de una línea con hug", () => {
  const tree = treeOf([
    flexBox({ x: 0, y: 0, w: 1000, h: 80 }, { justify: "space-between", align: "center", pad: [0, 40, 0, 40] }, [
      card(40, 10),
      { ...textNode(860, 30), abs: undefined },
      { ...card(500, 0, 20, 20), abs: true },
    ], { bg: "#fff" }),
    flexBox({ x: 0, y: 100, w: 400, h: 60 }, { justify: "flex-end" }, [card(180, 100), card(300, 100)], { bg: "#fff" }),
  ]);
  const { node } = webTreeToNode(tree, opts());
  const [bar, end] = node.children! as [NodeInput, NodeInput];
  assert.deepEqual([bar.layout, bar.justify, bar.align, bar.padding], ["horizontal", "between", "center", [0, 40]]);
  const [first, label, badge] = bar.children! as [NodeInput, NodeInput, NodeInput];
  assert.equal(first.x, undefined);
  assert.deepEqual([label.type, label.width, label.x], ["text", "hug", undefined]);
  assert.deepEqual([badge.absolute, badge.x, badge.y], [true, 500, 0]);
  assert.deepEqual([end.layout, end.justify, end.gap, end.padding], ["horizontal", "end", 20, undefined]);
});

test("texto con estilos mezclados: un frame «Texto»/de su etiqueta con un texto por tramo, sin aviso", () => {
  const bold = { ...FONT, weight: 700 };
  const tree = treeOf([
    {
      k: "text", tag: "p", box: { x: 10, y: 20, w: 300, h: 44 }, text: "Hola mundo y más", font: FONT, mixed: false,
      runs: [
        { text: "Hola ", font: FONT, box: { x: 10, y: 22, w: 40, h: 18 } },
        { text: "mundo", font: bold, box: { x: 52, y: 22, w: 50, h: 18 } },
        { text: "!", font: FONT, box: { x: 106, y: 22, w: 4, h: 18 } },
        { text: "y más", font: FONT, box: { x: 10, y: 44, w: 40, h: 18 } },
      ],
    },
  ]);
  const { node, warnings, stats } = webTreeToNode(tree, opts());
  const frame = node.children![0]!;
  assert.deepEqual([frame.type, frame.x, frame.y, frame.width], ["frame", 10, 20, 300]);
  const [l1, l2] = frame.children! as [NodeInput, NodeInput];
  assert.equal(frame.children!.length, 2);
  // Una fila por línea: auto layout horizontal por línea base, en su sitio (centro 31 − media línea 11,2 − 20).
  assert.deepEqual([l1.layout, l1.align, l1.x, l1.y, l1.width], ["horizontal", "baseline", 0, -0.2, "hug"]);
  assert.deepEqual([l2.x, l2.y], [0, 21.8]);
  // Hueco medido ≥ 0,15 em (2,4 px) = había un espacio: va al final del tramo. 2 px entre «Hola» y «mundo» no.
  assert.deepEqual(l1.children!.map((c) => [c.text, c.fontWeight, c.x]), [["Hola", 400, undefined], ["mundo ", 700, undefined], ["!", 400, undefined]]);
  assert.deepEqual(l2.children!.map((c) => c.text), ["y más"]);
  assert.equal(stats.texts, 4);
  assert.ok(!warnings.some((w) => w.includes("estilos mezclados")));
  apply({ op: "insert", parent: null, node, as: "web" });
});

test("flex aceptado por las cajas pero con un hijo que no da un nodo: sale igual que sin flex (libre y aplanado)", () => {
  // Huecos uniformes (10 y 10), así que las cajas aceptan el layout; pero la imagen de ancho 0 no da ningún nodo.
  const kids = [card(0, 0), { k: "image", tag: "img", box: { x: 110, y: 0, w: 0, h: 60 }, style: {}, image: -1, fit: "cover" }, card(120, 0)];
  const flexed = treeOf([flexBox({ x: 0, y: 0, w: 400, h: 60 }, { gap: [10, 10] }, kids)]);
  const plain = treeOf([{ k: "box", tag: "div", box: { x: 0, y: 0, w: 400, h: 60 }, style: {}, children: kids }]);
  const a = webTreeToNode(flexed, opts());
  const b = webTreeToNode(plain, opts());
  assert.deepEqual(a.node, b.node);
  assert.deepEqual(a.stats, b.stats);
  assert.ok(all(a.node).every((n) => n.layout === undefined && n.absolute === undefined));
});

test("flex anidados que fallan todos (página hostil): la conversión no crece exponencialmente", () => {
  const zero = { k: "image", tag: "img", box: { x: 110, y: 0, w: 0, h: 60 }, style: {}, image: -1, fit: "cover" };
  let node: unknown = card(0, 0, 100, 60);
  for (let i = 0; i < 40; i++) node = flexBox({ x: 0, y: 0, w: 100, h: 60 }, { gap: [10, 10] }, [node, zero, card(120, 0)], { bg: "#eee" });
  const t0 = performance.now();
  webTreeToNode(treeOf([node]), opts());
  assert.ok(performance.now() - t0 < 2000);
});
