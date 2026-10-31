import assert from "node:assert/strict";
import { test } from "node:test";
import { nodeMatrix, multiply } from "../../../../src/core/model/transform.ts";
import type { JavDocument, JavNode, SubPath } from "../../../../src/core/model/types.ts";
import { insertPoint } from "../../../../src/core/operations/pathEdit.ts";
import { cubicAt, segmentsOf } from "../../../../src/core/model/path.ts";
import {
  allRefs,
  boxToScreen,
  clampRefs,
  constrain45,
  constrainAxis,
  editablePaths,
  hitTest,
  openEndpoint,
  otherEndpoint,
  pathReplacement,
  pathsToScreen,
  penPoint,
  screenDeltaToBox,
  screenToBox,
  toggleRef,
  visibleHandles,
  visiblePointRefs,
  type EditFrame,
} from "../../../../src/editor/features/canvas/pathEditModel.ts";

const near = (a: { x: number; y: number }, b: { x: number; y: number }, eps = 1e-6) =>
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) < eps, `${JSON.stringify(a)} ≈ ${JSON.stringify(b)}`);

const frame = (over: Partial<EditFrame> = {}): EditFrame => ({ cx: 300, cy: 200, w: 100, h: 50, zoom: 1, m: [1, 0, 0, 1], ...over });

test("pantalla ↔ caja sin giro: esquina superior izquierda y zoom", () => {
  const f = frame({ zoom: 2 });
  // Caja de 100 × 50 a zoom 2 = 200 × 100 en pantalla, centrada en (300, 200).
  near(boxToScreen(f, { x: 0, y: 0 }), { x: 200, y: 150 });
  near(boxToScreen(f, { x: 100, y: 50 }), { x: 400, y: 250 });
  near(screenToBox(f, { x: 250, y: 175 }), { x: 25, y: 12.5 });
  near(screenDeltaToBox(f, { x: 10, y: -4 }), { x: 5, y: -2 });
});

test("pantalla ↔ caja girada 30° y volteada: ida y vuelta y orientación", () => {
  const m = multiply(nodeMatrix({ rotation: 30, flipX: true }), [1, 0, 0, 1]);
  const f = frame({ m, zoom: 0.5 });
  for (const p of [{ x: 0, y: 0 }, { x: 100, y: 50 }, { x: 37.5, y: 12 }]) near(screenToBox(f, boxToScreen(f, p)), p);
  // El centro de la caja cae en el centro de pantalla, gire como gire.
  near(boxToScreen(f, { x: 50, y: 25 }), { x: 300, y: 200 });
  // Volteado en X: el borde derecho de la caja queda a la izquierda del centro (antes de girar).
  const right = boxToScreen(frame({ m: nodeMatrix({ flipX: true }) }), { x: 100, y: 25 });
  assert.ok(right.x < 300);
  // Un desplazamiento en pantalla vuelve a la caja deshaciendo giro, volteo y zoom.
  const d = screenDeltaToBox(f, { x: 10, y: 0 });
  near(boxToScreen(f, { x: 50 + d.x, y: 25 + d.y }), { x: 310, y: 200 });
});

test("pathsToScreen transforma manejadores: el t de una cúbica vale igual en pantalla y en la caja", () => {
  const paths: SubPath[] = [{ points: [{ x: 0, y: 0, out: [30, 0] }, { x: 100, y: 50, in: [-30, 0] }] }];
  const f = frame({ m: nodeMatrix({ rotation: 30 }), zoom: 1.5 });
  const sp = pathsToScreen(f, paths);
  const sb = segmentsOf(paths[0]!, 0)[0]!;
  const ss = segmentsOf(sp[0]!, 0)[0]!;
  for (const t of [0.2, 0.5, 0.8]) near(boxToScreen(f, cubicAt(sb, t)), cubicAt(ss, t), 1e-6);
});

const square: SubPath[] = [
  {
    points: [
      { x: 0, y: 0 },
      { x: 100, y: 0, in: [-20, 0], out: [0, 20], type: "smooth" },
      { x: 100, y: 50 },
      { x: 0, y: 50 },
    ],
    closed: true,
  },
];

