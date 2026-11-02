import assert from "node:assert/strict";
import { test } from "node:test";
import { FALLBACK_FONT, MAX_TEXT_CHARS, figFont, figFontWeight, figTextProps } from "../../../src/core/figma/figText.ts";
import {
  MAX_WARNINGS, Warnings, formatCount, toFigMessage, toFigNode, type FigNode, type KiwiValue, type WarningKey,
} from "../../../src/core/figma/figTypes.ts";

const BLACK = { type: "SOLID", color: { r: 0, g: 0, b: 0, a: 1 } };

function text(props: Record<string, KiwiValue>, characters = "Hola"): FigNode {
  return toFigNode({
    guid: { sessionID: 1, localID: 2 }, type: "TEXT", size: { x: 120, y: 24 },
    fontName: { family: "Inter", style: "Regular" }, fontSize: 16, fillPaints: [BLACK],
    textData: { characters }, ...props,
  })!;
}

function run(node: FigNode) {
  const keys: WarningKey[] = [];
  const warnings = new Warnings();
  const props = figTextProps(node, (k, d) => { keys.push(k); warnings.add(k, d); });
  return { props, keys, warnings };
}

test("texto básico: familia, tamaño, color y caja fija por defecto", () => {
  const { props, keys } = run(text({}));
  assert.deepEqual(props, { text: "Hola", fontFamily: "Inter", fontSize: 16, width: 120, height: 24, color: "#000000" });
  assert.deepEqual(keys, []);
});

test("pesos por el nombre del estilo, e itálica", () => {
  const cases: [string, number][] = [
    ["Thin", 100], ["ExtraLight", 200], ["Ultra Light", 200], ["Light", 300], ["Regular", 400], ["Book", 400],
    ["Normal", 400], ["Medium", 500], ["SemiBold", 600], ["Demi Bold", 600], ["Bold", 700], ["ExtraBold", 800],
    ["UltraBold", 800], ["Black", 900], ["Heavy", 900], ["Raro", 400], ["Bold Italic", 700], ["Light Oblique", 300],
  ];
  for (const [style, w] of cases) assert.equal(figFontWeight(style), w, style);
  assert.equal(figFontWeight(undefined), 400);
  const it = run(text({ fontName: { family: "Inter", style: "SemiBold Italic" } })).props;
  assert.equal(it.fontWeight, 600);
  assert.equal(it.fontStyle, "italic");
  assert.equal(run(text({ fontName: { family: "Inter", style: "Oblique" } })).props.fontStyle, "italic");
  assert.equal(run(text({})).props.fontWeight, undefined);
});

test("lineHeight en píxeles, porcentaje, crudo y automático", () => {
  const lh = (v: KiwiValue) => run(text({ lineHeight: v })).props.lineHeight;
  assert.equal(lh({ value: 24, units: "PIXELS" }), 1.5);
  assert.equal(lh({ value: 120, units: "PERCENT" }), 1.2);
  assert.equal(lh({ value: 1.4, units: "RAW" }), 1.4);
  assert.equal(lh({ value: 1.4 }), 1.4);
  assert.equal(lh({ value: 100, units: "AUTO" }), undefined);
  assert.equal(lh({ value: 0, units: "PIXELS" }), undefined);
  assert.equal(run(text({})).props.lineHeight, undefined);
});

test("lineHeight > 0 que redondea a 0 se omite (validateDocument exige > 0)", () => {
  const lh = (v: KiwiValue) => run(text({ lineHeight: v })).props.lineHeight;
  assert.equal(lh({ value: 0.0001, units: "RAW" }), undefined);
  assert.equal(lh({ value: 0.001, units: "PIXELS" }), undefined);
  assert.equal(lh({ value: 0.04, units: "PERCENT" }), undefined);
  assert.equal(lh({ value: 0.001, units: "RAW" }), 0.001);
});

test("letterSpacing en píxeles y en porcentaje del tamaño", () => {
  const ls = (v: KiwiValue) => run(text({ letterSpacing: v })).props.letterSpacing;
  assert.equal(ls({ value: 1.5, units: "PIXELS" }), 1.5);
  assert.equal(ls({ value: -2, units: "PERCENT" }), -0.32);
  assert.equal(ls({ value: 0, units: "PERCENT" }), undefined);
});

