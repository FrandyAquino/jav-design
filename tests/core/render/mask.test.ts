import assert from "node:assert/strict";
import { test } from "node:test";
import { isMaskChild, maskGroupCss, webkitMaskCss } from "../../../src/core/render/mask.ts";
import { nodeStyle } from "../../../src/core/render/style.ts";
import { PATH_D_SAFE } from "../../../src/core/model/path.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Spec 023 · D8: CSS del grupo de máscara (clip-path / mask-*) y del hijo máscara. */

function docWith(children: JavNode[] = [], variables: JavDocument["variables"] = {}): JavDocument {
  const now = "2026-10-31T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Máscaras",
    variables,
    pages: [{ id: "p1", name: "Página", children }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  } as JavDocument;
}

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==";

const group = (mask: Partial<JavNode>, extra: Partial<JavNode> = {}): JavNode => ({
  id: "g",
  type: "group",
  name: "Grupo de máscara",
  ...extra,
  children: [
    { id: "m", type: "rect", x: 0, y: 0, width: 100, height: 50, mask: true, ...mask } as JavNode,
    { id: "photo", type: "rect", x: 0, y: 0, width: 200, height: 200, fill: "#ff0000" },
  ],
});

/** Pares de coordenadas del `d` dentro de `path(…)`. */
function points(clip: unknown): [number, number][] {
  assert.equal(typeof clip, "string");
  const d = /"([^"]*)"/.exec(clip as string)![1];
  assert.ok(PATH_D_SAFE.test(d), `d inseguro: ${d}`);
  const nums = d.match(/-?\d+(?:\.\d+)?/g)!.map(Number);
  const out: [number, number][] = [];
  for (let i = 0; i < nums.length; i += 2) out.push([nums[i], nums[i + 1]]);
  return out;
}

const bounds = (pts: [number, number][]) => ({
  minX: Math.min(...pts.map((p) => p[0])),
  maxX: Math.max(...pts.map((p) => p[0])),
  minY: Math.min(...pts.map((p) => p[1])),
  maxY: Math.max(...pts.map((p) => p[1])),
});

test("rect: clip-path con su caja trasladada a x/y del grupo", () => {
  const css = maskGroupCss(docWith(), group({ x: 10, y: 20 }))!;
  assert.deepEqual(Object.keys(css), ["clipPath"]);
  assert.match(String(css.clipPath), /^path\("M/);
  assert.deepEqual(bounds(points(css.clipPath)), { minX: 10, maxX: 110, minY: 20, maxY: 70 });
});

test("rect con radio (y $variable resuelta): curvas en las esquinas, sin salirse de la caja", () => {
  const doc = docWith([], { r: { type: "number", value: 8 } } as JavDocument["variables"]);
  const plain = maskGroupCss(doc, group({}))!;
  const rounded = maskGroupCss(doc, group({ radius: "$r" }))!;
  assert.doesNotMatch(String(plain.clipPath), /C/);
  assert.match(String(rounded.clipPath), /C/);
  assert.deepEqual(bounds(points(rounded.clipPath)), { minX: 0, maxX: 100, minY: 0, maxY: 50 });
  // Radio por esquina: solo una esquina curva.
  const one = String(maskGroupCss(doc, group({ radius: [8, 0, 0, 0] }))!.clipPath);
  assert.equal(one.match(/C/g)?.length, 1);
});

test("elipse: cuatro cúbicas inscritas en la caja", () => {
  const css = maskGroupCss(docWith(), group({ type: "ellipse", x: 4, y: 6 }))!;
  assert.equal(String(css.clipPath).match(/C/g)?.length, 4);
  assert.deepEqual(bounds(points(css.clipPath)), { minX: 4, maxX: 104, minY: 6, maxY: 56 });
});

test("path evenodd: path(evenodd, …) con sus puntos en px del grupo", () => {
  const paths = [
    { closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }] },
    { closed: true, points: [{ x: 25, y: 25 }, { x: 75, y: 25 }, { x: 75, y: 75 }, { x: 25, y: 75 }] },
  ];
  const css = maskGroupCss(docWith(), group({ type: "path", width: 100, height: 100, x: 10, y: 0, paths, fillRule: "evenodd" }))!;
  assert.equal(css.clipPath, 'path(evenodd, "M10 0 L110 0 L110 100 L10 100 Z M35 25 L85 25 L85 75 L35 75 Z")');
  const nonzero = maskGroupCss(docWith(), group({ type: "path", width: 100, height: 100, paths }))!;
  assert.match(String(nonzero.clipPath), /^path\("M0 0/);
});

test("path con viewBox: se escala a la caja como el render del vector", () => {
  const paths = [{ closed: true, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }] }];
  const css = maskGroupCss(docWith(), group({ type: "path", width: 100, height: 50, viewBox: [0, 0, 10, 10], paths }))!;
  assert.equal(css.clipPath, 'path("M0 0 L100 0 L0 50 Z")');
});

test("girado 90°: la caja gira desde su centro", () => {
  const css = maskGroupCss(docWith(), group({ rotation: 90 }))!;
  // 100 × 50 con centro (50, 25) → 50 × 100 con el mismo centro.
  assert.deepEqual(bounds(points(css.clipPath)), { minX: 25, maxX: 75, minY: -25, maxY: 75 });
});

test("volteado: los puntos se reflejan en el eje del centro", () => {
  const paths = [{ closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 50 }] }];
  const tri = (extra: Partial<JavNode>) => maskGroupCss(docWith(), group({ type: "path", width: 100, height: 50, paths, ...extra }))!.clipPath;
  assert.equal(tri({ flipX: true }), 'path("M100 0 L0 0 L100 50 Z")');
  assert.equal(tri({ flipY: true }), 'path("M0 50 L100 50 L0 0 Z")');
  // Girado y volteado: igual que `rotate(r) scale(-1, 1)` desde el centro (el de transformCss).
  assert.equal(tri({ flipX: true, rotation: 180, x: 10 }), 'path("M10 50 L110 50 L10 0 Z")');
});

