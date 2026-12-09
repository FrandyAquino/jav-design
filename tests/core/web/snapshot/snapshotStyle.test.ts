import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
  createWebImageList,
  shadowsOf,
  styledLayoutOf,
  WEB_IMAGE_MAX_DATA_URL,
  webClipsOverflow,
  webFieldLookOf,
  webFitOf,
  webFlexOf,
  webFontOf,
  webImageOf,
  webImageRef,
  webPageBgOf,
  webStyleOf,
} from "../../../../src/core/web/snapshot/snapshotStyle.ts";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { SNAPSHOT_STYLES, type SnapshotDocument, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { WEB_LIMITS } from "../../../../src/core/web/webTree.ts";

// Estilos del snapshot → WebStyle/WebFont/WebFlex (spec 066 · F1-T4). Vistas sintéticas construidas con la forma
// cruda de CDP y leídas con `readSnapshot` (la misma ruta que en producción) y snapshots reales grabados.

type Rect = [number, number, number, number];
interface L {
  bounds: Rect;
  text?: string;
  style?: Partial<Record<SnapshotStyle, string>> | null;
}
interface N {
  parent: number;
  name: string;
  type?: number;
  attrs?: Record<string, string>;
  layouts?: L[];
  src?: string;
}

const BASE_STYLE: Partial<Record<SnapshotStyle, string>> = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  "overflow-x": "visible",
  "overflow-y": "visible",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  color: "rgb(0, 0, 0)",
  "font-family": "Inter, sans-serif",
  "font-size": "16px",
  "font-weight": "400",
  "font-style": "normal",
  "line-height": "normal",
  "letter-spacing": "normal",
  "text-align": "start",
  "white-space": "normal",
  "box-shadow": "none",
  "-webkit-text-security": "none",
};

/** Snapshot crudo de un documento (nodo 0 = documento) → vista validada. */
function view(nodes: N[]): SnapshotDocument {
  const strings: string[] = [];
  const s = (v: string) => {
    const at = strings.indexOf(v);
    if (at >= 0) return at;
    strings.push(v);
    return strings.length - 1;
  };
  const all: N[] = [{ parent: -1, name: "#document", type: 9, layouts: [{ bounds: [0, 0, 800, 600], style: null }] }, ...nodes];
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as Rect[], text: [] as number[] };
  const src = { index: [] as number[], value: [] as number[] };
  all.forEach((n, i) => {
    if (n.src !== undefined) {
      src.index.push(i);
      src.value.push(s(n.src));
    }
    for (const l of n.layouts ?? []) {
      layout.nodeIndex.push(i);
      const st = l.style === null ? null : { ...BASE_STYLE, ...l.style };
      layout.styles.push(st ? SNAPSHOT_STYLES.map((p) => s(st[p] ?? "")) : []);
      layout.bounds.push(l.bounds);
      layout.text.push(l.text ? s(l.text) : -1);
    }
  });
  const rare = () => ({ index: [], value: [] });
  const raw = {
    documents: [
      {
        documentURL: s("https://a.test/"), title: -1, baseURL: -1, contentLanguage: -1, encodingName: -1, publicId: -1, systemId: -1, frameId: -1,
        nodes: {
          parentIndex: all.map((n) => n.parent),
          nodeType: all.map((n) => n.type ?? 1),
          nodeName: all.map((n) => s(n.name)),
          nodeValue: all.map(() => -1),
          backendNodeId: all.map((_, i) => i + 1),
          attributes: all.map((n) => Object.entries(n.attrs ?? {}).flatMap(([k, v]) => [s(k), s(v)])),
          shadowRootType: rare(), textValue: rare(), inputValue: rare(), inputChecked: { index: [] }, optionSelected: { index: [] },
          contentDocumentIndex: rare(), pseudoType: rare(), pseudoIdentifier: rare(), isClickable: { index: [] },
          currentSourceURL: src, originURL: rare(),
        },
        layout: { ...layout, stackingContexts: { index: [] }, paintOrders: layout.nodeIndex.map(() => 0) },
        textBoxes: { layoutIndex: [], bounds: [], start: [], length: [] },
      },
    ],
    strings,
  };
  return readSnapshot(raw).documents[0]!;
}

