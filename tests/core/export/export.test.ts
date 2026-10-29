import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { exportReact, themeCss } from "../../../src/core/export/exportReact.ts";
import { cssSafe } from "../../../src/core/model/safe.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import { starterDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** Documento inicial con una pantalla de prueba añadida a mano (sin pasar por ops). */
function withScreen(children: JavNode[], extra?: (doc: JavDocument) => void): JavDocument {
  const doc = structuredClone(starterDocument());
  doc.pages[0].children.push({ id: "t7-screen", type: "frame", name: "Prueba", x: 5000, y: 0, width: 400, height: 300, layout: "vertical", children });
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

test("tokens de interlineado y espaciado: tema --leading-*/--tracking-* y clases leading-*/tracking-*", () => {
  const doc = starterDocument();
  const css = themeCss(doc);
  assert.match(css, /--leading-jav-tight: 1\.15;/);
  assert.match(css, /--leading-jav-relaxed: 1\.5;/);
  assert.match(css, /--tracking-jav-tight: -0\.8px;/);
  assert.match(css, /--tracking-jav-wide: 0\.6px;/);
  assert.doesNotMatch(css, /--spacing-jav-text|--jav-text-leading|--jav-text-tracking/);
  const out = exportReact(doc, "jav-section-heading");
  assert.match(out.tsx, /leading-jav-tight/);
  assert.match(out.tsx, /leading-jav-relaxed/);
  assert.match(out.tsx, /tracking-jav-tight/);
  assert.match(out.tsx, /tracking-jav-wide/);
  assert.doesNotMatch(out.tsx, /leading-\[(?!1\.4\])|tracking-\[|\$jav/);
  transformSync(out.tsx, { loader: "tsx" });

  const shadcn = kitDocument("shadcn", "x");
  const shCss = themeCss(shadcn);
  assert.match(shCss, /--leading-normal: 1\.5;/);
  assert.match(shCss, /--leading-none: 1;/);
  assert.match(shCss, /--tracking-h2: -0\.75px;/);
  // La escala en em de Tailwind (`--tracking-tight`) no se pisa con px.
  assert.doesNotMatch(shCss, /--tracking-tight/);
  const sh = exportReact(shadcn, "sh-section-heading");
  assert.match(sh.tsx, /tracking-h2/);
  assert.match(sh.tsx, /leading-normal/);
});

test("interlineado y espaciado literales, variables de otro tipo y variables inexistentes", () => {
  const doc = withScreen(
    [
      { id: "t7-lit", type: "text", text: "a", lineHeight: 1.25, letterSpacing: -0.4 },
      { id: "t7-other", type: "text", text: "b", lineHeight: "$t7.lh", letterSpacing: "$jav.space.sm" },
      { id: "t7-missing", type: "text", text: "c", lineHeight: "$no.existe", letterSpacing: "$tampoco" },
    ],
    (d) => {
      d.variables["t7.lh"] = { type: "number", value: 1.6 };
    },
  );
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /leading-\[1\.25\] tracking-\[-0\.4px\]/);
  assert.match(out.tsx, /leading-\[1\.6\] tracking-\[8px\]/);
  assert.match(out.tsx, /leading-\[1\.4\] text-/);
  assert.doesNotMatch(out.tsx, /\$/);

  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /line-height:\s*1\.6/);
  assert.match(html, /letter-spacing:\s*8px/);
  assert.match(html, /letter-spacing:\s*-0\.4px/);
});

test("export HTML resuelve los tokens de interlineado y espaciado", () => {
  const html = exportHtml(starterDocument(), "jav-section-heading");
  assert.match(html, /line-height:\s*1\.15/);
  assert.match(html, /letter-spacing:\s*-0\.8px/);
  assert.match(html, /letter-spacing:\s*0\.6px/);
  assert.doesNotMatch(html, /\$jav/);
});

test("tokens: 'leading'/'tracking' sin prefijo tipográfico no son interlineado (pad.leading sigue siendo espaciado)", () => {
  const doc = withScreen(
    [
      { id: "t8-row", type: "frame", layout: "horizontal", padding: "$pad.leading", gap: "$icon.leading.gap", children: [] },
      { id: "t8-txt", type: "text", text: "a", lineHeight: "$t8.line-height.body", letterSpacing: "$font.tracking.wide" },
    ],
    (d) => {
      d.variables["pad.leading"] = { type: "number", value: 12 };
      d.variables["icon.leading.gap"] = { type: "number", value: 6 };
      d.variables["t8.line-height.body"] = { type: "number", value: 1.6 };
      d.variables["font.tracking.wide"] = { type: "number", value: 0.5 };
    },
  );
  const css = themeCss(doc);
  assert.match(css, /--spacing-pad-leading: 12px;/);
  assert.match(css, /--spacing-icon-leading-gap: 6px;/);
  assert.match(css, /--leading-t8-body: 1\.6;/);
  assert.match(css, /--tracking-wide: 0\.5px;/);
  assert.doesNotMatch(css, /--leading-(pad|icon)/);
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /p-pad-leading/);
  assert.match(out.tsx, /gap-icon-leading-gap/);
  assert.match(out.tsx, /leading-t8-body/);
  // jav.text.leading.* / text.leading.* siguen siendo interlineado.
  assert.match(css, /--leading-jav-tight: 1\.15;/);
});