test("hit: manejador > punto > tramo", () => {
  const f = frame();
  const sp = pathsToScreen(f, square);
  const p1 = sp[0]!.points[1]!;
  // Con el punto 1 seleccionado su manejador de salida está a 20 px: sobre él gana el manejador.
  const onHandle = { x: p1.x + 0, y: p1.y + 20 };
  assert.deepEqual(hitTest(sp, onHandle, [{ sub: 0, point: 1 }]), { kind: "handle", ref: { sub: 0, point: 1 }, which: "out" });
  // Sin selección los manejadores no se ven ni se pulsan: ahí hay tramo (el borde derecho curvo).
  assert.equal(hitTest(sp, onHandle, [])?.kind, "segment");
  // Un manejador encima de un punto gana al punto.
  const short: SubPath[] = [{ points: [{ x: 0, y: 0, out: [2, 0] }, { x: 100, y: 0 }] }];
  const ssp = pathsToScreen(f, short);
  const a = ssp[0]!.points[0]!;
  assert.equal(hitTest(ssp, { x: a.x + 2, y: a.y }, [{ sub: 0, point: 0 }])?.kind, "handle");
  // El punto gana al tramo que pasa por él.
  const p0 = sp[0]!.points[0]!;
  assert.deepEqual(hitTest(sp, { x: p0.x + 1, y: p0.y + 1 }, []), { kind: "point", ref: { sub: 0, point: 0 } });
  // A mitad del lado de arriba hay tramo, con t de la cúbica.
  const seg = hitTest(sp, { x: p0.x + 40, y: p0.y + 3 }, []);
  assert.equal(seg?.kind, "segment");
  if (seg?.kind === "segment") {
    assert.equal(seg.index, 0);
    // insertPoint con ese t deja el punto nuevo donde se ve el fantasma.
    const next = insertPoint(square, seg.sub, seg.index, seg.t);
    near(boxToScreen(f, next[0]!.points[1]!), seg.point, 1e-6);
  }
  // Lejos de todo, nada; y la Pluma no mira tramos.
  assert.equal(hitTest(sp, { x: p0.x + 40, y: p0.y + 25 }, []), null);
  assert.equal(hitTest(sp, { x: p0.x + 40, y: p0.y + 3 }, [], { segments: false }), null);
});

test("hit: tolerancias en px de pantalla, iguales a cualquier zoom", () => {
  for (const zoom of [0.25, 1, 4]) {
    const f = frame({ zoom });
    const sp = pathsToScreen(f, square);
    const p0 = sp[0]!.points[0]!;
    assert.equal(hitTest(sp, { x: p0.x + 5, y: p0.y }, [])?.kind, "point", `zoom ${zoom}: 5 px dentro`);
    // A 7 px del punto (fuera de los 6) sigue sobre el tramo de arriba si es lo bastante largo, nunca sobre el punto.
    assert.notEqual(hitTest(sp, { x: p0.x + 7, y: p0.y + 7 }, [])?.kind, "point", `zoom ${zoom}: 7 px fuera`);
    const mid = { x: (sp[0]!.points[0]!.x + sp[0]!.points[1]!.x) / 2, y: p0.y };
    assert.equal(hitTest(sp, { x: mid.x, y: mid.y + 5.5 }, [])?.kind, "segment", `zoom ${zoom}: tramo a 5.5 px`);
    assert.equal(hitTest(sp, { x: mid.x, y: mid.y - 6.5 }, []), null, `zoom ${zoom}: tramo a 6.5 px`);
  }
});

test("hit: con la capa girada, la tolerancia se mide en pantalla", () => {
  const f = frame({ m: nodeMatrix({ rotation: 30, flipY: true }), zoom: 2 });
  const sp = pathsToScreen(f, square);
  const p2 = boxToScreen(f, { x: 100, y: 50 });
  assert.deepEqual(hitTest(sp, { x: p2.x + 3, y: p2.y - 3 }, []), { kind: "point", ref: { sub: 0, point: 2 } });
});

test("visibleHandles: los del punto seleccionado y el del vecino en el tramo compartido", () => {
  const paths: SubPath[] = [
    {
      points: [
        { x: 0, y: 0, out: [10, 0] },
        { x: 50, y: 0, in: [-10, 0], out: [10, 0], type: "smooth" },
        { x: 100, y: 0, in: [-10, 0], out: [10, 10] },
      ],
    },
  ];
  assert.deepEqual(visibleHandles(paths, []), []);
  assert.deepEqual(visibleHandles(paths, [{ sub: 0, point: 1 }]), [
    { ref: { sub: 0, point: 1 }, which: "in" },
    { ref: { sub: 0, point: 1 }, which: "out" },
    { ref: { sub: 0, point: 0 }, which: "out" },
    { ref: { sub: 0, point: 2 }, which: "in" },
  ]);
  // El extremo seleccionado: su salida y la entrada del vecino (el `out` del 2 no tiene tramo: abierto).
  assert.deepEqual(visibleHandles(paths, [{ sub: 0, point: 2 }]), [
    { ref: { sub: 0, point: 2 }, which: "in" },
    { ref: { sub: 0, point: 2 }, which: "out" },
    { ref: { sub: 0, point: 1 }, which: "out" },
  ]);
});

