import assert from "node:assert/strict";
import { test } from "node:test";
import type { GradientStop } from "../../../../src/core/model/types.ts";
import {
  addStopAt,
  addStopBlocker,
  dragPosition,
  interpolateColor,
  largestGapMidpoint,
  moveStop,
  normalizeStops,
  parseCssGradient,
  stopBinding,
  removeStop,
  removeStopBlocker,
  reverseStops,
  rotate90,
  setStopColor,
  stepFor,
  stopValueText,
} from "../../../../src/editor/features/inspector/gradientModel.ts";

const two: GradientStop[] = [
  { color: "#000000", position: 0 },
  { color: "#ffffff", position: 1 },
];

test("interpolateColor: hex ↔ rgb, alfa premultiplicado y null con $variable", () => {
  assert.equal(interpolateColor("#000000", "#ffffff", 0.5), "#808080");
  assert.equal(interpolateColor("#f00", "rgb(0, 0, 255)", 0), "#ff0000");
  assert.equal(interpolateColor("rgb(255 0 0)", "#0000ff", 1), "#0000ff");
  assert.equal(interpolateColor("#ff0000", "transparent", 0.5), "rgba(255, 0, 0, 0.5)", "transparent no ensucia hacia el negro");
  assert.equal(interpolateColor("rgba(0,0,0,0)", "transparent", 0.5), "transparent");
  assert.equal(interpolateColor("$jav.violet", "#fff", 0.5), null);
  assert.equal(interpolateColor("red", "#fff", 0.5), null);
});

test("addStopAt: interpola, ordena, selecciona la nueva y respeta 16", () => {
  const added = addStopAt(two, 0.5)!;
  assert.deepEqual(added.stops, [two[0], { color: "#808080", position: 0.5 }, two[1]]);
  assert.equal(added.index, 1);
  const withVar = addStopAt([{ color: "$jav.violet", position: 0 }, { color: "#fff", position: 1 }], 0.25)!;
  assert.deepEqual(withVar.stops[1], { color: "$jav.violet", position: 0.25 }, "con $variable copia la de la izquierda");
  const before = addStopAt([{ color: "#111", position: 0.5 }, { color: "#222", position: 1 }], 0.1)!;
  assert.deepEqual(before.stops[0], { color: "#111", position: 0.1 }, "sin vecina izquierda copia la derecha");
  assert.equal(before.index, 0);
  const sixteen = Array.from({ length: 16 }, (_, i) => ({ color: "#000", position: i / 15 }));
  assert.equal(addStopAt(sixteen, 0.5), null);
  assert.equal(addStopBlocker(sixteen), "Máximo 16 paradas");
  assert.equal(addStopBlocker(two), null);
});

test("largestGapMidpoint: punto medio del hueco mayor entre paradas", () => {
  assert.equal(largestGapMidpoint(two), 0.5);
  const three = [
    { color: "#000", position: 0 },
    { color: "#888", position: 0.2 },
    { color: "#fff", position: 1 },
  ];
  assert.equal(largestGapMidpoint(three), 0.6);
  assert.equal(largestGapMidpoint([three[2], three[0], three[1]]), 0.6, "ordena antes de medir");
  assert.equal(largestGapMidpoint([{ color: "#000", position: 0 }, { color: "#111", position: 0.5 }, { color: "#fff", position: 1 }]), 0.25, "a igualdad, el primero");
  assert.equal(largestGapMidpoint([{ color: "#000", position: 0.1 }, { color: "#fff", position: 0.4 }]), 0.25);
});

test("moveStop, removeStop y setStopColor", () => {
  const three = addStopAt(two, 0.5)!.stops;
  const moved = moveStop(three, 0, 0.75);
  assert.deepEqual(moved.stops.map((s) => s.position), [0.5, 0.75, 1]);
  assert.equal(moved.index, 1);
  assert.equal(moveStop(three, 1, 1.4).stops[2]!.position, 1, "se ajusta a 0–1");
  assert.deepEqual(removeStop(three, 1), two);
  assert.equal(removeStop(two, 0), null);
  assert.equal(removeStopBlocker(two), "Un degradado necesita al menos 2 paradas");
  assert.deepEqual(setStopColor(two, 1, "$jav.violet")![1], { color: "$jav.violet", position: 1 });
  assert.equal(setStopColor(two, 1, "linear-gradient(#000, #fff)"), null, "una parada no puede ser un degradado");
});

test("stepFor y dragPosition: teclado y arrastre", () => {
  assert.equal(stepFor("ArrowRight", false, 0.35), 0.36);
  assert.equal(stepFor("ArrowRight", true, 0.35), 0.45);
  assert.equal(stepFor("ArrowLeft", true, 0.05), 0);
  assert.equal(stepFor("ArrowRight", false, 1), 1);
  assert.equal(stepFor("Home", false, 0.5), 0);
  assert.equal(stepFor("End", true, 0.5), 1);
  assert.equal(stepFor("Delete", false, 0.5), null);
  assert.equal(dragPosition(0.333, false), 0.33);
  assert.equal(dragPosition(0.333, true), 0.35);
  assert.equal(dragPosition(-0.2, false), 0);
});

