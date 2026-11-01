import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import { SvgImportError } from "../../../src/core/model/svgXml.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import {
  MAX_SVG_NODES, MAX_SVG_POINTS, MAX_SVG_WARNINGS, parseSvgColor, svgImportOp, svgToNode,
} from "../../../src/core/operations/svgImport.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const FIXTURES = join(import.meta.dirname, "../../fixtures/svg");
const fixture = (name: string) => readFileSync(join(FIXTURES, name), "utf8");
test("la opacidad de la raíz se aplica al frame, sin multiplicarla por cada hijo", () => {
  const { node } = svgToNode('<svg width="100" height="100" opacity="0.4"><rect width="80" height="80"/><circle cx="50" cy="50" r="30" opacity="0.5"/></svg>');
  assert.equal(node.opacity, 0.4);
  assert.equal(node.children![0].opacity, undefined);
  assert.equal(node.children![1].opacity, 0.5);
});
const svg = (body: string, attrs = `width="100" height="100"`) => `<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;
const kids = (body: string, attrs?: string) => svgToNode(svg(body, attrs)).node.children!;
const only = (body: string, attrs?: string) => {
  const list = kids(body, attrs);
  assert.equal(list.length, 1, `se esperaba un nodo: ${JSON.stringify(list)}`);
  return list[0]!;
};
const near = (a: number | undefined, b: number, eps = 0.02) => assert.ok(a !== undefined && Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const errorOf = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof SvgImportError, `se esperaba SvgImportError: ${(e as Error).message}`);
    return e.message;
  }
  assert.fail("no lanzó");
};
/** Inserta el resultado en un documento vacío: debe pasar zod, safe.ts y la normalización sin errores. */
const insert = (text: string) => {
  const { op, warnings } = svgImportOp(text, {}, null);
  const result = applyOps(blankDocument("Prueba"), [op]);
  const frame = result.doc.pages[0]!.children[0]!;
  return { result, frame, warnings };
};

test("basic.svg: un frame con el <title>, vectores editables y aplicado con applyOps sin errores", () => {
  const { node, warnings, stats } = svgToNode(fixture("basic.svg"));
  assert.equal(node.type, "frame");
  assert.equal(node.name, "Logo & marca");
  assert.equal(node.width, 200);
  assert.equal(node.height, 200);
  assert.equal(node.clip, true);
  assert.equal(node.fill, undefined);
  assert.deepEqual(warnings, []);
  const types = node.children!.map((c) => c.type);
  assert.deepEqual(types, ["path", "rect", "ellipse", "ellipse", "path", "path", "path", "group"]);
  assert.equal(stats.nodes, 1 + 7 + 3);
  assert.ok(stats.points > 0);

  const { frame, result } = insert(fixture("basic.svg"));
  assert.equal(frame.name, "Logo & marca");
  assert.equal(result.warnings.length, 0, result.warnings.join("; "));
  const arco = frame.children!.find((c) => c.name === "arco")!;
  assert.equal(arco.type, "path");
  // Arco relativo de radio 20 desde (10,10) a (50,10) por arriba + recta de 20 hacia abajo.
  near(arco.x, 10);
  near(arco.y, -10);
  near(arco.width as number, 40);
  near(arco.height as number, 40);
  assert.equal(arco.fill, "#FF0000");
  const tarjeta = frame.children!.find((c) => c.name === "tarjeta")!;
  assert.deepEqual([tarjeta.type, tarjeta.x, tarjeta.y, tarjeta.width, tarjeta.height, tarjeta.radius, tarjeta.fill], ["rect", 60, 10, 50, 30, 6, "#0000FF"]);
  const circle = frame.children![2]!;
  assert.deepEqual([circle.type, circle.x, circle.y, circle.width, circle.height, circle.fill], ["ellipse", 135, 10, 30, 30, "#008000"]);
  assert.equal(frame.children![3]!.fill, "#FFFF00");
  // La línea horizontal: alto 1 y el trazo centrado; sin relleno.
  const line = frame.children![4]!;
  assert.deepEqual([line.x, line.y, line.width, line.height, line.fill], [60, 69.5, 50, 1, undefined]);
  assert.deepEqual(line.stroke, { color: "#000000", width: 2 });
  const polyline = frame.children![5]!;
  assert.equal(polyline.strokeCap, "round");
  assert.equal(polyline.fill, undefined);
  // El grupo girado: dos hijos, el rect como rect + rotation (giro con escala uniforme).
  const group = frame.children![7]!;
  assert.equal(group.type, "group");
  assert.equal(group.name, "girado");
  const [orange, teal] = group.children!;
  assert.equal(orange!.type, "rect");
  assert.equal(orange!.rotation, 30);
  near(orange!.width as number, 20);
  assert.equal(teal!.type, "ellipse");
  near(teal!.width as number, 16);
});

test("caja del rect girado: su centro cae donde lo pone el navegador (±1 px)", () => {
  const n = only(`<g transform="rotate(30 50 50) scale(2)"><rect x="10" y="60" width="10" height="10"/></g>`);
  // Centro en coordenadas de usuario (15, 65) → scale(2) → (30, 130) → rotate(30) alrededor de (50, 50).
  const a = (30 * Math.PI) / 180;
  const cx = 50 + (30 - 50) * Math.cos(a) - (130 - 50) * Math.sin(a);
  const cy = 50 + (30 - 50) * Math.sin(a) + (130 - 50) * Math.cos(a);
  near((n.x ?? 0) + (n.width as number) / 2, cx, 1);
  near((n.y ?? 0) + (n.height as number) / 2, cy, 1);
});

test("rect/ellipse nativos solo cuando no se pierde nada; si no, path", () => {
  assert.equal(only(`<rect width="10" height="10" transform="translate(5 5) scale(2 3)"/>`).type, "rect");
  assert.equal(only(`<rect width="10" height="10" transform="skewX(10)"/>`).type, "path");
  assert.equal(only(`<rect width="10" height="10" transform="scale(-1 1)"/>`).type, "path");
  assert.equal(only(`<rect width="10" height="10" transform="rotate(20) scale(2 1)"/>`).type, "path");
  assert.equal(only(`<ellipse rx="10" ry="5" transform="rotate(45)"/>`).type, "ellipse");
  // rx escalado distinto en cada eje → esquinas elípticas → path.
  assert.equal(only(`<rect width="10" height="10" rx="2" transform="scale(2 1)"/>`).type, "path");
  const r = only(`<rect width="10" height="10" rx="2" transform="scale(2)"/>`);
  assert.deepEqual([r.type, r.radius, r.width], ["rect", 4, 20]);
  // rx y ry distintos sin transformar → path con esquinas elípticas.
  assert.equal(only(`<rect width="20" height="10" rx="4" ry="2"/>`).type, "path");
  const rot = only(`<rect width="10" height="10" rx="2" transform="rotate(90 5 5)"/>`);
  assert.deepEqual([rot.type, rot.rotation, rot.radius, rot.x, rot.y], ["rect", 90, 2, 0, 0]);
});

test("viewBox + preserveAspectRatio colocan el contenido en el frame", () => {
  const meet = svgToNode(svg(`<rect width="100" height="50"/>`, `width="200" height="200" viewBox="0 0 100 50"`)).node;
  assert.deepEqual([meet.width, meet.height], [200, 200]);
  assert.deepEqual(pick(meet.children![0]!), [0, 50, 200, 100]);
  const slice = svgToNode(svg(`<rect width="100" height="50"/>`, `width="200" height="200" viewBox="0 0 100 50" preserveAspectRatio="xMidYMid slice"`)).node;
  assert.deepEqual(pick(slice.children![0]!), [-100, 0, 400, 200]);
  const none = svgToNode(svg(`<rect width="100" height="50"/>`, `width="200" height="200" viewBox="0 0 100 50" preserveAspectRatio="none"`)).node;
  assert.deepEqual(pick(none.children![0]!), [0, 0, 200, 200]);
});

const pick = (n: NodeInput) => [n.x, n.y, n.width, n.height];

test("tamaño del frame: px, viewBox, %, proporción, contenido y por defecto", () => {
  const size = (attrs: string, body = `<rect x="10" y="10" width="30" height="20"/>`) => {
    const n = svgToNode(svg(body, attrs)).node;
    return [n.width, n.height];
  };
  assert.deepEqual(size(`width="64px" height="32"`), [64, 32]);
  assert.deepEqual(size(`viewBox="0 0 24 12"`), [24, 12]);
  assert.deepEqual(size(`width="100%" height="50%" viewBox="0 0 24 12"`), [24, 12]);
  assert.deepEqual(size(`width="48" viewBox="0 0 24 12"`), [48, 24]);
  assert.deepEqual(size(``), [30, 20], "sin nada: la caja del contenido");
  const shifted = svgToNode(svg(`<rect x="10" y="10" width="30" height="20"/>`, ``)).node;
  assert.deepEqual(pick(shifted.children![0]!), [0, 0, 30, 20]);
  assert.deepEqual(size(`width="0" height="2000000"`, `<rect width="5" height="5"/>`).map((v) => typeof v === "number" && v > 0), [true, true]);
  assert.equal(svgToNode(svg(`<rect width="5" height="5"/>`, `width="2000000" height="10"`)).node.width, 100_000);
});

test("cascada de estilo: style > <style> > atributo > herencia; currentColor; fill-opacity → hex 8", () => {
  const { node, warnings } = svgToNode(fixture("illustrator.svg"));
  const byName = (name: string) => {
    let found: NodeInput | undefined;
    const visit = (list: NodeInput[]) => list.forEach((n) => (n.name === name ? (found = n) : n.children && visit(n.children)));
    visit(node.children!);
    assert.ok(found, `falta ${name}`);
    return found;
  };
  assert.equal(node.name, "SVG");
  assert.deepEqual([node.width, node.height], [100, 50]);
  assert.equal(byName("rojo").fill, "#E30613");
  assert.equal(byName("gris").fill, "#1D1D1B80");
  assert.equal(byName("degradado").fill, "#00A0E3");
  const hueco = byName("hueco");
  assert.equal(hueco.fill, "#00FF00");
  assert.equal(hueco.fillRule, "evenodd");
  assert.equal(byName("en-linea").fill, "#0000FF");
  assert.deepEqual(warnings, ["1 degradado se importó como color sólido", "Se ignoraron reglas de estilo que no se admiten"]);
  insert(fixture("illustrator.svg"));
});

test("estilo: herencia del g, inherit, reglas por elemento y especificidad, opacidad y borde", () => {
  const css = `<style>rect{fill:red} .a{fill:lime} rect.a{fill:navy} .b{stroke:#000;stroke-width:4}</style>`;
  const [plain, cls, both, stroked] = kids(
    `${css}<rect width="1" height="1"/><circle class="a" r="1"/><rect class="x a" width="1" height="1" fill="yellow"/>` +
      `<g fill="purple" stroke-dasharray="2 2"><rect class="b" width="1" height="1" style="fill:inherit" opacity="0.5"/></g>`,
  );
  assert.equal(plain!.fill, "#FF0000");
  assert.equal(cls!.fill, "#00FF00");
  assert.equal(both!.fill, "#000080", "elemento.clase gana a .clase y la regla al atributo");
  assert.equal(stroked!.fill, "#800080");
  assert.equal(stroked!.opacity, 0.5);
  assert.deepEqual(stroked!.stroke, { color: "#000000", width: 4, align: "center", style: "dashed" });
  // El ancho del borde escala con √|det|.
  assert.equal(only(`<path d="M0 0 L10 10" stroke="red" stroke-width="2" transform="scale(3)"/>`).stroke!.width, 6);
  // currentColor sin color → negro; stroke-opacity en el hex.
  const n = only(`<path d="M0 0 L10 0 L10 10 Z" fill="currentColor" stroke="rgba(255,0,0,0.5)" stroke-opacity="0.5" stroke-linejoin="round"/>`);
  assert.equal(n.fill, "#000000");
  assert.equal(n.stroke!.color, "#FF000040");
  assert.equal(n.strokeJoin, "round");
  // fill:none y display/visibility.
  assert.equal(only(`<rect width="1" height="1" fill="none" stroke="red"/>`).fill, undefined);
  assert.deepEqual(kids(`<rect width="1" height="1" style="display:none"/><g visibility="hidden"><rect width="1" height="1"/><rect width="2" height="2" visibility="visible"/></g>`).map((c) => c.width), [2]);
});