test("estrella girada: contorno de la estrella con la rotación aplicada", () => {
  const flat = points(maskGroupCss(docWith(), group({ type: "star", width: 100, height: 100 }))!.clipPath);
  const turned = points(maskGroupCss(docWith(), group({ type: "star", width: 100, height: 100, rotation: 30 }))!.clipPath);
  assert.equal(flat.length, 10);
  assert.equal(turned.length, 10);
  // Cada punto = R(30°)·(p − centro) + centro (redondeado a 2 decimales por `fmt`).
  const [cos, sin] = [Math.cos(Math.PI / 6), Math.sin(Math.PI / 6)];
  flat.forEach(([x, y], i) => {
    const ex = cos * (x - 50) - sin * (y - 50) + 50;
    const ey = sin * (x - 50) + cos * (y - 50) + 50;
    assert.ok(Math.abs(turned[i][0] - ex) < 0.02 && Math.abs(turned[i][1] - ey) < 0.02, `punto ${i}: ${turned[i]} ≠ ${ex},${ey}`);
  });
});

test("imagen: mask-image escapado, tamaño de la caja y posición x/y", () => {
  const css = maskGroupCss(docWith(), group({ type: "image", x: 5, y: 6, src: PNG }))!;
  assert.deepEqual(css, {
    maskImage: `url("${PNG}")`,
    maskSize: "100px 50px",
    maskPosition: "5px 6px",
    maskRepeat: "no-repeat",
    maskMode: "alpha",
  });
  assert.deepEqual(webkitMaskCss(css), {
    WebkitMaskImage: css.maskImage,
    WebkitMaskSize: css.maskSize,
    WebkitMaskPosition: css.maskPosition,
    WebkitMaskRepeat: css.maskRepeat,
  });
});

test("imagen con crop: la imagen completa desplazada para que asome la parte recortada", () => {
  const css = maskGroupCss(docWith(), group({ type: "image", x: 10, y: 0, src: PNG, crop: { x: 0.5, y: 0.25, w: 0.5, h: 0.5 } }))!;
  assert.equal(css.maskSize, "200px 100px");
  assert.equal(css.maskPosition, "-90px -25px");
});

test("imagen sin src segura: sin recorte", () => {
  assert.equal(maskGroupCss(docWith(), group({ type: "image", src: "javascript:alert(1)" })), null);
  assert.equal(maskGroupCss(docWith(), group({ type: "image", src: 'x") ; background:url("evil' })), null);
  assert.equal(maskGroupCss(docWith(), group({ type: "image" })), null);
  // Una $variable que no existe no es una URL.
  assert.equal(maskGroupCss(docWith(), group({ type: "image", src: "$nada" })), null);
});

test("máscara oculta, sin máscara o sin tamaño numérico: el grupo no recorta", () => {
  assert.equal(maskGroupCss(docWith(), group({ visible: false })), null);
  assert.equal(maskGroupCss(docWith(), group({ mask: undefined })), null);
  assert.equal(maskGroupCss(docWith(), group({ width: "hug" })), null);
  // Un frame no es máscara aunque lleve la clave (normalizeMasks la quitaría).
  assert.equal(maskGroupCss(docWith(), group({ type: "frame" } as Partial<JavNode>)), null);
  assert.equal(maskGroupCss(docWith(), { id: "f", type: "frame", children: [] }), null);
});

test("isMaskChild: solo dentro de un grupo, con mask: true y tipo válido", () => {
  const m = { id: "m", type: "rect", mask: true } as JavNode;
  assert.equal(isMaskChild(m, "group"), true);
  assert.equal(isMaskChild(m, "none"), false);
  assert.equal(isMaskChild({ ...m, mask: false }, "group"), false);
  assert.equal(isMaskChild({ ...m, type: "text" }, "group"), false);
});

test("nodeStyle: grupo con clip-path y hijo máscara visibility: hidden (vector incluido)", () => {
  const doc = docWith([group({ x: 10 })]);
  const g = doc.pages[0].children[0];
  const s = nodeStyle(doc, g, "root");
  assert.match(String(s.clipPath), /^path\("M10 0/);
  assert.equal(nodeStyle(doc, g.children![0], "group").visibility, "hidden");
  assert.equal(nodeStyle(doc, g.children![1], "group").visibility, undefined);
  const star = { id: "s", type: "star", width: 40, height: 40, mask: true } as JavNode;
  assert.equal(nodeStyle(doc, star, "group").visibility, "hidden");
  // Oculta: display none y sin visibility; el grupo no recorta.
  const hidden = group({ visible: false });
  assert.equal(nodeStyle(doc, hidden.children![0], "group").visibility, undefined);
  assert.equal(nodeStyle(doc, hidden, "root").clipPath, undefined);
  // Grupo oculto: nada de recorte.
  assert.equal(nodeStyle(doc, group({}, { visible: false }), "root").clipPath, undefined);
});

test("documento sin máscaras: ni clip-path, ni mask-*, ni visibility", () => {
  const plain: JavNode = { id: "g", type: "group", children: [{ id: "a", type: "rect", width: 10, height: 10 }, { id: "b", type: "ellipse", width: 10, height: 10 }] };
  const doc = docWith([plain]);
  const keys = (o: object) => Object.keys(o).filter((k) => /clip|mask|visibility/i.test(k));
  assert.deepEqual(keys(nodeStyle(doc, plain, "root")), []);
  for (const c of plain.children!) assert.deepEqual(keys(nodeStyle(doc, c, "group")), []);
});