test("alineación horizontal y vertical; justificado → izquierda con aviso", () => {
  assert.equal(run(text({ textAlignHorizontal: "CENTER" })).props.textAlign, "center");
  assert.equal(run(text({ textAlignHorizontal: "RIGHT" })).props.textAlign, "right");
  assert.equal(run(text({ textAlignHorizontal: "LEFT" })).props.textAlign, undefined);
  const j = run(text({ textAlignHorizontal: "JUSTIFIED" }));
  assert.equal(j.props.textAlign, undefined);
  assert.deepEqual(j.keys, ["justified"]);
  assert.equal(run(text({ textAlignVertical: "CENTER" })).props.verticalAlign, "middle");
  assert.equal(run(text({ textAlignVertical: "BOTTOM" })).props.verticalAlign, "bottom");
  assert.equal(run(text({ textAlignVertical: "TOP" })).props.verticalAlign, undefined);
});

test("auto resize: ancho y alto, solo alto, fijo y truncado con maxLines", () => {
  const both = run(text({ textAutoResize: "WIDTH_AND_HEIGHT" })).props;
  assert.equal(both.width, "hug");
  assert.equal(both.height, "hug");
  const height = run(text({ textAutoResize: "HEIGHT" })).props;
  assert.equal(height.width, 120);
  assert.equal(height.height, "hug");
  const none = run(text({ textAutoResize: "NONE" })).props;
  assert.equal(none.width, 120);
  assert.equal(none.height, 24);
  const trunc = run(text({ textAutoResize: "TRUNCATE", maxLines: 3 })).props;
  assert.equal(trunc.height, 24);
  assert.equal(trunc.maxLines, 3);
  assert.equal(run(text({ maxLines: 99 })).props.maxLines, 20);
  assert.equal(run(text({ maxLines: 0 })).props.maxLines, undefined);
});

test("mayúsculas, minúsculas, título y decoración", () => {
  assert.equal(run(text({ textCase: "UPPER" })).props.textTransform, "uppercase");
  assert.equal(run(text({ textCase: "LOWER" })).props.textTransform, "lowercase");
  assert.equal(run(text({ textCase: "TITLE" })).props.textTransform, "capitalize");
  assert.equal(run(text({ textCase: "ORIGINAL" })).props.textTransform, undefined);
  assert.equal(run(text({ textDecoration: "UNDERLINE" })).props.textDecoration, "underline");
  assert.equal(run(text({ textDecoration: "STRIKETHROUGH" })).props.textDecoration, "line-through");
});

test("color: el relleno visible de más arriba; degradado → su primer color con aviso", () => {
  const red = { type: "SOLID", color: { r: 1, g: 0, b: 0, a: 1 }, opacity: 0.5 };
  const hidden = { ...BLACK, visible: false };
  assert.equal(run(text({ fillPaints: [BLACK, red, hidden] })).props.color, "#ff000080");
  const g = run(text({ fillPaints: [{ type: "GRADIENT_LINEAR", stops: [{ color: { r: 0, g: 0, b: 1, a: 1 }, position: 0 }] }] }));
  assert.equal(g.props.color, "#0000ff");
  assert.deepEqual(g.keys, ["paintSimplified"]);
  assert.equal(run(text({ fillPaints: [] })).props.color, undefined);
});

test("varios estilos distintos → el del primer carácter y aviso", () => {
  const node = text({
    textData: {
      characters: "Hola mundo",
      characterStyleIDs: [3, 3, 3, 3, 0, 0, 0, 0, 0, 0],
      styleOverrideTable: [{ styleID: 3, fontSize: 24, fontName: { family: "Roboto", style: "Bold" } }],
    },
  });
  const { props, keys } = run(node);
  assert.equal(props.fontSize, 24);
  assert.equal(props.fontFamily, "Roboto");
  assert.equal(props.fontWeight, 700);
  assert.deepEqual(keys, ["multiStyleText"]);
});

test("tramos que no cambian nada, o un solo estilo en todo el texto → sin aviso", () => {
  const same = text({
    textData: { characters: "ab", characterStyleIDs: [0, 5], styleOverrideTable: [{ styleID: 5, fontSize: 16 }] },
  });
  assert.deepEqual(run(same).keys, []);
  const whole = text({
    textData: { characters: "ab", characterStyleIDs: [2, 2], styleOverrideTable: [{ styleID: 2, fontSize: 30 }] },
  });
  const r = run(whole);
  assert.equal(r.props.fontSize, 30);
  assert.deepEqual(r.keys, []);
  // Lista más corta que el texto: el resto es el estilo 0, distinto del 2.
  const short = text({
    textData: { characters: "abc", characterStyleIDs: [2], styleOverrideTable: [{ styleID: 2, fontSize: 30 }] },
  });
  assert.deepEqual(run(short).keys, ["multiStyleText"]);
});

