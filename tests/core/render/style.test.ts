import assert from "node:assert/strict";
import { test } from "node:test";
import { JavValidationError, parseNodeInput, parseUpdateProps, repairDocument, validateDocument } from "../../../src/core/model/schema.ts";
import { expandInstance } from "../../../src/core/render/resolve.ts";
import { nodeLayers, nodeStyle, strokeShadows, strokeSides, withSides } from "../../../src/core/render/style.ts";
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

// ── 013 · Rotación y voltear (D3) ──────────────────────────────────────

test("013 · rotación y volteo → transform al final; neutros sin clave", () => {
  const style = (extra: Partial<JavNode>) => nodeStyle(doc(), { id: "a", type: "rect", width: 10, height: 10, ...extra } as JavNode, "root");
  assert.equal(style({ rotation: 30 }).transform, "rotate(30deg)");
  assert.equal(style({ flipX: true }).transform, "scale(-1, 1)");
  assert.equal(style({ rotation: -12.5, flipX: true, flipY: true }).transform, "rotate(-12.5deg) scale(-1, -1)");
  for (const neutral of [{}, { rotation: 0 }, { rotation: 360 }, { rotation: -360 }, { flipX: false, flipY: false }]) {
    assert.equal(Object.hasOwn(style(neutral), "transform"), false, JSON.stringify(neutral));
  }
  assert.equal(style({ rotation: 300 }).transform, "rotate(300deg)", "no se normaliza");
  const keys = Object.keys(style({ rotation: 30, opacity: 0.5, blur: 2 } as Partial<JavNode>));
  assert.equal(keys.at(-1), "transform");
});

test("013 · texto e icono girados también llevan transform (tras sus estilos propios)", () => {
  const text = nodeStyle(doc(), { id: "t", type: "text", text: "Hola", rotation: 45 } as JavNode, "vertical");
  assert.equal(text.transform, "rotate(45deg)");
  assert.equal(Object.keys(text).at(-1), "transform");
  const icon = nodeStyle(doc(), { id: "i", type: "icon", icon: "star", flipY: true } as JavNode, "root");
  assert.equal(icon.transform, "scale(1, -1)");
  assert.equal(icon.display, "flex");
  const hidden = nodeStyle(doc(), { id: "h", type: "rect", visible: false, rotation: 10 } as JavNode, "root");
  assert.equal(hidden.display, "none");
});

test("013 · instancias: la rotación de la instancia sustituye a la de la raíz; overrides en hijos", () => {
  const comp: JavNode = {
    id: "comp", type: "frame", reusable: true, rotation: 20, width: 40, height: 20,
    children: [{ id: "comp-label", type: "text", text: "Hola" }],
  } as JavNode;
  const d = doc([comp]);
  const plain = expandInstance(d, { id: "inst", type: "instance", ref: "comp" } as JavNode)!;
  assert.equal(nodeStyle(d, plain, "root").transform, "rotate(20deg)", "conserva la rotación del componente");
  const turned = expandInstance(d, { id: "inst", type: "instance", ref: "comp", rotation: -45, flipX: true } as JavNode)!;
  assert.equal(nodeStyle(d, turned, "root").transform, "rotate(-45deg) scale(-1, 1)");
  const child = expandInstance(d, { id: "inst", type: "instance", ref: "comp", overrides: { "comp-label": { flipY: true } } } as JavNode)!;
  assert.equal(nodeStyle(d, child.children![0], "none").transform, "scale(1, -1)");
});

// ── 015 · Layout avanzado (D3) ─────────────────────────────────────────────────────────────────────────

test("015 · hijo absolute en auto layout horizontal: position absolute + left/top, sin flexShrink", () => {
  const node: JavNode = { id: "b", type: "rect", absolute: true, x: 12, y: -8, width: 20, height: 20 };
  const s = nodeStyle(doc(), node, "horizontal");
  assert.equal(s.position, "absolute");
  assert.equal(s.left, "12px");
  assert.equal(s.top, "-8px");
  assert.equal(s.flexShrink, undefined);
  // En el flujo (sin absolute) sigue igual que siempre.
  const flow = nodeStyle(doc(), { ...node, absolute: undefined }, "horizontal");
  assert.equal(flow.position, "relative");
  assert.equal(flow.flexShrink, 0);
  assert.equal(flow.left, undefined);
});

