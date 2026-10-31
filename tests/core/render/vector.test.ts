import assert from "node:assert/strict";
import { test } from "node:test";
import { PATH_D_SAFE } from "../../../src/core/model/path.ts";
import { vectorClipPath, vectorRender, vectorShadowFilter } from "../../../src/core/render/vector.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function doc(): JavDocument {
  return {
    format: "jav",
    version: 2,
    variables: {
      "jav.ink": { type: "color", value: "#14131A", axis: "Modo", values: { Oscuro: "#FFFFFF" } },
      "jav.w": { type: "number", value: 3 },
      "jav.grad": { type: "color", value: "linear-gradient(90deg, #ff0000 0%, #0000ff 100%)" },
    },
    themes: [{ name: "Modo", modes: ["Claro", "Oscuro"] }],
    pages: [{ id: "page-1", name: "Página 1", children: [] }],
  } as unknown as JavDocument;
}

const tri = (extra: Partial<JavNode> = {}): JavNode =>
  ({
    id: "t",
    type: "path",
    width: 24,
    height: 24,
    viewBox: [0, 0, 12, 12],
    paths: [{ points: [{ x: 6, y: 0 }, { x: 12, y: 12 }, { x: 0, y: 12 }], closed: true }],
    ...extra,
  }) as JavNode;

const line = (extra: Partial<JavNode> = {}): JavNode =>
  ({
    id: "l",
    type: "path",
    width: 100,
    height: 0,
    viewBox: [0, 0, 100, 0],
    paths: [{ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }] }],
    stroke: { color: "#000000", width: 2 },
    ...extra,
  }) as JavNode;

test("020 · vectorRender: null fuera de vectores", () => {
  assert.equal(vectorRender(doc(), { id: "r", type: "rect" }), null);
  assert.equal(vectorRender(doc(), { id: "f", type: "frame" }), null);
});

test("020 · relleno sólido: div absoluto con clip-path de la forma escalada a la caja", () => {
  const v = vectorRender(doc(), tri({ fill: "#ff0000" }))!;
  assert.equal(v.d, "M12 0 L24 24 L0 24 Z");
  assert.equal(v.clipPath, 'path("M12 0 L24 24 L0 24 Z")');
  assert.deepEqual(v.fill, { position: "absolute", inset: 0, background: "#ff0000", clipPath: 'path("M12 0 L24 24 L0 24 Z")' });
  assert.equal(v.layers, null);
  assert.deepEqual(v.strokes, []);
  assert.equal(v.hitWidth, 0);
  assert.deepEqual(v.hitPaths, ["M12 0 L24 24 L0 24 Z"]);
});

test("020 · evenodd en el clip-path; sin relleno → fill null", () => {
  const v = vectorRender(doc(), tri({ fillRule: "evenodd" }))!;
  assert.equal(v.fill, null);
  assert.equal(v.clipPath, 'path(evenodd, "M12 0 L24 24 L0 24 Z")');
  assert.equal(vectorClipPath("nonzero", "M0 0"), 'path("M0 0")');
});