test("interlineado literal exacto y ≤ 0 → 1.4 en la exportación React", () => {
  const doc = withScreen([
    { id: "t9-a", type: "text", text: "a", lineHeight: 1.23456 },
    { id: "t9-b", type: "text", text: "b", lineHeight: 0 },
  ]);
  const out = exportReact(doc, "t7-screen");
  assert.match(out.tsx, /leading-\[1\.23456\]/);
  assert.match(out.tsx, /leading-\[1\.4\]/);
  assert.doesNotMatch(out.tsx, /leading-\[0\]/);
});

test("cssSafe neutraliza comentarios CSS y el tema no queda con un comentario abierto", () => {
  assert.equal(cssSafe("red /* x"), "red  x");
  assert.equal(cssSafe("a */ b"), "a  b");
  assert.doesNotMatch(cssSafe("//**"), /\/\*|\*\//);
  assert.doesNotMatch(cssSafe("ur/**/l(x)"), /url\(/i);
  const doc = structuredClone(starterDocument());
  // Valor manipulado que no pasó por la validación (p. ej. un .jav editado a mano).
  doc.variables["t10.raw"] = { type: "color", value: "#fff /* abierto" } as never;
  const css = themeCss(doc);
  const body = css.slice(css.indexOf("*/") + 2);
  assert.doesNotMatch(body, /\/\*/);
});

/** Documento inicial con una segunda página «Pantallas» con un solo nodo. */
function twoPages(): JavDocument {
  const doc = structuredClone(starterDocument());
  doc.pages.push({
    id: "pg-screens",
    name: "Pantallas",
    children: [{ id: "p2-only", type: "text", text: "Solo en la página 2", x: 0, y: 0 }],
  });
  return doc;
}

test("export HTML de la página 2 no incluye nodos de la 1", () => {
  const doc = twoPages();
  for (const page of ["pg-screens", "pantallas"]) {
    const html = exportHtml(doc, { page });
    assert.match(html, /Solo en la página 2/);
    assert.doesNotMatch(html, /Hola, Jav|Componentes Jav|data-name="Jav/);
    assert.match(html, /<title>Jav Starter · Pantallas<\/title>/);
    assert.match(html, /<!-- Página: Pantallas -->/);
  }
  // Sin destino: la primera página, sin nodos de la segunda.
  const first = exportHtml(doc);
  assert.match(first, /Hola, Jav/);
  assert.doesNotMatch(first, /Solo en la página 2/);
  // Un id sigue exportando el nodo aunque esté en otra página (string y objeto).
  assert.match(exportHtml(doc, "p2-only"), /Solo en la página 2/);
  assert.match(exportHtml(doc, { id: "p2-only" }), /Solo en la página 2/);
  assert.throws(() => exportHtml(doc, { page: "Nada" }), /página "Nada" no existe; usa el id o el nombre que da jav_get_state/);
});

test("export HTML: un nombre de página malicioso (forzado) sale escapado en el título y el comentario", () => {
  const doc = twoPages();
  doc.pages[1].name = "</title><script>alert(1)</script> --> <!-- x";
  doc.name = "Doc </title><script>";
  const html = exportHtml(doc, { page: "pg-screens" });
  assert.doesNotMatch(html, /<script>alert|<\/title><script>/);
  assert.equal(html.match(/<\/title>/g)?.length, 1, "solo el cierre propio del título");
  assert.match(html, /<title>Doc &lt;\/title&gt;&lt;script&gt; · &lt;\/title&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; --&gt; &lt;!-- x<\/title>/);
  // El comentario no se cierra antes de tiempo: un único "-->" por cada "<!--" del cuerpo.
  const body = html.slice(html.indexOf("<body>"));
  assert.equal(body.split("<!--").length, body.split("-->").length);
  assert.match(body, /<!-- Página: &lt;\/title&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt; - -&gt; &lt;!- - x -->/);
});

test("HTML de página: el body toma el fondo de la página (resuelto) o el papel Jav por defecto", () => {
  const start = starterDocument();
  assert.match(exportHtml(start, { page: start.pages[0]!.id }), /background:#f4f3ef/);
  const doc = applyOps(start, [{ op: "updatePage", page: start.pages[0]!.id, props: { background: "#101014" } }]).doc;
  assert.match(exportHtml(doc, { page: doc.pages[0]!.id }), /body\{margin:0;background:#101014;/);
});
