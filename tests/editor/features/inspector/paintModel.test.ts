import assert from "node:assert/strict";
import { test } from "node:test";
import type { Fill, JavDocument, ThemeAxis, Variable } from "../../../../src/core/model/types.ts";
import {
  BLEND_LABELS,
  BLEND_OPTIONS,
  IMAGE_ERRORS,
  addPaint,
  addPaintBlocker,
  convertPaint,
  fillRows,
  imageCount,
  imageError,
  imageMime,
  moveAnnouncement,
  movePaint,
  removePaint,
  replacePaint,
  setPaintBlend,
  setPaintOpacity,
  togglePaint,
} from "../../../../src/editor/features/inspector/paintModel.ts";

const MODO: ThemeAxis = { id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] };
const docOf = (variables: Record<string, Variable> = {}, themes?: ThemeAxis[]): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables,
  ...(themes ? { themes } : {}),
  pages: [{ id: "p1", name: "Página 1", children: [] }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});

const IMG = "data:image/png;base64,iVBORw0KGgo=";
const three: Fill = [
  { type: "image", src: IMG },
  { type: "linear", angle: 135, stops: ["$jav.violet", "#ff7a45"] },
  { type: "solid", color: "#ff0000", opacity: 0.4 },
];

test("fillRows: etiquetas, aria-label, opacidad y ojo, la de arriba primero", () => {
  const rows = fillRows({ fill: three }, docOf());
  assert.deepEqual(
    rows.map((r) => r.ariaLabel),
    ["Editar relleno 1: imagen", "Editar relleno 2: degradado lineal", "Editar relleno 3: #FF0000"],
  );
  assert.deepEqual(rows.map((r) => r.label), ["Imagen · Rellenar", "Lineal", "#FF0000"]);
  assert.deepEqual(rows.map((r) => r.opacity), [100, 100, 40]);
  assert.equal(rows[2]!.kind, "solid");
  const hidden = fillRows({ fill: [{ type: "radial", stops: ["#000", "#fff"], visible: false }, { type: "image", src: IMG, fit: "stretch" }] }, docOf());
  assert.equal(hidden[0]!.hidden, true);
  assert.equal(hidden[0]!.ariaLabel, "Editar relleno 1: degradado radial");
  assert.equal(hidden[1]!.label, "Imagen · Estirar");
});

test("fillRows: forma simple, $variable y degradado CSS (también a través de su variable con el tema)", () => {
  assert.deepEqual(fillRows({}, docOf()), []);
  const simple = fillRows({ fill: "$jav.surface" }, docOf());
  assert.equal(simple.length, 1);
  assert.equal(simple[0]!.label, "$jav.surface");
  assert.equal(simple[0]!.ariaLabel, "Editar relleno 1: $jav.surface");

  const css = fillRows({ fill: [{ type: "solid", color: "linear-gradient(90deg, #000, #fff)", opacity: 0.5 }] }, docOf());
  assert.equal(css[0]!.kind, "css");
  assert.equal(css[0]!.label, "Degradado CSS");
  assert.equal(css[0]!.tip, "linear-gradient(90deg, #000, #fff)");
  assert.equal(css[0]!.opacityIgnored, true);

  const doc = docOf({ g: { type: "color", value: "#111111", axis: "modo", values: { oscuro: "linear-gradient(#000, #fff)" } } }, [MODO]);
  assert.equal(fillRows({ fill: "$g" }, doc)[0]!.kind, "solid");
  const dark = fillRows({ fill: "$g" }, doc, { modo: "oscuro" })[0]!;
  assert.equal(dark.kind, "css");
  assert.equal(dark.label, "$g");
});

test("addPaint: arriba; el primero usa $jav.surface si existe; tope de 8", () => {
  const withSurface = docOf({ "jav.surface": { type: "color", value: "#ffffff" } });
  assert.equal(addPaint(undefined, withSurface), "$jav.surface");
  assert.equal(addPaint(undefined, docOf()), "#D9D9D9");
  assert.deepEqual(addPaint("#fff", withSurface), ["#D9D9D9", "#fff"]);
  const eight = Array.from({ length: 8 }, (_, i) => `#00000${i}`);
  assert.equal(addPaintBlocker(eight), "Máximo 8 rellenos");
  assert.equal(addPaintBlocker(eight.slice(1)), null);
  assert.deepEqual(addPaint(eight, docOf()), eight);
});