test("020 · pintura en capas: degradado y fusión por capa en el mismo div", () => {
  const v = vectorRender(doc(), tri({
    fill: [
      { type: "solid", color: "#000000", opacity: 0.5, blendMode: "multiply" },
      { type: "linear", angle: 90, stops: [{ color: "#ff0000", position: 0 }, { color: "#0000ff", position: 1 }] },
    ] as unknown as string,
  }))!;
  assert.match(String(v.fill!.background), /^linear-gradient\(color-mix\(in srgb, #000000 50%, transparent\).*linear-gradient\(90deg, #ff0000 0%, #0000ff 100%\)$/);
  assert.equal(v.fill!.backgroundBlendMode, "multiply, normal");
  assert.equal(v.fill!.clipPath, v.clipPath);
});

test("020 · modo capas (imagen < 1): cada capa con clipPath y sin borderRadius", () => {
  const v = vectorRender(doc(), tri({
    fill: [{ type: "image", src: "https://example.com/a.png", opacity: 0.4 }, { type: "solid", color: "#00ff00" }] as unknown as string,
  }))!;
  assert.equal(v.fill, null);
  assert.equal(v.layers!.length, 2);
  for (const l of v.layers!) {
    assert.equal(l.clipPath, v.clipPath);
    assert.equal(l.borderRadius, undefined);
  }
  assert.equal(v.layers![1].opacity, 0.4);
});

test("020 · bordes centrados: align y sides se ignoran; orden de pintura de abajo arriba", () => {
  const v = vectorRender(doc(), tri({
    stroke: [
      { color: "#111111", width: 2, align: "inside", sides: ["top"] },
      { color: "#222222", width: 6, align: "outside" },
      { color: "#333333", width: 1, visible: false },
    ] as unknown as JavNode["stroke"],
  }))!;
  assert.deepEqual(v.strokes.map((s) => [s.color, s.width]), [["#222222", 6], ["#111111", 2]]);
  for (const s of v.strokes) {
    assert.equal(s.d, v.d);
    assert.equal(s.cap, "butt");
    assert.equal(s.join, "miter");
    assert.equal(s.dash, undefined);
  }
  assert.equal(v.hitWidth, 6);
});

test("020 · discontinuo 3w 2w y punteado 0 2w con remate redondo; ancho con variable", () => {
  const dashed = vectorRender(doc(), tri({ strokeCap: "square", strokeJoin: "bevel", stroke: { color: "#000000", width: 2, style: "dashed" } }))!;
  assert.deepEqual(dashed.strokes[0], { d: dashed.d, color: "#000000", width: 2, cap: "square", join: "bevel", dash: "6 4" });
  const dotted = vectorRender(doc(), tri({ stroke: { color: "#000000", width: "$jav.w", style: "dotted" } as JavNode["stroke"] }))!;
  assert.equal(dotted.strokes[0].width, 3);
  assert.equal(dotted.strokes[0].cap, "round");
  assert.equal(dotted.strokes[0].dash, "0 6");
});

test("020 · borde con ancho 0, no finito o color de degradado", () => {
  assert.deepEqual(vectorRender(doc(), tri({ stroke: { color: "#000000", width: 0 } }))!.strokes, []);
  const g = vectorRender(doc(), tri({ stroke: { color: "$jav.grad", width: 1 } }))!;
  assert.equal(g.strokes[0].color, "#ff0000");
});

test("020 · colores con los modos del nodo (variables por eje)", () => {
  const n = tri({ fill: "$jav.ink", stroke: { color: "$jav.ink", width: 1 } });
  assert.equal(vectorRender(doc(), n)!.strokes[0].color, "#14131A");
  const dark = vectorRender(doc(), n, { Modo: "Oscuro" })!;
  assert.equal(dark.strokes[0].color, "#FFFFFF");
  assert.equal(dark.fill!.background, "#FFFFFF");
});

test("020 · remates: triángulo relleno con el color del primer borde y trazo acortado", () => {
  const v = vectorRender(doc(), line({ endArrow: "triangle", strokeCap: "round", stroke: [{ color: "#ff0000", width: 2 }, { color: "#00ff00", width: 4 }] as unknown as JavNode["stroke"] }))!;
  assert.equal(v.arrows.length, 1);
  const a = v.arrows[0];
  assert.equal(a.fill, "#ff0000");
  assert.equal(a.stroke, null);
  assert.equal(a.width, 0);
  assert.match(a.d, /^M100 0 /);
  assert.match(a.d, / Z$/);
  // El trazo acaba 2·sw antes de la punta para que no asome.
  for (const s of v.strokes) assert.equal(s.d, "M0 0 L96 0");
  // El hit-test usa la línea entera.
  assert.deepEqual(v.hitPaths, ["M0 0 L100 0"]);
});

test("020 · remates de trazo (line, bar) y en los dos extremos", () => {
  const v = vectorRender(doc(), line({ startArrow: "bar", endArrow: "line", strokeJoin: "round" }))!;
  assert.equal(v.arrows.length, 2);
  for (const a of v.arrows) {
    assert.equal(a.fill, null);
    assert.equal(a.stroke, "#000000");
    assert.equal(a.width, 2);
    assert.equal(a.join, "round");
  }
  assert.equal(v.strokes[0].d, "M0 0 L100 0");
});

test("020 · sin borde visible no hay remates; subtrayectos cerrados no llevan", () => {
  assert.deepEqual(vectorRender(doc(), line({ stroke: undefined, endArrow: "triangle" }))!.arrows, []);
  assert.deepEqual(vectorRender(doc(), line({ stroke: { color: "#000000", width: 2, visible: false }, endArrow: "triangle" }))!.arrows, []);
  assert.deepEqual(vectorRender(doc(), tri({ stroke: { color: "#000000", width: 2 }, endArrow: "triangle" }))!.arrows, []);
});

test("020 · polígono y estrella: geometría generada y radio de esquina", () => {
  const p = vectorRender(doc(), { id: "p", type: "polygon", width: 100, height: 100, fill: "#000000" } as JavNode)!;
  assert.equal(p.fillRule, "nonzero");
  assert.match(p.d, /^M50 0 L/);
  assert.equal((p.d.match(/L/g) ?? []).length, 2);
  const r = vectorRender(doc(), { id: "p2", type: "polygon", width: 100, height: 100, radius: 8 } as JavNode)!;
  assert.match(r.d, /C/);
  const s = vectorRender(doc(), { id: "s", type: "star", width: 100, height: 100, pointCount: 6 } as JavNode)!;
  assert.equal((s.d.match(/L/g) ?? []).length, 11);
});

test("020 · alfabeto seguro en d, clipPath y hitPaths aunque el documento venga manipulado", () => {
  const evil = tri({
    paths: [
      { points: [{ x: 1e300, y: -0 }, { x: "1);background:url(x)" as unknown as number, y: 2 }, { x: 3, y: 4, in: [NaN, 1] as [number, number] }, { x: 5, y: 6 }] },
      { points: "nope" as unknown as [] },
      { points: [{ x: 1, y: 1 }] },
    ],
    viewBox: undefined,
  });
  const v = vectorRender(doc(), evil)!;
  assert.ok(v.d.length > 0);
  assert.match(v.d, PATH_D_SAFE);
  for (const h of v.hitPaths) assert.match(h, PATH_D_SAFE);
  assert.equal(v.clipPath, `path("${v.d}")`);
  // Sin geometría: nada que pintar.
  const empty = vectorRender(doc(), tri({ paths: [], fill: "#000000", stroke: { color: "#000000", width: 1 } }))!;
  assert.equal(empty.d, "");
  assert.equal(empty.fill, null);
  assert.deepEqual(empty.strokes, []);
});

test("020 · desenfoque de fondo en el div del relleno, recortado a la forma", () => {
  const v = vectorRender(doc(), tri({ fill: "#ffffff80", backdropBlur: 12 }))!;
  assert.equal(v.fill!.backdropFilter, "blur(12px)");
  assert.equal(v.fill!.clipPath, v.clipPath);
  const bare = vectorRender(doc(), tri({ backdropBlur: 4 }))!;
  assert.deepEqual(bare.fill, { position: "absolute", inset: 0, backdropFilter: "blur(4px)", WebkitBackdropFilter: "blur(4px)", clipPath: bare.clipPath });
});

test("020 · vectorShadowFilter: exteriores visibles, sin extensión ni interiores", () => {
  const n = tri({
    shadow: [
      { x: 0, y: 4, blur: 8, spread: 6, color: "#00000040" },
      { x: 1, y: 1, blur: 0, color: "#ff0000", inset: true },
      { x: 2, y: 2, blur: 2, color: "#00ff00", visible: false },
      { x: -1, y: 2.345, blur: 3, color: "$jav.ink" },
    ] as unknown as JavNode["shadow"],
  });
  assert.equal(vectorShadowFilter(doc(), n), "drop-shadow(0px 4px 8px #00000040) drop-shadow(-1px 2.35px 3px #14131A)");
  assert.equal(vectorShadowFilter(doc(), tri()), "");
});

test("020 · línea recta (alto o ancho 0): el <svg> y su viewBox miden al menos 1 px", () => {
  const h = vectorRender(doc(), line({ endArrow: "triangle" }))!;
  assert.equal(h.width, 100);
  assert.equal(h.height, 0);
  assert.equal(h.svgWidth, 100);
  assert.equal(h.svgHeight, 1);
  // La flecha sigue existiendo y el tramo acortado sigue recto.
  assert.equal(h.arrows.length, 1);
  assert.equal(h.strokes[0].d, "M0 0 L96 0");

  const v = vectorRender(doc(), line({ width: 0, height: 80, viewBox: [0, 0, 0, 80], paths: [{ points: [{ x: 0, y: 0 }, { x: 0, y: 80 }] }] }))!;
  assert.equal(v.svgWidth, 1);
  assert.equal(v.svgHeight, 80);
  // Con caja normal, el svg mide lo mismo que la caja.
  const t = vectorRender(doc(), tri())!;
  assert.equal(t.svgWidth, 24);
  assert.equal(t.svgHeight, 24);
});