test("visiblePointRefs: más de 500 puntos, solo los subtrayectos con selección", () => {
  const big: SubPath[] = [0, 1].map((k) => ({ points: Array.from({ length: 300 }, (_, i) => ({ x: i, y: k * 10 })) }));
  assert.equal(visiblePointRefs(big, []).length, 0);
  const vis = visiblePointRefs(big, [{ sub: 1, point: 4 }]);
  assert.equal(vis.length, 300);
  assert.ok(vis.every((r) => r.sub === 1));
  assert.equal(visiblePointRefs(square, []).length, 4);
});

test("selección de puntos: alternar, recortar y todos", () => {
  assert.deepEqual(toggleRef([{ sub: 0, point: 1 }], { sub: 0, point: 1 }), []);
  assert.deepEqual(toggleRef([], { sub: 0, point: 1 }), [{ sub: 0, point: 1 }]);
  assert.deepEqual(clampRefs(square, [{ sub: 0, point: 3 }, { sub: 0, point: 4 }, { sub: 1, point: 0 }, { sub: 0, point: 3 }]), [{ sub: 0, point: 3 }]);
  assert.equal(allRefs(square).length, 4);
});

test("openEndpoint y otherEndpoint (Pluma dentro del modo)", () => {
  const open: SubPath[] = [{ points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }] }];
  assert.deepEqual(openEndpoint(open, [{ sub: 0, point: 2 }]), { sub: 0, atStart: false });
  assert.deepEqual(openEndpoint(open, [{ sub: 0, point: 0 }]), { sub: 0, atStart: true });
  assert.equal(openEndpoint(open, [{ sub: 0, point: 1 }]), null);
  assert.equal(openEndpoint(open, [{ sub: 0, point: 0 }, { sub: 0, point: 2 }]), null);
  assert.equal(openEndpoint(square, [{ sub: 0, point: 0 }]), null);
  assert.deepEqual(otherEndpoint(open, { sub: 0, atStart: false }), { sub: 0, point: 0 });
  assert.deepEqual(otherEndpoint(open, { sub: 0, atStart: true }), { sub: 0, point: 2 });
});

test("restricciones de Mayús y punto de Pluma", () => {
  near(constrain45({ x: 0, y: 0 }, { x: 10, y: 1 }), { x: 10, y: 0 });
  const d = constrain45({ x: 0, y: 0 }, { x: 10, y: 9 });
  assert.ok(Math.abs(d.x - d.y) < 1e-9);
  assert.deepEqual(constrainAxis({ x: 3, y: -7 }), { x: 0, y: -7 });
  assert.deepEqual(penPoint({ x: 5, y: 5 }, null, false), { x: 5, y: 5 });
  assert.deepEqual(penPoint({ x: 5, y: 5 }, { x: 4, y: 0 }, false), { x: 5, y: 5, out: [4, 0], in: [-4, 0], type: "smooth" });
  assert.deepEqual(penPoint({ x: 5, y: 5 }, { x: 4, y: 0 }, true), { x: 5, y: 5, out: [4, 0] });
});

const doc = (children: JavNode[]): JavDocument => ({ version: 2, pages: [{ id: "p", name: "P", children }] }) as unknown as JavDocument;

test("editablePaths: viewBox de un trazado estirado y contorno de un rect con radio", () => {
  const path: JavNode = { id: "a", type: "path", width: 200, height: 100, viewBox: [0, 0, 20, 10], paths: [{ points: [{ x: 0, y: 0 }, { x: 20, y: 10 }] }] };
  const d = doc([path]);
  const p = editablePaths(d, path, 200, 100)!;
  near(p[0]!.points[1]!, { x: 200, y: 100 });
  const rect: JavNode = { id: "r", type: "rect", width: 100, height: 50, radius: 10 };
  const r = editablePaths(doc([rect]), rect, 100, 50)!;
  assert.equal(r.length, 1);
  assert.ok(r[0]!.closed);
  assert.ok(r[0]!.points.length > 4, "las esquinas redondeadas tienen curvas");
  assert.equal(editablePaths(d, { id: "t", type: "text" }, 10, 10), null);
});

test("pathReplacement: mismo id y estilo, sin claves de la forma", () => {
  const rect = { id: "r", type: "rect", name: "Caja", x: 4, y: 5, width: 100, height: 50, radius: 10, fill: "#fff", stroke: { color: "#000", width: 2 }, rotation: 30 } as JavNode;
  const out = pathReplacement(rect, { paths: [], viewBox: [0, 0, 1, 1], width: 1, height: 1, x: 9 });
  assert.equal(out.id, "r");
  assert.equal(out.type, "path");
  assert.equal(out.radius, undefined);
  assert.equal(out.fill, "#fff");
  assert.equal(out.rotation, 30);
  assert.equal(out.x, 9);
  assert.equal(out.y, 5);
  assert.equal(out.fillRule, "nonzero");
});
