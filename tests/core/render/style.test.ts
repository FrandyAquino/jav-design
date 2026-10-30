import assert from "node:assert/strict";
import { test } from "node:test";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { nodeStyle, strokeShadows, strokeSides, withSides } from "../../../src/core/render/style.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function doc(children: JavNode[] = []): JavDocument {
  return {
    format: "jav",
    version: 2,
    variables: { "jav.line": { type: "color", value: "#E7E4DC" }, "jav.hair": { type: "number", value: 2 } },
    pages: [{ id: "page-1", name: "Página 1", children }],
  } as unknown as JavDocument;
}

test("borde sin sides: una sombra interior en los cuatro lados (como antes)", () => {
  const node: JavNode = { id: "a", type: "rect", stroke: { color: "#000000", width: 1 } };
  assert.equal(nodeStyle(doc(), node, "root").boxShadow, "inset 0 0 0 1px #000000");
});

test("borde solo abajo: sombra interior hacia arriba, sin ocupar espacio", () => {
  const node: JavNode = { id: "a", type: "frame", stroke: { color: "$jav.line", width: 1, sides: ["bottom"] } };
  const s = nodeStyle(doc(), node, "root");
  assert.equal(s.boxShadow, "inset 0 -1px 0 0 #E7E4DC");
  assert.equal(s.border, undefined);
});

test("cada lado usa su desplazamiento y el ancho resuelve variables", () => {
  const shadows = strokeShadows(doc(), { color: "#111111", width: "$jav.hair", sides: ["top", "right", "left"] });
  assert.deepEqual(shadows, ["inset 0 2px 0 0 #111111", "inset -2px 0 0 0 #111111", "inset 2px 0 0 0 #111111"]);
});

test("los cuatro lados equivalen a no indicar sides", () => {
  const all = strokeShadows(doc(), { color: "#111111", width: 1, sides: ["top", "right", "bottom", "left"] });
  assert.deepEqual(all, ["inset 0 0 0 1px #111111"]);
});

test("dos lados con sombra: la sombra exterior va primero", () => {
  const node: JavNode = {
    id: "a",
    type: "rect",
    shadow: { x: 0, y: 4, blur: 12, color: "#00000022" },
    stroke: { color: "#111111", width: 1, sides: ["top", "bottom"] },
  };
  assert.equal(
    nodeStyle(doc(), node, "root").boxShadow,
    "0px 4px 12px 0px #00000022, inset 0 1px 0 0 #111111, inset 0 -1px 0 0 #111111",
  );
});

test("los textos no pintan borde", () => {
  const node: JavNode = { id: "t", type: "text", text: "Hola", stroke: { color: "#111111", width: 1, sides: ["bottom"] } };
  assert.equal(nodeStyle(doc(), node, "root").boxShadow, undefined);
});

test("stroke.sides válido pasa la validación", () => {
  const node = parseNodeInput({ type: "frame", stroke: { color: "$jav.line", width: 1, sides: ["bottom", "top"] } });
  assert.deepEqual(node.stroke?.sides, ["bottom", "top"]);
  assert.deepEqual(parseUpdateProps({ stroke: { color: "#111111", width: 1, sides: ["left"] } }).stroke, {
    color: "#111111",
    width: 1,
    sides: ["left"],
  });
});

test("stroke.sides vacío se rechaza con su mensaje", () => {
  assert.throws(
    () => parseUpdateProps({ stroke: { color: "#111111", width: 1, sides: [] } }),
    (e: Error) =>
      e instanceof JavValidationError &&
      e.message === "props.stroke.sides: no puede estar vacío; para quitar el borde usa stroke: null",
  );
});

test("stroke.sides repetido, desconocido, de más de 4 o no arreglo se rechaza", () => {
  const msg = "props.stroke.sides: usa top, right, bottom o left sin repetir";
  for (const sides of [["top", "top"], ["arriba"], ["top", "right", "bottom", "left", "top"], "bottom", [1]]) {
    assert.throws(
      () => parseUpdateProps({ stroke: { color: "#111111", width: 1, sides } }),
      (e: Error) => e instanceof JavValidationError && e.message === msg,
      JSON.stringify(sides),
    );
  }
  assert.throws(() => validateDocument(doc([{ id: "a", type: "rect", stroke: { color: "#111111", width: 1, sides: ["top", "top"] } } as JavNode])));
});