/** Un solo elemento con un layout de estilo `style` y caja `bounds` (layout 1). */
function one(style: Partial<Record<SnapshotStyle, string>>, bounds: Rect = [0, 0, 100, 40]): SnapshotDocument {
  return view([{ parent: 0, name: "DIV", layouts: [{ bounds, style }] }]);
}

const DIR = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
function recorded(name: string): SnapshotDocument {
  const rec = JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as { snapshot: unknown };
  return readSnapshot(rec.snapshot).documents[0]!;
}
function nodeWhere(doc: SnapshotDocument, pred: (i: number) => boolean): number {
  for (let i = 0; i < doc.nodes.count; i++) if (pred(i)) return i;
  throw new Error("nodo no encontrado");
}

// ─── Colores, fondo y efectos ─────────────────────────────────────────────────────────────────────────────────

test("colores computados a hex; un fondo transparente no pinta", () => {
  assert.deepEqual(webStyleOf(one({ "background-color": "rgb(47, 111, 222)" }), 1).style.bg, "#2f6fde");
  assert.equal(webStyleOf(one({ "background-color": "rgba(0, 0, 0, 0.5)" }), 1).style.bg, "#00000080");
  const ok = webStyleOf(one({ "background-color": "oklch(0.7 0.1 250)" }), 1).style.bg;
  assert.match(ok ?? "", /^#[0-9a-f]{6}$/);
  const none = webStyleOf(one({ "background-color": "rgba(0, 0, 0, 0)" }), 1);
  assert.equal(none.style.bg, undefined);
  assert.equal(none.painted, false);
  // Un valor que no es color nunca llega a la salida.
  assert.equal(webStyleOf(one({ "background-color": "var(--x)" }), 1).style.bg, undefined);
});

test("sombras múltiples con inset, ≤ 4 y sin las invisibles", () => {
  const list = shadowsOf(
    "rgba(15, 23, 42, 0.06) 0px 2px 6px 0px, rgba(47, 111, 222, 0.18) 0px 0px 0px 3px inset, rgba(0, 0, 0, 0) 0px 9px 9px 0px, rgb(0, 0, 0) 0px 0px 0px 0px",
  );
  assert.deepEqual(list, [
    { x: 0, y: 2, blur: 6, spread: 0, color: "#0f172a0f", inset: false },
    { x: 0, y: 0, blur: 0, spread: 3, color: "#2f6fde2e", inset: true },
  ]);
  const many = shadowsOf(Array.from({ length: 7 }, (_, i) => `rgb(0, 0, 0) ${i + 1}px 1px 2px 0px`).join(", "));
  assert.equal(many.length, WEB_LIMITS.maxShadows);
  const r = webStyleOf(one({ "box-shadow": "rgba(0, 0, 0, 0.2) 0px 16px 40px 0px, rgb(255, 0, 0) -1.5px 0px 0px 2px" }), 1);
  assert.equal(r.painted, true);
  assert.deepEqual(r.style.shadows?.map((s) => [s.x, s.y, s.blur, s.spread, s.color]), [
    [0, 16, 40, 0, "#00000033"],
    [-1.5, 0, 0, 2, "#ff0000"],
  ]);
  assert.deepEqual(shadowsOf("none"), []);
});

test("radios en %, elípticos y escalados como CSS cuando se solapan", () => {
  const circle = webStyleOf(one({ "border-top-left-radius": "50%", "border-top-right-radius": "50%", "border-bottom-right-radius": "50%", "border-bottom-left-radius": "50%" }, [0, 0, 40, 40]), 1);
  assert.deepEqual(circle.style.radius, [20, 20, 20, 20]);
  const pct = webStyleOf(one({ "border-top-left-radius": "25%", "border-bottom-right-radius": "10px 30px" }, [0, 0, 80, 40]), 1);
  assert.deepEqual(pct.style.radius, [10, 0, 10, 0]);
  const pill = webStyleOf(one({ "border-top-left-radius": "999px", "border-top-right-radius": "999px", "border-bottom-right-radius": "999px", "border-bottom-left-radius": "999px" }, [0, 0, 120, 24]), 1);
  assert.deepEqual(pill.style.radius, [12, 12, 12, 12]);
  // La caja sin girar (geometría) manda sobre `bounds`.
  const turned = webStyleOf(one({ "border-top-left-radius": "50%" }, [0, 0, 200, 200]), 1, { box: { x: 0, y: 0, w: 60, h: 30 } });
  assert.deepEqual(turned.style.radius, [15, 0, 0, 0]);
  assert.deepEqual(turned.style.issues, ["radius"]);
  assert.deepEqual(webStyleOf(one({ "border-top-left-radius": "7px 20px" }, [0, 0, 40, 40]), 1).style.issues, ["radius"]);
  assert.equal(circle.style.issues, undefined);
  assert.equal(webStyleOf(one({}), 1).style.radius, undefined);
});

test("bordes por lado: un lado none pesa 0 y un borde transparente no pinta", () => {
  const r = webStyleOf(
    one({
      "border-top-width": "4px", "border-top-style": "solid", "border-top-color": "rgb(47, 111, 222)",
      "border-right-width": "1px", "border-right-style": "dashed", "border-right-color": "rgb(227, 230, 235)",
      "border-bottom-width": "3px", "border-bottom-style": "none", "border-bottom-color": "rgb(0, 0, 0)",
      "border-left-width": "1px", "border-left-style": "solid", "border-left-color": "rgb(227, 230, 235)",
    }),
    1,
  );
  assert.deepEqual(r.style.border, { w: [4, 1, 0, 1], c: ["#2f6fde", "#e3e6eb", "#000000", "#e3e6eb"], style: "solid", styles: ["solid", "dashed", "solid", "solid"] });
  assert.equal(r.painted, true);
  const clear = webStyleOf(one({ "border-top-width": "2px", "border-top-style": "solid", "border-top-color": "rgba(0, 0, 0, 0)" }), 1);
  assert.equal(clear.style.border, undefined);
  assert.equal(clear.painted, false);
});

test("opacidad, recorte por overflow ≠ visible y desenfoques", () => {
  const r = webStyleOf(one({ opacity: "0.4", "overflow-y": "auto", filter: "blur(3px) saturate(2)", "backdrop-filter": "blur(12px)" }), 1);
  assert.equal(r.style.opacity, 0.4);
  assert.equal(r.style.clipsContent, true);
  assert.equal(r.style.blur, 3);
  assert.equal(r.style.backdropBlur, 12);
  assert.equal(r.painted, true);
  const plain = webStyleOf(one({}), 1);
  assert.equal(plain.style.opacity, undefined);
  assert.equal(plain.style.clipsContent, undefined);
  assert.equal(webStyleOf(one({ "overflow-x": "clip" }), 1).style.clipsContent, true);
});

test("recorte: html y body pasan su overflow al viewport (misma regla que composeTree)", () => {
  const doc = view([
    { parent: 0, name: "HTML", layouts: [{ bounds: [0, 0, 800, 600], style: { "overflow-x": "hidden", "overflow-y": "hidden" } }] },
    { parent: 1, name: "BODY", layouts: [{ bounds: [0, 0, 800, 600], style: { "overflow-y": "auto" } }] },
    { parent: 2, name: "DIV", layouts: [{ bounds: [0, 0, 100, 40], style: { "overflow-y": "auto" } }] },
  ]);
  assert.deepEqual([1, 2, 3].map((l) => webClipsOverflow(doc, l)), [false, false, true]);
  // Antes `webStyleOf` marcaba `clipsContent` en html/body aunque `composeTree` no recortara nada en ellos.
  assert.deepEqual([1, 2, 3].map((l) => webStyleOf(doc, l).style.clipsContent), [undefined, undefined, true]);
  assert.equal(webClipsOverflow(doc, 99), false);
});

test("degradado editable: conserva ángulo, transparencia y paradas explícitas", () => {
  const r = webStyleOf(one({ "background-image": "linear-gradient(90deg, rgba(47, 111, 222, 0) 10%, rgb(91, 142, 240) 80%)" }), 1);
  assert.equal(r.gradient, false);
  assert.deepEqual(r.style.backgrounds, [{ type: "linear", angle: 90, stops: [
    { color: "#2f6fde00", position: 0.1 }, { color: "#5b8ef0", position: 0.8 },
  ] }]);
  assert.equal(r.painted, true);
});

test("la celda radial se mide en px del mosaico y conserva sus puntos con alfa", () => {
  const { style } = webStyleOf(one({
    "background-color": "rgb(255, 255, 255)",
    "background-image": "radial-gradient(circle, oklch(0.145 0 0 / 0.11) 0.7px, rgba(0, 0, 0, 0) 0.8px)",
    "background-size": "5px 5px",
    "background-repeat": "repeat",
    "background-position-x": "0%",
    "background-position-y": "0%",
    "background-origin": "padding-box",
    "background-clip": "border-box",
  }, [0, 0, 288, 176]), 1);
  assert.equal(style.issues, undefined);
  const paint = style.backgrounds?.[0];
  assert.ok(paint?.type === "radial");
  assert.deepEqual(paint.tile, [5, 5]);
  assert.deepEqual(paint.stops, [
    { color: "#0a0a0a1c", position: 0.7 / Math.hypot(2.5, 2.5) },
    { color: "#00000000", position: 0.8 / Math.hypot(2.5, 2.5) },
  ]);
});

test("la franja Tailwind conserva dirección, interpolación y alfa de los colores computados", () => {
  const background = "linear-gradient(to top in oklab, rgb(255, 255, 255) 0%, oklab(0.999994 0.0000455677 0.0000200868 / 0.8) 50%, rgba(0, 0, 0, 0) 100%)";
  const { style } = webStyleOf(one({ "background-image": background }), 1);
  assert.equal(style.issues, undefined);
  assert.deepEqual(style.backgrounds?.[0], {
    type: "linear", angle: 0, colorSpace: "oklab", stops: [
      { color: "#ffffff", position: 0 }, { color: "#ffffffcc", position: 0.5 }, { color: "#00000000", position: 1 },
    ],
  });
});

test("radial en píxeles, cónico con giro y dirección de esquina en una caja no cuadrada", () => {
  const paint = (image: string) => webStyleOf(one({ "background-image": image }, [0, 0, 160, 80]), 1).style.backgrounds?.[0];
  assert.deepEqual(paint("radial-gradient(circle closest-side at 25% 50%, red 20px, blue)"), {
    type: "radial", center: [0.25, 0.5], size: [0.25, 0.5],
    stops: [{ color: "#ff0000", position: 0.5 }, { color: "#0000ff", position: 1 }],
  });
  assert.deepEqual(paint("conic-gradient(from 0.25turn at right top, red 90deg, blue 1turn)"), {
    type: "angular", center: [1, 0], angle: 90,
    stops: [{ color: "#ff0000", position: 0.25 }, { color: "#0000ff", position: 1 }],
  });
  const corner = paint("linear-gradient(to top right, red, blue)");
  assert.equal(corner?.type, "linear");
  assert.ok(corner?.type === "linear" && Math.abs(corner.angle! - 26.565051) < 0.0001);
});

test("el degradado repetitivo conserva la primera parada con alfa en su orden de pintura", () => {
  const result = webStyleOf(one({
    "background-color": "#17283a",
    "background-image": "repeating-linear-gradient(45deg, rgba(32, 64, 96, 0.5) 10px, red 20px), linear-gradient(red, blue)",
  }), 1);
  assert.equal(result.style.bg, "#17283a");
  assert.deepEqual(result.style.backgrounds, [
    { type: "solid", color: "#20406080" },
    { type: "linear", angle: 180, stops: [{ color: "#ff0000", position: 0 }, { color: "#0000ff", position: 1 }] },
  ]);
  assert.deepEqual(result.style.issues, ["background"]);
  assert.equal(result.gradient, true);
});

// ─── Imágenes ─────────────────────────────────────────────────────────────────────────────────────────────────

test("política de URL de imagen: http(s) ≤ 2048 o data:image base64 acotado", () => {
  assert.equal(webImageRef("https://cdn.test/a.png"), "https://cdn.test/a.png");
  assert.equal(webImageRef("data:image/png;base64,iVBORw0KGgo="), "data:image/png;base64,iVBORw0KGgo=");
  for (const bad of [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "blob:https://a.test/1",
    "/relativa.png",
    "https://a.test/con espacio.png",
    "https://a.test/" + "x".repeat(2048),
    "data:text/html;base64,PGI+",
    "data:image/png,sin-base64",
    "data:image/png;base64," + "A".repeat(WEB_IMAGE_MAX_DATA_URL),
  ]) {
    assert.equal(webImageRef(bad), null, bad.slice(0, 40));
  }
});

test("fondo con url() e <img> comparten índice; URLs fuera de política descartadas", () => {
  const doc = view([
    { parent: 0, name: "DIV", layouts: [{ bounds: [0, 0, 100, 100], style: { "background-image": 'url("https://cdn.test/foto.png"), linear-gradient(red, blue)', "background-size": "contain" } }] },
    { parent: 0, name: "IMG", src: "https://cdn.test/foto.png", layouts: [{ bounds: [0, 0, 50, 50], style: { "object-fit": "cover" } }] },
    { parent: 0, name: "DIV", layouts: [{ bounds: [0, 0, 10, 10], style: { "background-image": 'url("javascript:alert(1)")' } }] },
    { parent: 0, name: "IMG", src: "file:///etc/passwd", attrs: { src: "/x.png" }, layouts: [{ bounds: [0, 0, 50, 50], style: { "object-fit": "fill" } }] },
    { parent: 0, name: "IMG", attrs: { src: "https://cdn.test/b.png" }, layouts: [{ bounds: [0, 0, 50, 50], style: {} }] },
  ]);
  const images = createWebImageList();
  const bg = webStyleOf(doc, 1, { images });
  assert.deepEqual(bg.style.backgrounds, [
    { type: "image", image: 0, fit: "contain" },
    { type: "linear", angle: 180, stops: [{ color: "#ff0000", position: 0 }, { color: "#0000ff", position: 1 }] },
  ]);
  assert.equal(bg.gradient, false);
  assert.equal(webImageOf(doc, 2, images), 0, "misma URL, mismo índice");
  assert.equal(webFitOf(doc, 2), "cover");
  const bad = webStyleOf(doc, 3, { images });
  assert.equal(bad.style.backgrounds, undefined);
  assert.deepEqual(bad.style.issues, ["image"]);
  assert.equal(webImageOf(doc, 4, images), -1, "ni currentSourceURL file: ni src relativo");
  assert.equal(webFitOf(doc, 4), "stretch");
  assert.equal(webImageOf(doc, 5, images), 1, "src absoluto como reserva");
  assert.deepEqual(images.urls, ["https://cdn.test/foto.png", "https://cdn.test/b.png"]);
  // Sin lista de imágenes, el fondo de imagen se ignora.
  assert.deepEqual(webStyleOf(doc, 1).style.backgrounds?.map((paint) => paint.type), ["linear"]);
});

test("la lista de imágenes respeta su tope", () => {
  const images = createWebImageList(2);
  assert.equal(images.add("https://a.test/1.png"), 0);
  assert.equal(images.add("https://a.test/2.png"), 1);
  assert.equal(images.add("https://a.test/3.png"), -1);
  assert.equal(images.add("https://a.test/1.png"), 0);
  assert.equal(images.urls.length, 2);
});

// ─── Fuente y flex ────────────────────────────────────────────────────────────────────────────────────────────

test("fuente: familias limpias, peso, cursiva, interlineado, alineación, mayúsculas y subrayado", () => {
  const f = webFontOf(
    one({
      "font-family": '"Propia Fixture", Inter, sans-serif',
      "font-size": "15px",
      "font-weight": "700",
      "font-style": "oblique 10deg",
      "line-height": "21.75px",
      "letter-spacing": "-0.3px",
      color: "rgb(28, 35, 48)",
      "text-align": "end",
      "text-transform": "uppercase",
      "text-decoration-line": "underline line-through",
    }),
    1,
  );
  assert.deepEqual(f, {
    families: ["Propia Fixture", "Inter", "sans-serif"],
    size: 15,
    weight: 700,
    italic: true,
    lineHeight: 21.75,
    letterSpacing: -0.3,
    color: "#1c2330",
    align: "right",
    transform: "uppercase",
    decoration: "underline",
  });
  const d = webFontOf(one({ "text-align": "-webkit-center" }), 1);
  assert.equal(d.lineHeight, null);
  assert.equal(d.letterSpacing, 0);
  assert.equal(d.align, "center");
  assert.equal(d.transform, "none");
});

test("un layout de texto sin estilos hereda la fuente de su elemento", () => {
  const doc = view([
    { parent: 0, name: "P", layouts: [{ bounds: [0, 0, 100, 20], style: { "font-weight": "700", color: "rgb(255, 0, 0)" } }] },
    { parent: 1, name: "#text", type: 3, layouts: [{ bounds: [0, 0, 40, 20], text: "Hola", style: null }] },
  ]);
  assert.equal(styledLayoutOf(doc, 2), 1);
  assert.equal(webFontOf(doc, 2).weight, 700);
  assert.equal(webFontOf(doc, 2).color, "#ff0000");
});

test("flex: dirección, huecos y padding + borde por lado; sin flex, undefined", () => {
  const flex = webFlexOf(
    one({
      display: "inline-flex", "flex-direction": "column", "flex-wrap": "wrap", "align-items": "center", "justify-content": "space-between",
      "row-gap": "8px", "column-gap": "normal", "padding-top": "10px", "padding-right": "4px", "padding-bottom": "0px", "padding-left": "2px",
      "border-top-width": "1px", "border-top-style": "solid", "border-left-width": "3px", "border-left-style": "none",
    }),
    1,
  );
  assert.deepEqual(flex, { dir: "column", wrap: true, align: "center", justify: "space-between", gap: [8, 0], pad: [11, 4, 0, 2] });
  assert.equal(webFlexOf(one({ display: "block" }), 1), undefined);
  assert.equal(webFlexOf(one({ display: "flex", "align-items": "url(x)" }), 1)?.align, "normal");
  // Chrome 158 da `flow-end` para `flex-end` (grabación de formulario).
  assert.equal(webFlexOf(one({ display: "flex", "justify-content": "flow-end", "align-items": "flow-start" }), 1)?.justify, "flex-end");
  assert.equal(webFlexOf(one({ display: "flex", "align-items": "flow-start" }), 1)?.align, "flex-start");
});

test("campo nativo: accent-color en hex opaco, appearance y padding + borde por lado", () => {
  const look = webFieldLookOf(
    one({
      "accent-color": "rgb(47, 111, 222)", appearance: "auto",
      "padding-top": "9px", "padding-right": "11px", "padding-bottom": "9px", "padding-left": "11px",
      "border-top-width": "1px", "border-top-style": "solid", "border-right-width": "1px", "border-right-style": "solid",
      "border-bottom-width": "1px", "border-bottom-style": "solid", "border-left-width": "4px", "border-left-style": "none",
    }),
    1,
  );
  assert.deepEqual(look, { native: true, accent: "#2f6fde", pad: [10, 12, 10, 11] });
  // `auto` (o sin valor): el color de serie lo pone quien convierte.
  assert.equal(webFieldLookOf(one({ "accent-color": "auto" }), 1).accent, undefined);
  assert.equal(webFieldLookOf(one({}), 1).accent, undefined);
  // Transparente o inválido: tampoco; semitransparente: opaco (lo que pinta Chrome en la casilla).
  assert.equal(webFieldLookOf(one({ "accent-color": "rgba(0, 0, 0, 0)" }), 1).accent, undefined);
  assert.equal(webFieldLookOf(one({ "accent-color": "url(x)" }), 1).accent, undefined);
  assert.equal(webFieldLookOf(one({ "accent-color": "rgba(255, 0, 0, 0.5)" }), 1).accent, "#ff0000");
  assert.equal(webFieldLookOf(one({ appearance: "none" }), 1).native, false);
  assert.equal(webFieldLookOf(one({ appearance: "menulist-button" }), 1).native, true);
  // Paddings negativos o absurdos no salen del rango.
  assert.deepEqual(webFieldLookOf(one({ "padding-top": "-5px", "padding-left": "1e9px" }), 1).pad, [0, 0, 0, 100_000]);
  assert.deepEqual(webFieldLookOf(one({}), 99), { native: true, pad: [0, 0, 0, 0] });
});

// ─── Snapshots reales ─────────────────────────────────────────────────────────────────────────────────────────

test("formulario: bloque blanco con borde y radio 12; botón primario y fondo de página", () => {
  const doc = recorded("formulario");
  const section = nodeWhere(doc, (i) => doc.nodes.attrs[i]!["data-capture-region"] === "datos");
  const s = webStyleOf(doc, doc.layout.firstOfNode[section]!).style;
  assert.equal(s.bg, "#ffffff");
  assert.deepEqual(s.border, { w: [1, 1, 1, 1], c: ["#e3e6eb", "#e3e6eb", "#e3e6eb", "#e3e6eb"], style: "solid" });
  assert.deepEqual(s.radius, [12, 12, 12, 12]);
  const primary = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "btn primario");
  const f = webFontOf(doc, doc.layout.firstOfNode[primary]!);
  assert.equal(f.color, "#ffffff");
  assert.equal(f.weight, 600);
  assert.equal(webStyleOf(doc, doc.layout.firstOfNode[primary]!).style.bg, "#2f6fde");
  const actions = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "acciones");
  assert.deepEqual(webFlexOf(doc, doc.layout.firstOfNode[actions]!)?.justify, "flex-end");
  assert.equal(webPageBgOf(doc), "#f6f7f9");
});