test("colores: hex, rgb/rgba/hsl, nombres, transparent y no válidos", () => {
  assert.deepEqual(parseSvgColor("#abc"), [170, 187, 204, 1]);
  assert.deepEqual(parseSvgColor("#AABBCC80")!.slice(0, 3), [170, 187, 204]);
  assert.deepEqual(parseSvgColor("rgb(10%, 0, 255)"), [25.5, 0, 255, 1]);
  assert.deepEqual(parseSvgColor("rgb(0 0 0 / 50%)"), [0, 0, 0, 0.5]);
  assert.deepEqual(parseSvgColor("hsl(120, 100%, 25%)")!.map(Math.round), [0, 128, 0, 1]);
  assert.deepEqual(parseSvgColor("RebeccaPurple"), [102, 51, 153, 1]);
  assert.deepEqual(parseSvgColor("transparent"), [0, 0, 0, 0]);
  for (const bad of ["#ggg", "rgb(1,2)", "url(x)", "notacolor", "#12345"]) assert.equal(parseSvgColor(bad), null, bad);
  const { warnings, node } = svgToNode(svg(`<rect width="1" height="1" fill="notacolor"/>`));
  assert.equal(node.children![0]!.fill, undefined);
  assert.deepEqual(warnings, ["1 color no válido se quitó"]);
});

