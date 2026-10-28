import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportHtml } from "./exportHtml.ts";
import { exportReact, themeCss } from "./exportReact.ts";
import { kitDocument } from "./kits/index.ts";
import { starterDocument } from "./starter.ts";
import type { JavDocument, JavNode } from "./types.ts";

/** Documento inicial con una pantalla de prueba añadida a mano (sin pasar por ops). */
function withScreen(children: JavNode[], extra?: (doc: JavDocument) => void): JavDocument {
  const doc = structuredClone(starterDocument());
  doc.children.push({ id: "t7-screen", type: "frame", name: "Prueba", x: 5000, y: 0, width: 400, height: 300, layout: "vertical", children });
  extra?.(doc);
  return doc;
}

test("export React: icono inexistente → CircleQuestionMark; alias → canónico", () => {
  const doc = withScreen([
    { id: "t7-chrome", type: "icon", icon: "chrome", width: 16, height: 16 },
    { id: "t7-help", type: "icon", icon: "circle-help", width: 16, height: 16 },
    { id: "t7-arrow", type: "icon", icon: "ArrowRight", width: 16, height: 16 },
  ]);
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /import \{ ArrowRight, CircleQuestionMark \} from "lucide-react";/);
  assert.doesNotMatch(out.tsx, /Chrome|CircleHelp/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("export HTML: data-lucide solo con nombres canónicos o circle-question-mark", () => {
  const doc = withScreen([
    { id: "t7-chrome", type: "icon", icon: "chrome", width: 16, height: 16 },
    { id: "t7-arrow", type: "icon", icon: "ArrowRight", width: 16, height: 16 },
  ]);
  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /data-lucide="circle-question-mark"/);
  assert.match(html, /data-lucide="arrow-right"/);
  assert.doesNotMatch(html, /data-lucide="chrome"/);
});

test("export React: borde por lado con inset-shadow, combinable con shadow", () => {
  const doc = withScreen([
    { id: "t7-bottom", type: "frame", width: 100, height: 40, stroke: { color: "$jav.line", width: 1, sides: ["bottom"] } },
    {
      id: "t7-tl",
      type: "frame",
      width: 100,
      height: 40,
      stroke: { color: "#ff0000", width: 2, sides: ["top", "left"] },
      shadow: { x: 0, y: 4, blur: 8, color: "#00000022" },
    },
    { id: "t7-all", type: "frame", width: 100, height: 40, stroke: { color: "$jav.line", width: 1, sides: ["top", "right", "bottom", "left"] } },
    { id: "t7-none", type: "frame", width: 100, height: 40, stroke: { color: "$jav.line", width: 2 } },
  ]);
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /inset-shadow-\[0_-1px_0_0_var\(--color-jav-line\)\]/);
  assert.match(out.tsx, /inset-shadow-\[0_2px_0_0_#ff0000,2px_0_0_0_#ff0000\] shadow-\[0px_4px_8px_0px_#00000022\]/);
  // Cuatro lados o sin `sides`: el borde completo de siempre.
  assert.match(out.tsx, /inset-ring inset-ring-jav-line/);
  assert.match(out.tsx, /inset-ring-2 inset-ring-jav-line/);
  assert.equal(out.tsx.match(/inset-shadow-/g)?.length, 2);
  transformSync(out.tsx, { loader: "tsx" });
});

test("tokens tipográficos: tema --text-*/--font-weight-* y clases text-*/font-*", () => {
  const doc = starterDocument();
  const css = themeCss(doc);
  assert.match(css, /--text-jav-h2: 32px;/);
  assert.match(css, /--font-weight-jav-semibold: 600;/);
  assert.doesNotMatch(css, /--spacing-jav-text|--spacing-[a-z-]*size/);
  const out = exportReact(doc, "jav-section-heading");
  assert.match(out.tsx, /text-jav-h2/);
  assert.match(out.tsx, /font-jav-bold/);
  assert.match(out.tsx, /font-jav-semibold/);
  assert.doesNotMatch(out.tsx, /var\(--jav-text|text-\[length:/);

  const shadcn = kitDocument("shadcn", "x");
  const shCss = themeCss(shadcn);
  assert.match(shCss, /--text-h2: 30px;/);
  assert.match(shCss, /--font-weight-semibold: 600;/);
  const sh = exportReact(shadcn, "sh-section-heading");
  assert.match(sh.tsx, /text-h2/);
  assert.match(sh.tsx, /font-semibold/);
});

test("una variable con «size» usada como fontSize apunta al nombre que tiene en el tema", () => {
  const doc = withScreen([{ id: "t7-txt", type: "text", text: "Hola", fontSize: "$heading-size" }], (d) => {
    d.variables["heading-size"] = { type: "number", value: 22 };
  });
  const out = exportReact(doc, "t7-screen");
  const theme = out.css.match(/--spacing-heading-size: 22px;/);
  assert.ok(theme, out.css);
  assert.match(out.tsx, /text-\[length:var\(--spacing-heading-size\)\]/);
});

test("el Encabezado de sección se exporta como componente con eyebrow/title/description", () => {
  const doc = withScreen([
    {
      id: "t7-heading",
      type: "instance",
      ref: "jav-section-heading",
      overrides: { "jav-sechead-eyebrow": { text: "Testimonios" }, "jav-sechead-title": { text: "Lo que dicen" }, "jav-sechead-description": { text: "Equipos reales." } },
    },
  ]);
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /export function JavEncabezadoDeSeccion\(\{ eyebrow = "Antetítulo", title = "Título de la sección", description = /);
  assert.match(out.tsx, /<JavEncabezadoDeSeccion eyebrow="Testimonios" title="Lo que dicen" description="Equipos reales\."/);
  transformSync(out.tsx, { loader: "tsx" });
});