test("repairDocument descarta un stroke con sides inválido y conserva el válido", () => {
  const d = doc([
    { id: "a", type: "rect", stroke: { color: "#111111", width: 1, sides: ["arriba"] } } as unknown as JavNode,
    { id: "b", type: "rect", stroke: { color: "#111111", width: 1, sides: ["bottom"] } },
  ]);
  const dropped = repairDocument(d);
  assert.deepEqual(dropped, ["a.stroke"]);
  assert.equal(d.pages[0].children[0].stroke, undefined);
  assert.deepEqual(d.pages[0].children[1].stroke?.sides, ["bottom"]);
});

test("withSides normaliza: lados únicos en orden canónico; [] o los cuatro → sin sides", () => {
  const base = { color: "#111111", width: 1, sides: ["left" as const] };
  assert.deepEqual(withSides(base, ["left", "top", "left"]), { color: "#111111", width: 1, sides: ["top", "left"] });
  assert.deepEqual(withSides(base, ["bottom"]), { color: "#111111", width: 1, sides: ["bottom"] });
  assert.deepEqual(withSides(base, []), { color: "#111111", width: 1 });
  assert.deepEqual(withSides(base, ["right", "left", "bottom", "top", "top"]), { color: "#111111", width: 1 });
  assert.equal("sides" in withSides(base, []), false);
});

test("strokeSides: lados efectivos (ausente o [] → los cuatro)", () => {
  assert.deepEqual(strokeSides({}), ["top", "right", "bottom", "left"]);
  assert.deepEqual(strokeSides({ sides: [] }), ["top", "right", "bottom", "left"]);
  assert.deepEqual(strokeSides({ sides: ["left", "top", "left"] }), ["top", "left"]);
});

test("interlineado resuelto ≤ 0 o no finito vuelve a 1.4", () => {
  const d = doc();
  d.variables["t.zero"] = { type: "number", value: 0 };
  for (const lineHeight of [0, -1, "$t.zero", Number.NaN]) {
    const node = { id: "t", type: "text", text: "a", lineHeight } as unknown as JavNode;
    assert.equal(nodeStyle(d, node, "root").lineHeight, 1.4);
  }
  assert.equal(nodeStyle(d, { id: "t", type: "text", text: "a", lineHeight: 1.234567 }, "root").lineHeight, 1.234567);
});

test("nodeStyle y strokeShadows resuelven con los modos heredados y el theme propio", () => {
  const d = {
    ...doc(),
    themes: [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }],
    variables: {
      line: { type: "color", value: "#E7E4DC", axis: "modo", values: { oscuro: "#2E2C36" } },
      surface: { type: "color", value: "$line" },
    },
  } as unknown as JavDocument;
  const node: JavNode = { id: "a", type: "frame", fill: "$surface", stroke: { color: "$line", width: 1 } };
  assert.equal(nodeStyle(d, node, "root").background, "#E7E4DC");
  const dark = nodeStyle(d, node, "root", { modo: "oscuro" });
  assert.equal(dark.background, "#2E2C36");
  assert.equal(dark.boxShadow, "inset 0 0 0 1px #2E2C36");
  assert.equal(nodeStyle(d, { ...node, theme: { modo: "oscuro" } }, "root").background, "#2E2C36");
  assert.deepEqual(strokeShadows(d, { color: "$line", width: 1 }, { modo: "oscuro" }), ["inset 0 0 0 1px #2E2C36"]);
});