test("g con opacidad → grupo; g de un hijo → aplanado; g vacío → nada", () => {
  const group = only(`<g id="capa" opacity="0.4"><rect width="1" height="1"/></g>`);
  assert.deepEqual([group.type, group.name, group.opacity], ["group", "capa", 0.4]);
  assert.equal(only(`<g><g><rect width="1" height="1"/></g></g>`).type, "rect");
  assert.deepEqual(kids(`<g/><g><defs><rect width="1" height="1"/></defs></g><rect width="1" height="1"/>`).map((c) => c.type), ["rect"]);
  const named = only(`<g data-name="Botón" id="x"><rect width="1" height="1"/><rect width="1" height="1"/></g>`);
  assert.equal(named.name, "Botón");
  assert.equal(only(`<g><rect width="1" height="1"/><rect width="1" height="1"/></g>`).name, "Grupo");
});

test("use: interno, symbol con viewBox, cíclico y profundidad", () => {
  const list = kids(`<defs><rect id="r" width="10" height="10" fill="red"/></defs><use href="#r" x="20" y="5"/><use xlink:href="#r" transform="translate(50 0)"/>`);
  assert.deepEqual(list.map(pick), [[20, 5, 10, 10], [50, 0, 10, 10]]);
  const sym = only(`<symbol id="s" viewBox="0 0 10 10"><rect width="10" height="10"/></symbol><use href="#s" x="10" y="10" width="40" height="40"/>`);
  assert.deepEqual(pick(sym), [10, 10, 40, 40]);
  // El estilo se hereda del use.
  assert.equal(only(`<defs><path id="p" d="M0 0H5V5Z"/></defs><use href="#p" fill="blue"/>`).fill, "#0000FF");

  const cyc = svgToNode(svg(`<g id="a"><rect width="1" height="1"/><use href="#a"/></g>`));
  assert.equal(cyc.node.children![0]!.type, "rect");
  assert.deepEqual(cyc.warnings, ["Se ignoró 1 referencia <use> (circulares)"]);

  // Cadena de 6 use: los 4 primeros niveles se resuelven y el resto se ignora con aviso.
  const chain = `<defs><rect id="u0" width="1" height="1"/>${[1, 2, 3, 4, 5, 6].map((i) => `<use id="u${i}" href="#u${i - 1}"/>`).join("")}</defs><use href="#u6"/>`;
  const deep = svgToNode(svg(chain + `<rect width="2" height="2"/>`));
  assert.deepEqual(deep.node.children!.map((c) => c.width), [2]);
  assert.deepEqual(deep.warnings, [`Se ignoró 1 referencia <use> (de más de 4 niveles)`]);
});