test("rotate90, reverseStops, normalizeStops y texto del asa", () => {
  assert.equal(rotate90({ type: "linear" }), 270);
  assert.equal(rotate90({ type: "linear", angle: 300 }), 30);
  assert.equal(rotate90({ type: "angular" }), 90);
  assert.deepEqual(reverseStops([{ color: "#a", position: 0 }, { color: "#b", position: 0.3 }, { color: "#c", position: 1 }]), [
    { color: "#c", position: 0 },
    { color: "#b", position: 0.7 },
    { color: "#a", position: 1 },
  ]);
  assert.deepEqual(normalizeStops({ type: "linear", stops: ["#a", "#b", "#c"] }), [
    { color: "#a", position: 0 },
    { color: "#b", position: 0.5 },
    { color: "#c", position: 1 },
  ]);
  assert.equal(stopValueText({ color: "#ff7a45", position: 0.35 }), "35 %, #FF7A45");
});

test("parseCssGradient: lineal con grados y con «to <lado>»", () => {
  assert.deepEqual(parseCssGradient("linear-gradient(135deg, #aaaaaa 0%, #bbbbbb 100%)"), {
    type: "linear",
    angle: 135,
    stops: [{ color: "#aaaaaa", position: 0 }, { color: "#bbbbbb", position: 1 }],
  });
  assert.deepEqual(parseCssGradient("linear-gradient(to right, rgb(0, 0, 0), rgba(255, 255, 255, 0.5))"), {
    type: "linear",
    angle: 90,
    stops: [{ color: "rgb(0, 0, 0)", position: 0 }, { color: "rgba(255, 255, 255, 0.5)", position: 1 }],
  });
  assert.deepEqual(parseCssGradient("linear-gradient(#000, #888, #fff)")!.stops.map((s) => s.position), [0, 0.5, 1]);
  assert.equal(parseCssGradient("linear-gradient(to bottom, #000, #fff)")!.angle, undefined, "180° es el de por defecto");
  assert.equal(parseCssGradient("linear-gradient(0.25turn, #000, #fff)")!.angle, 90);
  assert.deepEqual(parseCssGradient("linear-gradient(#000 0%, #444, #888, #fff 90%)")!.stops.map((s) => s.position), [0, 0.3, 0.6, 0.9]);
  assert.equal(parseCssGradient("linear-gradient(90deg, $jav.violet, #fff)")!.stops[0]!.color, "$jav.violet");
});

test("parseCssGradient: radial y angular simples", () => {
  assert.deepEqual(parseCssGradient("radial-gradient(#ffffff, #000000)"), {
    type: "radial",
    stops: [{ color: "#ffffff", position: 0 }, { color: "#000000", position: 1 }],
  });
  assert.deepEqual(parseCssGradient("radial-gradient(circle at 30% 40%, #fff 10%, #000 80%)"), {
    type: "radial",
    center: [0.3, 0.4],
    stops: [{ color: "#fff", position: 0.1 }, { color: "#000", position: 0.8 }],
  });
  assert.deepEqual(parseCssGradient("conic-gradient(from 45deg at left top, #f00, #00f)"), {
    type: "angular",
    angle: 45,
    center: [0, 0],
    stops: [{ color: "#f00", position: 0 }, { color: "#00f", position: 1 }],
  });
});

test("parseCssGradient: null con lo que no sabe leer", () => {
  for (const css of [
    "repeating-linear-gradient(45deg, #000 0 10px, #fff 10px 20px)",
    "linear-gradient(#000)",
    "linear-gradient(#000 10px, #fff 20px)",
    "linear-gradient(#000 10% 20%, #fff)",
    "radial-gradient(closest-side, #000, #fff)",
    "radial-gradient(ellipse 50% 50% at center, #000, #fff)",
    "linear-gradient(to nowhere, #000, #fff)",
    "linear-gradient(#000, url(x.png))",
    "linear-gradient(#000, #fff), linear-gradient(#fff, #000)",
    "#ffffff",
    "algo raro",
  ])
    assert.equal(parseCssGradient(css), null, css);
});

test("stopBinding: si otro editor quita o reordena paradas, la misma posición ya no es la misma parada", () => {
  const stops = [{ color: "#000000", position: 0 }, { color: "#ff0000", position: 0.5 }, { color: "#ffffff", position: 1 }];
  const bound = stopBinding("linear", stops, 1);
  assert.equal(stopBinding("linear", stops.map((s) => ({ ...s })), 1), bound, "mismo contenido: sigue ligada");
  assert.notEqual(stopBinding("linear", [stops[0]!, stops[2]!], 1), bound, "quitada la de en medio");
  assert.notEqual(stopBinding("linear", [stops[0]!, { color: "#00ff00", position: 0.25 }, stops[1]!, stops[2]!], 1), bound, "otra se coló delante");
  assert.notEqual(stopBinding("linear", [stops[0]!, { ...stops[1]!, color: "#0000ff" }, stops[2]!], 1), bound, "cambió su color");
  assert.notEqual(stopBinding("radial", stops, 1), bound, "otro tipo de degradado");
  assert.equal(stopBinding("linear", [], 0), "linear|0|0|null");
});