test("formulario: acento de las casillas, padding de los campos y flecha nativa del select", () => {
  const doc = recorded("formulario");
  const byId = (id: string) => doc.layout.firstOfNode[nodeWhere(doc, (i) => doc.nodes.attrs[i]!.id === id)]!;
  for (const id of ["boletin", "llamadas", "canal-telefono"]) assert.deepEqual(webFieldLookOf(doc, byId(id)).accent, "#2f6fde", id);
  for (const id of ["nombre", "etapa", "notas", "clave"]) {
    const look = webFieldLookOf(doc, byId(id));
    assert.deepEqual(look.pad, [10, 12, 10, 12], id);
    assert.equal(look.native, true, id);
  }
});

test("pseudo: la insignia (999px) queda como píldora y el ::after del progreso trae su degradado", () => {
  const doc = recorded("pseudo");
  const badge = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "insignia");
  const layout = doc.layout.firstOfNode[badge]!;
  const h = doc.layout.bounds[layout]!.h;
  assert.deepEqual(webStyleOf(doc, layout).style.radius, [h / 2, h / 2, h / 2, h / 2].map((n) => Math.round(n * 100) / 100));
  const bar = nodeWhere(doc, (i) => doc.nodes.attrs[i]!.class === "progreso");
  const after = nodeWhere(doc, (i) => doc.nodes.parent[i] === bar && doc.nodes.pseudoType.get(i) === "after");
  const r = webStyleOf(doc, doc.layout.firstOfNode[after]!);
  assert.equal(r.gradient, false);
  assert.deepEqual(r.style.backgrounds?.[0]?.type, "linear");
});

test("estado-vivo: sombras reales del diálogo y del portal", () => {
  const doc = recorded("estado-vivo");
  const dialog = nodeWhere(doc, (i) => doc.nodes.name[i] === "DIALOG");
  const s = webStyleOf(doc, doc.layout.firstOfNode[dialog]!).style;
  assert.deepEqual(s.shadows, [{ x: 0, y: 24, blur: 60, spread: 0, color: "#0f172a47", inset: false }]);
  assert.deepEqual(s.radius, [14, 14, 14, 14]);
});