test("image: data PNG válida → nodo image con fit; ajustes de preserveAspectRatio", () => {
  const png = Buffer.from(
    "89504e470d0a1a0a0000000d4948445200000002000000010806000000f478d4fa0000000d49444154789c63f8cfc0f01f0005000201a2f8a8e30000000049454e44ae426082",
    "hex",
  ).toString("base64");
  const href = `data:image/png;base64,${png.slice(0, 10)}\n  ${png.slice(10)}`;
  const img = only(`<image href="${href}" x="5" y="5" width="20" preserveAspectRatio="xMidYMid slice"/>`);
  assert.deepEqual([img.type, img.x, img.y, img.width, img.height, img.fit], ["image", 5, 5, 20, 10, "cover"]);
  assert.equal(img.src, `data:image/png;base64,${png}`);
  assert.equal(only(`<image href="${href}" width="4" height="4" preserveAspectRatio="none"/>`).fit, "stretch");
  const natural = only(`<image xlink:href="${href}" transform="rotate(90)"/>`);
  assert.deepEqual([natural.width, natural.height, natural.fit, natural.rotation], [2, 1, "contain", 90]);
  const skew = svgToNode(svg(`<image href="${href}" width="4" height="4" transform="skewX(30)"/><rect width="1" height="1"/>`));
  assert.deepEqual(skew.warnings, ["1 imagen sesgada no se importó"]);
  insert(svg(`<image href="${href}" width="4" height="4"/>`));
});