test("015 · hijo absolute con fill → 100% (como en un frame libre); absolute en frame libre no cambia nada", () => {
  const node: JavNode = { id: "b", type: "rect", absolute: true, width: "fill", height: "fill" };
  for (const parent of ["horizontal", "vertical"] as const) {
    const s = nodeStyle(doc(), node, parent);
    assert.equal(s.width, "100%");
    assert.equal(s.height, "100%");
    assert.equal(s.flex, undefined);
    assert.equal(s.alignSelf, undefined);
  }
  const plain: JavNode = { id: "b", type: "rect", x: 3, y: 4 };
  assert.deepEqual(nodeStyle(doc(), { ...plain, absolute: true }, "none"), nodeStyle(doc(), plain, "none"));
  assert.deepEqual(nodeStyle(doc(), { ...plain, absolute: true }, "root"), nodeStyle(doc(), plain, "root"));
});

test("015 · align baseline y justify around", () => {
  const s = nodeStyle(doc(), { id: "f", type: "frame", layout: "horizontal", align: "baseline", justify: "around" }, "root");
  assert.equal(s.alignItems, "baseline");
  assert.equal(s.justifyContent, "space-around");
});

test("015 · límites de tamaño: solo si existen; fill + minWidth pisa minWidth 0", () => {
  const plain = nodeStyle(doc(), { id: "r", type: "rect", width: "fill" }, "horizontal");
  assert.equal(plain.minWidth, 0);
  assert.equal(plain.maxWidth, undefined);
  assert.equal(plain.minHeight, undefined);
  assert.equal(plain.maxHeight, undefined);

  const s = nodeStyle(doc(), { id: "r", type: "rect", width: "fill", minWidth: 120, maxWidth: 640, minHeight: 10, maxHeight: 99.999 }, "horizontal");
  assert.equal(s.flex, "1 1 0px");
  assert.equal(s.minWidth, "120px");
  assert.equal(s.maxWidth, "640px");
  assert.equal(s.minHeight, "10px");
  assert.equal(s.maxHeight, "100px");

  const v = nodeStyle(doc(), { id: "r", type: "rect", height: "fill", minHeight: 50 }, "vertical");
  assert.equal(v.minHeight, "50px");
});

test("015 · texto hug con maxWidth → pre-wrap; sin maxWidth, pre como siempre", () => {
  const t: JavNode = { id: "t", type: "text", text: "Una frase larga" };
  assert.equal(nodeStyle(doc(), t, "root").whiteSpace, "pre");
  const s = nodeStyle(doc(), { ...t, maxWidth: 120 }, "root");
  assert.equal(s.whiteSpace, "pre-wrap");
  assert.equal(s.width, "max-content");
  assert.equal(s.maxWidth, "120px");
  // Con ancho fijo, pre-wrap igual que antes.
  assert.equal(nodeStyle(doc(), { ...t, width: 200 }, "root").whiteSpace, "pre-wrap");
});

test("015 · exportHtml de un auto layout con un hijo absoluto lo saca del flujo", async () => {
  const { exportHtml } = await import("../../../src/core/export/exportHtml.ts");
  const card: JavNode = {
    id: "card",
    type: "frame",
    layout: "horizontal",
    gap: 8,
    width: 300,
    children: [
      { id: "a", type: "rect", width: 40, height: 40 },
      { id: "badge", type: "rect", absolute: true, x: 220, y: -8, width: 16, height: 16 },
      { id: "b", type: "rect", width: 40, height: 40 },
    ],
  };
  const html = exportHtml(doc([card]));
  assert.match(html, /position:\s*absolute;\s*left:\s*220px;\s*top:\s*-8px/);
  assert.match(html, /justify-content:\s*flex-start/);
});

// ── Spec 016 · D2: grupos ──────────────────────────────────────────────

test("grupo libre: rejilla de una celda posicionada, sin tamaño ni pintura aunque traiga fill en crudo", () => {
  const group = { id: "g", type: "group", x: 40, y: 30, fill: "#ff0000", width: 200, radius: 8, children: [] } as unknown as JavNode;
  assert.deepEqual(nodeStyle(doc(), group, "root"), {
    boxSizing: "border-box",
    position: "absolute",
    left: "40px",
    top: "30px",
    display: "grid",
    width: "max-content",
    height: "max-content",
  });
});