test("quitar, mover, ocultar, opacidad y fusión devuelven el fill compacto", () => {
  assert.equal(removePaint("#fff", 0), null);
  assert.equal(removePaint(["#000", "#fff"], 0), "#fff");
  assert.deepEqual(movePaint(["#a00", "#0a0", "#00a"], 0, 1), ["#0a0", "#a00", "#00a"]);
  assert.deepEqual(movePaint(["#a00", "#0a0"], 0, -1), ["#a00", "#0a0"], "fuera de rango no cambia");
  assert.equal(moveAnnouncement(1, 3), "Relleno movido a la posición 2 de 3");

  assert.deepEqual(togglePaint("#fff", 0), [{ type: "solid", color: "#fff", visible: false }]);
  assert.equal(togglePaint([{ type: "solid", color: "#fff", visible: false }], 0), "#fff");

  assert.deepEqual(setPaintOpacity("#fff", 0, 40), [{ type: "solid", color: "#fff", opacity: 0.4 }]);
  assert.equal(setPaintOpacity([{ type: "solid", color: "#fff", opacity: 0.4 }], 0, 100), "#fff", "100 % quita la clave");
  assert.deepEqual(setPaintOpacity("#fff", 0, -20), [{ type: "solid", color: "#fff", opacity: 0 }]);

  assert.deepEqual(setPaintBlend("#fff", 0, "multiply"), [{ type: "solid", color: "#fff", blendMode: "multiply" }]);
  assert.equal(setPaintBlend([{ type: "solid", color: "#fff", blendMode: "multiply" }], 0, "normal"), "#fff");

  assert.deepEqual(replacePaint(["#000", "#fff"], 1, { type: "linear", stops: [{ color: "#000", position: 0 }, { color: "#fff", position: 1 }] }), [
    "#000",
    { type: "linear", stops: [{ color: "#000", position: 0 }, { color: "#fff", position: 1 }] },
  ]);
});

test("convertPaint entre tipos", () => {
  assert.deepEqual(convertPaint({ type: "solid", color: "#ff0000", opacity: 0.5 }, "linear"), {
    type: "linear",
    stops: [{ color: "#ff0000", position: 0 }, { color: "transparent", position: 1 }],
    opacity: 0.5,
  });
  assert.deepEqual(convertPaint({ type: "linear", angle: 45, stops: ["#a00", "#00a"] }, "solid"), { type: "solid", color: "#a00" });
  assert.deepEqual(convertPaint({ type: "linear", angle: 45, stops: ["#a00", "#00a"] }, "angular"), {
    type: "angular",
    angle: 45,
    stops: [{ color: "#a00", position: 0 }, { color: "#00a", position: 1 }],
  });
  assert.deepEqual(convertPaint({ type: "radial", center: [0.2, 0.3], size: [1, 1], tile: [5, 5], colorSpace: "oklab", stops: ["#a00", "#00a"] }, "linear"), {
    type: "linear",
    tile: [5, 5], colorSpace: "oklab",
    stops: [{ color: "#a00", position: 0 }, { color: "#00a", position: 1 }],
  });
  assert.equal(convertPaint({ type: "solid", color: "#fff" }, "image"), null, "a imagen no envía nada");
  assert.deepEqual(convertPaint({ type: "image", src: IMG, blendMode: "screen" }, "solid"), { type: "solid", color: "#D9D9D9", blendMode: "screen" });
  // Un degradado CSS escrito a mano se lee con sus paradas.
  assert.deepEqual(convertPaint({ type: "solid", color: "linear-gradient(90deg, #000 0%, #fff 100%)" }, "linear"), {
    type: "linear",
    angle: 90,
    stops: [{ color: "#000", position: 0 }, { color: "#fff", position: 1 }],
  });
});

test("imageError e imageMime: copy de B", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 2, 0, 0, 0, 2, 8, 2, 0, 0, 0]);
  assert.equal(imageMime(png), "image/png");
  assert.equal(imageError({ bytes: png }, 0), null);
  const text = new TextEncoder().encode("esto no es una imagen");
  assert.equal(imageError({ bytes: text }, 0), IMAGE_ERRORS.notImage);
  assert.equal(IMAGE_ERRORS.notImage, "El archivo no es una imagen (PNG, JPEG, GIF, WebP o AVIF).");
  const big = new Uint8Array(3 * 1024 * 1024 + 1);
  big.set(png);
  assert.equal(imageError({ bytes: big }, 0), "La imagen pesa más de 3 MB.");
  const avif = new Uint8Array([0, 0, 0, 28, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66]);
  assert.equal(imageMime(avif), "image/avif");
  assert.equal(imageError({ url: "https://example.com/foto.jpg" }, 0), null);
  assert.equal(imageError({ url: "javascript:alert(1)" }, 0), "Dirección no válida: usa https://… o elige un archivo.");
  assert.equal(imageError({ url: "foto.jpg" }, 0), IMAGE_ERRORS.badUrl);
  assert.equal(imageError({ bytes: png }, 4), "Esta capa ya tiene 4 imágenes.");
  assert.equal(imageCount([{ type: "image", src: IMG }, "#fff", { type: "image", src: IMG }], 0), 1);
});

test("BLEND_LABELS: los 16 modos en orden con su nombre en español", () => {
  assert.equal(BLEND_OPTIONS.length, 16);
  assert.deepEqual(BLEND_OPTIONS.slice(0, 3), [
    { value: "normal", label: "Normal" },
    { value: "multiply", label: "Multiplicar" },
    { value: "screen", label: "Trama" },
  ]);
  assert.equal(BLEND_LABELS["color-dodge"], "Sobreexponer color");
  assert.equal(BLEND_OPTIONS.at(-1)?.label, "Luminosidad");
});