test("avisos agrupados con los textos de la spec y como mucho 8", () => {
  const { warnings, stats } = svgToNode(
    svg(
      `<text>a</text><text>b</text><image href="https://x/a.png"/><filter id="f"/><clipPath id="c"/>` +
        `<path d="M0 0 L1 1"/><script/><foreignObject/>`,
    ),
  );
  assert.deepEqual(warnings, [
    "Se ignoró un script",
    "Se ignoró contenido incrustado (foreignObject)",
    "2 textos no se importaron",
    "1 imagen externa no se importó",
    "2 elementos no compatibles se ignoraron (filter, clipPath)",
  ]);
  assert.equal(stats.skipped, 7);
  const many = svgToNode(
    svg(
      `<script/><script/><foreignObject/><text/><image href="x.png"/><mask/><marker/><pattern/><switch/><g transform="nope"><rect/></g>` +
        `<path d="M0 0 X"/><rect width="1" height="1" fill="nada"/><a><rect width="1" height="1"/></a><style>@media x{}</style>` +
        `<linearGradient id="g"><stop stop-color="red"/></linearGradient><rect width="1" height="1" fill="url(#g)"/>`,
    ),
  );
  assert.equal(many.warnings.length, MAX_SVG_WARNINGS);
  assert.equal(many.warnings[0], "Se ignoraron 2 scripts");
  assert.ok(many.warnings.includes("4 elementos no compatibles se ignoraron (mask, marker, pattern…)"));
});

test("trazados: superan 5000 puntos o no válidos se saltan con aviso; un M suelto no dibuja", () => {
  const big = `M0 0 ${Array.from({ length: 5001 }, (_, i) => `L${i} 1`).join(" ")}`;
  const r = svgToNode(svg(`<path d="${big}"/><path d="M0 0 Q"/><path d="M5 5"/><rect width="1" height="1"/>`));
  assert.deepEqual(r.node.children!.map((c) => c.type), ["rect"]);
  assert.deepEqual(r.warnings, ["1 trazado superaba 5000 puntos y no se importó", "1 trazado no válido no se importó"]);
  // Cada comando de `d` llega como subtrayectos editables y pasa por applyOps.
  const all = only(`<path d="M10 10 L20 10 H30 V20 C30 30 20 30 20 30 S10 30 10 20 Q10 10 15 10 T20 5 A5 5 0 0 1 30 5 l1 1 h1 v1 c1 1 1 1 2 2 s1 1 2 2 q1 1 2 2 t1 1 a2 2 0 1 0 4 0 z m5 5 l1 1"/>`);
  assert.equal(all.paths!.length, 2);
  assert.equal(all.paths![0]!.closed, true);
  insert(svg(`<path d="M10 10 L20 10 H30 V20 C30 30 20 30 20 30 S10 30 10 20 Q10 10 15 10 T20 5 A5 5 0 0 1 30 5 z"/>`));
});