test("texto de más de 100 000 caracteres → recortado con aviso", () => {
  const { props, keys } = run(text({}, "a".repeat(MAX_TEXT_CHARS + 5)));
  assert.equal((props.text as string).length, MAX_TEXT_CHARS);
  assert.deepEqual(keys, ["textTrimmed"]);
  // Sin partir un par sustituto.
  const emoji = run(text({}, "a".repeat(MAX_TEXT_CHARS - 1) + "😀"));
  assert.equal((emoji.props.text as string).length, MAX_TEXT_CHARS - 1);
});

test("figFont: catálogo exacto, el más cercano o Inter", () => {
  assert.deepEqual(figFont("Roboto Mono"), { family: "Roboto Mono", substituted: false });
  assert.deepEqual(figFont("roboto mono"), { family: "Roboto Mono", substituted: false });
  assert.deepEqual(figFont("Robotto"), { family: "Roboto", substituted: false });
  assert.deepEqual(figFont("SF Pro Text"), { family: FALLBACK_FONT, substituted: true });
  assert.deepEqual(figFont(""), { family: FALLBACK_FONT, substituted: false });
});

test("fuente que no es de Google → Inter y aviso con el nombre", () => {
  const { props, keys, warnings } = run(text({ fontName: { family: "SF Pro Text", style: "Bold" } }));
  assert.equal(props.fontFamily, "Inter");
  assert.equal(props.fontWeight, 700);
  assert.deepEqual(keys, ["fontSubstituted"]);
  assert.deepEqual(warnings.list(), ["Fuente sustituida por Inter: SF Pro Text"]);
});

// ---------------------------------------------------------------------------
// Avisos (figTypes.ts)

test("Warnings: cada clave una vez con su cuenta, singular y plural", () => {
  const w = new Warnings();
  w.add("multiStyleText");
  w.add("instanceDetached");
  w.add("instanceDetached");
  w.add("nodesCapped", undefined, 25_000);
  w.add("multiStyleText", undefined, 0);
  assert.equal(w.size, 3);
  assert.equal(w.count("instanceDetached"), 2);
  assert.deepEqual(w.list(), [
    "1 texto con varios estilos: se usó el del primer carácter",
    "2 instancias se separaron de su componente (tamaño, intercambios u overrides que Jav no admite)",
    "Se omitieron 25 000 capas por pasar de 20 000",
  ]);
});

test("Warnings: fuentes (5 nombres y «N más»), tipos (4 y «…»), páginas y pegado", () => {
  const w = new Warnings();
  for (const f of ["A", "B", "C", "D", "E", "F", "G", "A"]) w.add("fontSubstituted", f);
  for (const t of ["STICKY", "CONNECTOR", "WIDGET", "STAMP", "TABLE"]) w.add("unsupportedType", t);
  w.add("pagesCapped", "73");
  w.add("pasteImages", undefined, 3);
  assert.deepEqual(w.list(), [
    "Fuentes sustituidas por Inter: A, B, C, D, E y 2 más",
    "5 capas de un tipo no admitido se omitieron (tipos: STICKY, CONNECTOR, WIDGET, STAMP…)",
    "Se importaron las 50 primeras páginas de 73",
    "Las imágenes no vienen en el portapapeles de Figma: se pusieron 3 marcadores grises. Para traerlas, importa el archivo .fig.",
  ]);
  const two = new Warnings();
  two.add("fontSubstituted", "SF Pro");
  two.add("fontSubstituted", "Helvetica Neue");
  two.add("unsupportedType", "STICKY");
  two.add("pasteImages");
  assert.deepEqual(two.list(), [
    "Fuentes sustituidas por Inter: SF Pro y Helvetica Neue",
    "1 capa de un tipo no admitido se omitió (tipo: STICKY)",
    "Las imágenes no vienen en el portapapeles de Figma: se puso 1 marcador gris. Para traerlas, importa el archivo .fig.",
  ]);
});

test("Warnings: los detalles van en una línea y sin «»", () => {
  const w = new Warnings();
  w.add("fontSubstituted", "Mi\nFuente «rara»\u200b");
  assert.deepEqual(w.list(), ["Fuente sustituida por Inter: Mi Fuente 'rara'"]);
});

test("Warnings: tope de 20 avisos en la lista", () => {
  const keys: WarningKey[] = [
    "multiStyleText", "imageMissing", "imageBudget", "instanceDetached", "instanceEmpty", "booleanFlattened", "diamond",
    "unsupportedPaint", "lumaMask", "maskFailed", "gridLayout", "nodesCapped", "tooDeep", "pathTooComplex", "blend",
    "strokeSides", "justified", "unreadable", "orphans", "transform", "fillsCapped", "textTrimmed",
  ];
  const w = new Warnings();
  for (const k of keys) w.add(k, undefined, 2);
  assert.equal(w.size, keys.length);
  assert.equal(w.list().length, MAX_WARNINGS);
  assert.equal(w.list(3).length, 3);
  assert.ok(w.list(keys.length).every((s) => s.startsWith("2 ") || s.startsWith("Se omitieron 2 ")));
});