test("grupo: opacidad, fusión y rotación como cualquier nodo", () => {
  const group: JavNode = { id: "g", type: "group", opacity: 0.5, blendMode: "multiply", rotation: 30, flipX: true, children: [] };
  const s = nodeStyle(doc(), group, "none");
  assert.equal(s.opacity, 0.5);
  assert.equal(s.mixBlendMode, "multiply");
  assert.equal(s.transform, "rotate(30deg) scale(-1, 1)");
});

test("grupo oculto: display none sin grid", () => {
  const s = nodeStyle(doc(), { id: "g", type: "group", visible: false, children: [] }, "root");
  assert.equal(s.display, "none");
});

test("grupo en flujo de un auto layout: relative y sin encoger", () => {
  const s = nodeStyle(doc(), { id: "g", type: "group", x: 10, children: [] }, "vertical");
  assert.equal(s.position, "relative");
  assert.equal(s.flexShrink, 0);
  assert.equal(s.left, undefined);
  assert.equal(s.display, "grid");
});

test("hijo de grupo: misma celda y márgenes (ausentes si 0), nunca left/top", () => {
  const s = nodeStyle(doc(), { id: "r", type: "rect", x: 12, y: 0, width: 50, height: 20 }, "group");
  assert.equal(s.position, "relative");
  assert.equal(s.gridArea, "1 / 1");
  assert.equal(s.justifySelf, "start");
  assert.equal(s.alignSelf, "start");
  assert.equal(s.marginLeft, "12px");
  assert.equal(s.marginTop, undefined);
  assert.equal(s.left, undefined);
  assert.equal(s.top, undefined);
  assert.equal(s.flexShrink, undefined);
  assert.equal(s.width, "50px");
  // `absolute` no tiene efecto dentro de un grupo.
  assert.equal(nodeStyle(doc(), { id: "r", type: "rect", absolute: true, y: 5 }, "group").marginTop, "5px");
});

test("hijo de grupo con fill: se pinta como hug", () => {
  const rect = nodeStyle(doc(), { id: "f", type: "frame", width: "fill", height: "fill" }, "group");
  assert.equal(rect.width, "fit-content");
  assert.equal(rect.height, undefined);
  const text = nodeStyle(doc(), { id: "t", type: "text", text: "Hola", width: "fill" }, "group");
  assert.equal(text.width, "max-content");
  assert.equal(text.whiteSpace, "pre");
});

test("parentLayoutOf y defaultSize de un grupo", async () => {
  const { parentLayoutOf, defaultSize } = await import("../../../src/core/render/style.ts");
  assert.equal(parentLayoutOf({ id: "g", type: "group", children: [] }), "group");
  assert.equal(parentLayoutOf({ id: "f", type: "frame", layout: "horizontal" }), "horizontal");
  assert.equal(parentLayoutOf({ id: "f", type: "frame" }), "none");
  assert.equal(defaultSize({ id: "g", type: "group" }, "width"), "hug");
});