test("topes de la conversión con su mensaje exacto", () => {
  // Más de 1000 capas.
  const rects = (n: number) => Array.from({ length: n }, () => `<rect width="1" height="1"/>`).join("");
  assert.equal(errorOf(() => svgToNode(svg(rects(1240)))), "crearía 1241 capas (máx. 1000)");
  assert.equal(svgToNode(svg(rects(MAX_SVG_NODES - 1))).stats.nodes, MAX_SVG_NODES);
  // Más de 50 000 puntos (11 trazados de 4999 puntos).
  const line = `M0 0 ${Array.from({ length: 4998 }, (_, i) => `L${i % 100} ${i % 7}`).join(" ")}`;
  const paths = Array.from({ length: 11 }, () => `<path d="${line}"/>`).join("");
  assert.equal(errorOf(() => svgToNode(svg(paths))), `tiene 54 989 puntos (máx. ${"50 000"})`);
  assert.ok(MAX_SVG_POINTS === 50_000);
  // Nada que importar.
  for (const empty of [svg(""), svg(`<defs><rect width="1" height="1"/></defs>`), svg(`<text>hola</text>`), svg(`<g display="none"><rect width="1" height="1"/></g>`)]) {
    assert.equal(errorOf(() => svgToNode(empty)), "no tiene nada que importar");
  }
  // Errores del parser pasan tal cual.
  assert.equal(errorOf(() => svgToNode(`<svg><g></svg>`)), "el XML no es válido (línea 1: falta cerrar <g>)");
});

test("nombres: opción > <title> > «SVG», con oneLine y ≤ 60", () => {
  assert.equal(svgToNode(svg(`<title>Mi icono</title><rect width="1" height="1"/>`), { name: "logo" }).node.name, "logo");
  assert.equal(svgToNode(svg(`<title>  línea\nuno «x»  </title><rect width="1" height="1"/>`)).node.name, "línea uno 'x'");
  assert.equal(svgToNode(svg(`<title>${"a".repeat(80)}</title><rect width="1" height="1"/>`)).node.name!.length, 60);
  assert.equal(only(`<rect id="${"b".repeat(90)}" width="1" height="1"/>`).name!.length, 60);
  assert.equal(only(`<rect width="1" height="1"/>`).name, undefined);
  const placed = svgToNode(svg(`<rect width="1" height="1"/>`), { x: 12.3456, y: Number.NaN }).node;
  assert.deepEqual([placed.x, placed.y], [12.35, 0]);
});

test("svgImportOp: una op insert en el padre dado; un ⌘Z del store lo quita entero", async () => {
  const { op, warnings } = svgImportOp(fixture("basic.svg"), { name: "logo", x: 100, y: 50 }, null);
  assert.equal(op.op, "insert");
  assert.deepEqual(warnings, []);
  assert.equal((op as { parent: unknown }).parent, null);

  const dir = await mkdtemp(join(tmpdir(), "jav-svg-"));
  try {
    const store = new DocStore(dir);
    await store.init();
    const id = await store.create("Prueba", "blank");
    const seeded = applyOps(await store.get(id), [{ op: "insert", node: { type: "frame", id: "pantalla", width: 400, height: 400 } }]);
    await store.commit(id, seeded.doc, { agent: "Tú", summary: "", nodeIds: [] });
    const inside = svgImportOp(fixture("basic.svg"), { name: "logo" }, "pantalla");
    const result = applyOps(await store.get(id), [inside.op]);
    await store.commit(id, result.doc, { agent: "Tú", summary: "Importar SVG", nodeIds: result.changed });
    const parent = locate(await store.get(id), "pantalla")!.node as JavNode;
    assert.equal(parent.children![0]!.name, "logo");
    assert.equal(store.undo(id, "Tú"), true);
    assert.equal((locate(await store.get(id), "pantalla")!.node as JavNode).children?.length ?? 0, 0);
    await store.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("rendimiento: ~4000 elementos y ~40 000 puntos (sin pasar de 1000 capas) en < 1 s", () => {
  const seg = Array.from({ length: 39 }, (_, i) => `L${i} ${i * 2}`).join(" ");
  // 999 trazados de 40 puntos, cada uno dentro de tres <g> de un solo hijo (se aplanan): 3997 elementos.
  const body = Array.from({ length: 999 }, (_, i) => `<g><g class="c"><g><path d="M${i % 50} ${i % 70} ${seg}"/></g></g></g>`).join("");
  const start = performance.now();
  const r = svgToNode(svg(`<style>.c{fill:#123456}</style>${body}`));
  const ms = performance.now() - start;
  assert.equal(r.stats.points, 39_960);
  assert.equal(r.stats.nodes, 1000);
  assert.equal(r.node.children![0]!.fill, "#123456");
  assert.ok(ms < 1000, `${ms} ms`);
});