test("formatCount: espacio de miles desde 5 cifras", () => {
  assert.equal(formatCount(7), "7");
  assert.equal(formatCount(1500), "1500");
  assert.equal(formatCount(20_000), "20 000");
  assert.equal(formatCount(1_234_567), "1 234 567");
});

// ---------------------------------------------------------------------------
// Lectores (figTypes.ts)

test("toFigMessage: lee por nombre, descarta capas ilegibles y no hereda del prototipo", () => {
  const proto = { type: "FRAME", guid: { sessionID: 9, localID: 9 } };
  const inherited = Object.create(proto) as Record<string, unknown>;
  const evil = JSON.parse('{"guid":{"sessionID":1,"localID":3},"type":"RECTANGLE","__proto__":{"visible":false}}') as KiwiValue;
  const msg = toFigMessage({
    nodeChanges: [
      { guid: { sessionID: 1, localID: 2 }, type: "TEXT", name: "Título", opacity: Infinity, visible: "sí", parentIndex: { guid: { sessionID: 0, localID: 1 }, position: "a" } },
      { type: "FRAME" },
      { guid: { sessionID: 1, localID: 4 } },
      inherited as KiwiValue,
      evil,
      7,
    ],
    blobs: [{ bytes: new Uint8Array([1, 2]) }, { bytes: "x" }, null],
  });
  assert.equal(msg.nodeChangeCount, 6);
  assert.equal(msg.unreadable, 4);
  assert.equal(msg.nodeChanges.length, 2);
  const [t, r] = msg.nodeChanges;
  assert.equal(t!.key, "1:2");
  assert.equal(t!.name, "Título");
  assert.equal(t!.opacity, undefined);
  assert.equal(t!.visible, undefined);
  assert.deepEqual(t!.parentIndex, { guid: { sessionID: 0, localID: 1 }, position: "a" });
  assert.equal(r!.visible, undefined);
  assert.equal(Object.getPrototypeOf(r!.raw), null);
  assert.deepEqual(msg.blobs.map((b) => b.length), [2, 0, 0]);
});

test("toFigMessage: más capas que el tope → no lee ninguna y lo dice nodeChangeCount", () => {
  const nodeChanges = Array.from({ length: 4 }, (_, i) => ({ guid: { sessionID: 1, localID: i }, type: "RECTANGLE" }));
  const msg = toFigMessage({ nodeChanges }, { maxNodeChanges: 3 });
  assert.equal(msg.nodeChangeCount, 4);
  assert.equal(msg.nodeChanges.length, 0);
  assert.equal(toFigMessage({ nodeChanges }, { maxNodeChanges: 4 }).nodeChanges.length, 4);
  assert.deepEqual(toFigMessage(null), { nodeChanges: [], blobs: [], nodeChangeCount: 0, unreadable: 0 });
});

test("toFigNode: overrides de instancia con guidPath, geometría y estilos de texto tipados", () => {
  const n = toFigNode({
    guid: { sessionID: 1, localID: 5 }, type: "INSTANCE",
    transform: { m00: 1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 20 },
    symbolData: {
      symbolID: { sessionID: 1, localID: 1 },
      symbolOverrides: [
        { guidPath: { guids: [{ sessionID: 1, localID: 2 }, { sessionID: 1, localID: 3 }] }, textData: { characters: "Hola" } },
        { guidPath: { guids: [{ sessionID: 1 }] }, visible: false },
      ],
    },
    fillGeometry: [{ windingRule: "ODD", commandsBlob: 0 }, { commandsBlob: -1 }, { commandsBlob: 1.5 }],
  })!;
  assert.deepEqual(n.transform, { m00: 1, m01: 0, m02: 10, m10: 0, m11: 1, m12: 20 });
  assert.deepEqual(n.symbolData!.symbolID, { sessionID: 1, localID: 1 });
  assert.equal(n.symbolData!.symbolOverrides!.length, 1);
  assert.deepEqual(n.symbolData!.symbolOverrides![0]!.guidPath, [{ sessionID: 1, localID: 2 }, { sessionID: 1, localID: 3 }]);
  assert.equal(n.symbolData!.symbolOverrides![0]!.textData!.characters, "Hola");
  assert.deepEqual(n.fillGeometry, [{ windingRule: "ODD", commandsBlob: 0 }]);
  assert.equal(toFigNode({ guid: { sessionID: 1, localID: 1 }, type: "X", transform: { m00: 1 } })!.transform, undefined);
});