test("exportHtml de un grupo: rejilla en el grupo y celda 1/1 en los hijos", async () => {
  const { exportHtml } = await import("../../../src/core/export/exportHtml.ts");
  const d = doc([
    {
      id: "g",
      type: "group",
      name: "Logo",
      x: 40,
      y: 40,
      children: [
        { id: "a", type: "rect", x: 0, y: 0, width: 20, height: 20, fill: "#111111" },
        { id: "b", type: "text", x: 30, y: 4, text: "Jav" },
      ],
    },
  ]);
  const html = exportHtml(d);
  assert.match(html, /position:absolute;left:40px;top:40px;display:grid;width:max-content;height:max-content" data-name="Logo"/);
  assert.match(html, /position:relative;grid-area:1 \/ 1;justify-self:start;align-self:start;width:20px/);
  assert.match(html, /grid-area:1 \/ 1;justify-self:start;align-self:start;margin-left:30px;margin-top:4px/);
});

test("desbordamiento (spec 017 · D3): CSS por modo, overflow gana a clip y el texto no hace scroll", async () => {
  const { cssText } = await import("../../../src/core/render/style.ts");
  const css = (props: Partial<JavNode>, type: JavNode["type"] = "frame") =>
    cssText(nodeStyle(doc(), { id: "f", type, width: 200, height: 100, ...props } as JavNode, "root"));
  const tail = (s: string) => s.replace(/^.*?height:100px;?/, "");
  assert.equal(tail(css({})), "");
  assert.equal(tail(css({ overflow: "visible" })), "");
  assert.equal(tail(css({ clip: true })), "overflow:hidden");
  assert.equal(tail(css({ overflow: "hidden" })), "overflow:hidden");
  assert.equal(tail(css({ overflow: "scroll-y" })), "overflow-x:hidden;overflow-y:auto;scrollbar-width:thin");
  assert.equal(tail(css({ overflow: "scroll-x" })), "overflow-x:auto;overflow-y:hidden;scrollbar-width:thin");
  assert.equal(tail(css({ overflow: "scroll" })), "overflow:auto;scrollbar-width:thin");
  // `overflow` manda sobre `clip`, también para soltar el recorte.
  assert.equal(tail(css({ clip: true, overflow: "scroll-y" })), "overflow-x:hidden;overflow-y:auto;scrollbar-width:thin");
  assert.equal(tail(css({ clip: true, overflow: "visible" })), "");
  // Solo frames e instancias hacen scroll: el resto recorta.
  const text = nodeStyle(doc(), { id: "t", type: "text", width: 200, height: 40, overflow: "scroll-y" } as JavNode, "root");
  assert.equal(text.overflow, "hidden");
  assert.equal(text.overflowY, undefined);
  assert.equal(text.scrollbarWidth, undefined);
  assert.equal(nodeStyle(doc(), { id: "r", type: "rect", overflow: "scroll" } as JavNode, "root").overflow, "hidden");
  // Nunca `overscroll-behavior` (la web decide; en el canvas la rueda la gobierna D5).
  assert.doesNotMatch(css({ overflow: "scroll" }), /overscroll/);
});

test("instancia con scroll: la raíz expandida lleva el CSS del modo (override de la instancia)", () => {
  const d = doc([
    { id: "card", type: "frame", reusable: true, width: 200, height: 100, children: [{ id: "card-t", type: "text", text: "Hola" }] },
  ]);
  const inst = expandInstance(d, { id: "i", type: "instance", ref: "card", overflow: "scroll-y" } as JavNode)!;
  const s = nodeStyle(d, inst, "root");
  assert.equal(s.overflowY, "auto");
  assert.equal(s.scrollbarWidth, "thin");
});

test("020 · vector: caja sin pintura (fondo, radio, bordes, sombras) y overflow visible", () => {
  const node = {
    id: "v",
    type: "star",
    x: 10,
    y: 20,
    width: 100,
    height: 80,
    radius: 6,
    fill: "#ff0000",
    stroke: [{ color: "#000000", width: 2 }, { color: "#111111", width: 1, style: "dashed" }],
    shadow: [{ x: 0, y: 4, blur: 8, spread: 3, color: "#00000040" }, { x: 1, y: 1, blur: 1, color: "#ff0000", inset: true }],
    blur: 2,
    backdropBlur: 10,
    blendMode: "multiply",
    opacity: 0.5,
    rotation: 30,
  } as unknown as JavNode;
  const s = nodeStyle(doc(), node, "root");
  for (const k of ["background", "borderRadius", "boxShadow", "outline", "outlineOffset", "border", "backdropFilter", "isolation"]) assert.equal(s[k], undefined, k);
  assert.equal(s.overflow, "visible");
  assert.equal(s.filter, "drop-shadow(0px 4px 8px #00000040) blur(2px)");
  assert.equal(s.mixBlendMode, "multiply");
  assert.equal(s.opacity, 0.5);
  assert.equal(s.width, "100px");
  assert.equal(s.left, "10px");
  assert.equal(s.position, "absolute");
  assert.match(String(s.transform), /rotate\(30deg\)/);
});

test("020 · vector: overflow visible aunque traiga clip; modo capas → isolation; nodeLayers null", () => {
  const path = {
    id: "p",
    type: "path",
    width: 10,
    height: 10,
    clip: true,
    paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }],
    fill: [{ type: "image", src: "https://example.com/a.png", opacity: 0.5 }],
  } as unknown as JavNode;
  const s = nodeStyle(doc(), path, "horizontal");
  assert.equal(s.overflow, "visible");
  assert.equal(s.isolation, "isolate");
  assert.equal(s.flexShrink, 0);
  assert.equal(nodeLayers(doc(), path, "root"), null);
  assert.equal(nodeStyle(doc(), { id: "q", type: "polygon", width: 10, height: 10 } as JavNode, "root").filter, undefined);
});