test("texto: cursiva, decoración y mayúsculas; neutros sin CSS", async () => {
  const { textClampStyle } = await import("../../../src/core/render/style.ts");
  const s = nodeStyle(doc(), { id: "t", type: "text", text: "a", fontStyle: "italic", textDecoration: "line-through", textTransform: "uppercase" }, "root");
  assert.equal(s.fontStyle, "italic");
  assert.equal(s.textDecorationLine, "line-through");
  assert.equal(s.textTransform, "uppercase");
  const plain = nodeStyle(doc(), { id: "t", type: "text", text: "a", fontStyle: "normal", textDecoration: "none", textTransform: "none", verticalAlign: "top" }, "root");
  for (const k of ["fontStyle", "textDecorationLine", "textTransform", "display", "justifyContent", "overflow"]) assert.equal(plain[k], undefined, k);
  assert.equal(nodeStyle(doc(), { id: "t", type: "text", textDecoration: "underline" }, "root").textDecorationLine, "underline");
  assert.equal(nodeStyle(doc(), { id: "t", type: "text", textTransform: "capitalize" }, "root").textTransform, "capitalize");
  // Un rect con props de texto no las pinta.
  assert.equal(nodeStyle(doc(), { id: "r", type: "rect", fontStyle: "italic" }, "root").fontStyle, undefined);
  assert.equal(textClampStyle({ id: "r", type: "rect", maxLines: 2 }), null);
});

test("alineación vertical solo con alto fijo o fill", () => {
  const fixed = nodeStyle(doc(), { id: "t", type: "text", width: 200, height: 80, verticalAlign: "middle" }, "root");
  assert.equal(fixed.display, "flex");
  assert.equal(fixed.flexDirection, "column");
  assert.equal(fixed.justifyContent, "center");
  assert.equal(nodeStyle(doc(), { id: "t", type: "text", width: 200, height: "fill", verticalAlign: "bottom" }, "vertical").justifyContent, "flex-end");
  const hug = nodeStyle(doc(), { id: "t", type: "text", width: 200, verticalAlign: "bottom" }, "root");
  assert.equal(hug.display, undefined);
  assert.equal(hug.justifyContent, undefined);
  const hidden = nodeStyle(doc(), { id: "t", type: "text", height: 40, visible: false, verticalAlign: "middle" }, "root");
  assert.equal(hidden.display, "none");
});

test("textClampStyle y overflow con alto fijo + maxLines", async () => {
  const { cssText, textClampStyle } = await import("../../../src/core/render/style.ts");
  assert.equal(textClampStyle({ id: "t", type: "text" }), null);
  assert.equal(textClampStyle({ id: "t", type: "text", maxLines: 0 }), null);
  assert.equal(textClampStyle({ id: "t", type: "text", maxLines: 1.5 }), null);
  const clamp = textClampStyle({ id: "t", type: "text", maxLines: 2 })!;
  assert.equal(cssText(clamp), "display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden");
  assert.equal(nodeStyle(doc(), { id: "t", type: "text", width: 240, height: 48, maxLines: 2 }, "root").overflow, "hidden");
  assert.equal(nodeStyle(doc(), { id: "t", type: "text", width: 240, maxLines: 2 }, "root").overflow, undefined);
});

test("documento antiguo (fill string, stroke y shadow objeto): mismo CSS que antes de 012 (instantánea)", async () => {
  const { readFileSync } = await import("node:fs");
  const { applyTheme, defaultModes } = await import("../../../src/core/render/theme.ts");
  const { parentLayoutOf } = await import("../../../src/core/render/style.ts");
  const fixture = JSON.parse(readFileSync(new URL("../../fixtures/render/legacy-styles.json", import.meta.url), "utf8")) as {
    legacy: JavDocument;
    expected: Record<string, string[]>;
  };
  const d = fixture.legacy;
  const styles: string[] = [];
  const visit = (n: JavNode, parent: JavNode | null, modes: Record<string, string>) => {
    styles.push(n.id + " " + JSON.stringify(nodeStyle(d, n, parentLayoutOf(parent), modes)));
    const m = n.theme ? applyTheme(d, modes, n.theme) : modes;
    for (const c of n.children ?? []) visit(c, n, m);
  };
  for (const p of d.pages) for (const c of p.children) visit(c, null, defaultModes(d));
  assert.deepEqual(styles, fixture.expected.legacy);
});
