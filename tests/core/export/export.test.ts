import assert from "node:assert/strict";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { exportReact, themeCss } from "../../../src/core/export/exportReact.ts";
import { cssSafe } from "../../../src/core/model/safe.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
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

// ── Temas (spec 010 · T6) ───────────────────────────────────────────────

/** Documento inicial (ya con Modo: Claro/Oscuro) con un frame oscuro y uno claro hermanos, y un alias. */
function themedDoc(): JavDocument {
  const doc = withScreen([], (d) => {
    d.variables["brand"] = { type: "color", value: "$jav.ink" };
    d.variables["brand.strong"] = { type: "color", value: "$brand" };
    d.pages[0].children.push(
      {
        id: "t6-dark",
        type: "frame",
        name: "Oscuro",
        x: 6000,
        y: 0,
        width: 200,
        height: 100,
        layout: "vertical",
        fill: "$jav.paper",
        theme: { modo: "oscuro" },
        children: [
          { id: "t6-dark-text", type: "text", text: "Hola", color: "$jav.ink" },
          { id: "t6-dark-btn", type: "instance", ref: "jav-button" },
        ],
      },
      {
        id: "t6-light",
        type: "frame",
        x: 6300,
        y: 0,
        width: 200,
        height: 100,
        layout: "vertical",
        children: [{ id: "t6-light-text", type: "text", text: "Hola", color: "$jav.ink" }],
      },
    );
  });
  return doc;
}

test("temas · HTML: el subárbol del frame oscuro se pinta en oscuro y el hermano en claro", () => {
  const doc = themedDoc();
  const ink = doc.variables["jav.ink"];
  assert.equal(ink.axis, "modo");
  const dark = String(ink.values?.oscuro);
  const light = String(ink.value);
  const page = exportHtml(doc);
  const darkText = page.match(/<div style="([^"]*)">Hola<\/div>/g) ?? [];
  assert.equal(darkText.length, 2);
  assert.ok(darkText[0].includes(`color:${dark}`) || darkText[0].includes(`color: ${dark}`), darkText[0]);
  assert.ok(darkText[1].includes(light), darkText[1]);

  // Exportar el hijo suelto usa los modos que hereda en el documento.
  const child = exportHtml(doc, "t6-dark-text");
  assert.ok(child.includes(dark), "el hijo de un frame oscuro se exporta en oscuro");
  const sibling = exportHtml(doc, "t6-light-text");
  assert.ok(sibling.includes(light) && !sibling.includes(dark));
});

test("temas · themeCss: bloque oscuro con .dark, alias redeclarados, auto y cabecera", () => {
  const doc = themedDoc();
  const css = themeCss(doc);
  // @theme con el primer modo y los alias como var().
  assert.match(css, /@theme \{[^}]*--color-brand: var\(--color-jav-ink\);/);
  assert.match(css, /@theme \{[^}]*--color-brand-strong: var\(--color-brand\);/);
  const block = css.match(/\[data-theme-modo="oscuro"\], \.dark \{([^}]*)\}/);
  assert.ok(block, css);
  assert.match(block[1], new RegExp(`--color-jav-ink: ${doc.variables["jav.ink"].values!.oscuro};`));
  // Toda la cadena de alias que pasa por jav.ink se redeclara en el bloque.
  assert.match(block[1], /--color-brand: var\(--color-jav-ink\);/);
  assert.match(block[1], /--color-brand-strong: var\(--color-brand\);/);
  // El predeterminado también tiene bloque: un frame claro dentro de uno oscuro vuelve a claro.
  assert.match(css, /\[data-theme-modo="claro"\], \[data-theme-modo="auto"\] \{[^}]*--color-brand: var\(--color-jav-ink\);/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\n  \[data-theme-modo="auto"\] \{[^}]*--color-jav-ink:/);
  assert.match(css, /Temas: Modo \(Claro, Oscuro\)\. Aplica un tema con data-theme-modo="oscuro" o la clase \.dark; "auto" sigue al sistema\. \*\//);
});

test("temas · themeCss: alias numérico como var(), alias roto resuelto como falta", () => {
  const doc = themedDoc();
  doc.variables["gap.card"] = { type: "number", value: "$jav.space.md" };
  doc.variables["broken"] = { type: "color", value: "$no.existe" };
  const css = themeCss(doc);
  assert.match(css, /--spacing-gap-card: var\(--spacing-jav-md\);/);
  assert.match(css, /--color-broken: #ff2fd6;/);
});

test("temas · exportReact: data-theme y dark en el frame, en un hijo exportado suelto, y no en el claro", () => {
  const doc = themedDoc();
  const out = exportReact(doc, "t6-dark");
  assert.match(out.tsx, /<div className="[^"]*\bdark\b[^"]*" data-name="Oscuro" data-theme-modo="oscuro">/);
  // La instancia dentro del frame oscuro hereda (sin atributos propios) y sigue siendo llamada al componente.
  assert.equal(out.tsx.match(/data-theme-modo/g)?.length, 1);
  transformSync(out.tsx, { loader: "tsx" });

  const child = exportReact(doc, "t6-dark-text");
  assert.match(child.tsx, /<p className="[^"]*\bdark\b[^"]*" data-theme-modo="oscuro">/);

  const light = exportReact(doc, "t6-light");
  assert.doesNotMatch(light.tsx, /data-theme-|\bdark\b/);
});

test("temas · exportReact: frame claro dentro de uno oscuro y componente con tema propio", () => {
  const doc = themedDoc();
  const dark = doc.pages[0].children.find((n) => n.id === "t6-dark")!;
  dark.children!.push({ id: "t6-back", type: "frame", width: 50, height: 50, theme: { modo: "claro" } });
  const comp = doc.pages[0].children.find((n) => n.id === "jav-kit");
  assert.ok(comp);
  const out = exportReact(doc, "t6-dark");
  assert.match(out.tsx, /data-theme-modo="claro"/);
  assert.equal(out.tsx.match(/\bdark\b/g)?.length, 1);
  transformSync(out.tsx, { loader: "tsx" });
});

test("temas · nombres de eje y modo con */ no rompen el comentario; ids inválidos no llegan a selectores", () => {
  const doc = themedDoc();
  doc.themes = [{ id: "modo", name: "Mo*/do", modes: [{ id: "claro", name: "Cla*/ro" }, { id: "oscuro", name: "Os*/curo" }] }];
  const css = themeCss(doc);
  const header = css.slice(0, css.indexOf("*/") + 2);
  assert.ok(header.startsWith("/* Tokens") && css.indexOf("*/") === css.indexOf(" */\n@theme") + 1, header);
  // Documento manipulado: un id de eje con comillas no se emite en selectores ni en atributos.
  const bad = themedDoc();
  bad.themes = [{ id: 'x"] {} body {', name: "X", modes: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }];
  bad.variables["jav.ink"] = { ...bad.variables["jav.ink"], axis: 'x"] {} body {', values: { b: "#000000" } };
  const badCss = themeCss(bad);
  assert.doesNotMatch(badCss, /body \{|data-theme-x/);
  const tsx = exportReact(bad, "t6-dark").tsx;
  assert.doesNotMatch(tsx, /data-theme-x/);
});

// ── Tipografía (spec 011 · T7) ─────────────────────────────────────────

/** WOFF2 mínimo: solo la firma (la exportación no lo decodifica). */
const WOFF2_DATA = "d09GMgABAAAAAA==";

function typographyDoc(): JavDocument {
  return withScreen(
    [
      { id: "t7-play", type: "text", text: "Titular", fontFamily: "Playfair Display", fontWeight: 700, fontStyle: "italic", textDecoration: "underline", textTransform: "uppercase" },
      { id: "t7-own", type: "text", text: "Propia", fontFamily: "Acme Sans" },
      {
        id: "t7-link",
        type: "frame",
        width: 200,
        height: 40,
        href: "https://jav.design/?a=1&b=2",
        children: [{ id: "t7-inner", type: "text", text: "Dentro", href: "#ancla" }],
      },
      { id: "t7-clamp", type: "text", text: "Uno dos tres cuatro cinco", width: 120, height: 60, maxLines: 2, verticalAlign: "middle" },
      { id: "t7-sys", type: "text", text: "Sistema", fontFamily: "Helvetica Neue" },
      { id: "t7-bold", type: "text", text: "Bold", fontFamily: "Bold" },
      { id: "t7-strike", type: "text", text: "Tachado", textDecoration: "line-through", textTransform: "capitalize", href: "mailto:hola@jav.design" },
    ],
    (doc) => {
      doc.fonts = { "f-0123456789ab": { family: "Acme Sans", weight: 400, style: "normal", format: "woff2", data: WOFF2_DATA, file: "AcmeSans.woff2" } };
    },
  );
}

test("tipografía · exportHtml: <link> css2 con pesos/estilos usados, @font-face data:, <a>, recorte y vertical", () => {
  const html = exportHtml(typographyDoc(), "t7-screen");
  const link = /<link href="([^"]+)" rel="stylesheet">/.exec(html)?.[1].replace(/&amp;/g, "&");
  assert.ok(link, html);
  assert.match(link, /family=Playfair\+Display:ital,wght@1,700(&|$)/);
  assert.match(link, /family=Inter:wght@400;500;600;700;800/);
  assert.match(link, /display=swap/);
  // Ni la propia ni la del sistema van a Google.
  assert.doesNotMatch(link, /Acme|Helvetica|Bold/);
  assert.match(html, /@font-face \{ font-family: "Acme Sans"; src: url\(data:font\/woff2;base64,d09GMgABAAAAAA==\) format\("woff2"\); font-weight: 400; font-style: normal; font-display: swap; \}/);
  assert.match(html, /<a href="https:\/\/jav\.design\/\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer" style="[^"]*display:block/);
  // mailto no abre otra pestaña.
  assert.match(html, /<a href="mailto:hola@jav\.design" style=/);
  // El texto con enlace dentro del frame enlazado se exporta sin <a>.
  assert.match(html, /<!-- enlace omitido: dentro de otro enlace -->\n\s*<div style="[^"]*">Dentro<\/div>/);
  assert.doesNotMatch(html, /href="#ancla"/);
  assert.match(html, /<span style="display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden">Uno dos/);
  assert.match(html, /justify-content:center;overflow:hidden"[^>]*><span/);
  assert.match(html, /font-style:italic;text-decoration-line:underline;text-transform:uppercase/);
});

test("tipografía · exportHtml: solo las fuentes de lo exportado; sin propias usadas no hay <style> de @font-face", () => {
  const doc = typographyDoc();
  const html = exportHtml(doc, "t7-sys");
  assert.doesNotMatch(html, /@font-face|Playfair/);
  assert.match(html, /css2\?family=Inter:wght@400;500;600;700;800&amp;display=swap/);
});

test("tipografía · exportReact: tokens --font-*, @font-face, googleHref y clases de D7", () => {
  const out = exportReact(typographyDoc(), "t7-screen");
  assert.equal(out.fonts.googleHref, "https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@1,700&display=swap");
  assert.match(out.css, /--font-playfair-display: "Playfair Display", ui-sans-serif, system-ui, sans-serif;/);
  assert.match(out.css, /--font-acme-sans: "Acme Sans"/);
  assert.match(out.css, /--font-helvetica-neue: "Helvetica Neue"/);
  // `bold` chocaría con la utilidad de peso: sufijo -font.
  assert.match(out.css, /--font-bold-font: "Bold"/);
  assert.doesNotMatch(out.css, /--font-inter:/);
  // Cabecera con el <link> y @font-face antes de @theme.
  assert.ok(out.css.indexOf(`<link rel="stylesheet" href="${out.fonts.googleHref}">`) < out.css.indexOf("*/"));
  assert.ok(out.css.indexOf("@font-face") > out.css.indexOf("*/") && out.css.indexOf("@font-face") < out.css.indexOf("@theme"));
  assert.match(out.css, /url\(data:font\/woff2;base64,d09GMgABAAAAAA==\) format\("woff2"\)/);

  assert.match(out.tsx, /<p className="[^"]*font-playfair-display[^"]*italic underline uppercase[^"]*">Titular<\/p>/);
  assert.match(out.tsx, /font-acme-sans/);
  assert.match(out.tsx, /font-helvetica-neue/);
  assert.match(out.tsx, /font-bold-font/);
  assert.doesNotMatch(out.tsx, /font-\['/);
  assert.match(out.tsx, /<a href=\{"https:\/\/jav\.design\/\?a=1&b=2"\} target="_blank" rel="noopener noreferrer" className="[^"]*\bblock\b/);
  assert.match(out.tsx, /\{\/\* enlace omitido: dentro de otro enlace \*\/\}\n\s*<p [^>]*>Dentro<\/p>/);
  assert.match(out.tsx, /<p className="[^"]*flex flex-col justify-center overflow-hidden"><span className="line-clamp-2">Uno dos/);
  assert.match(out.tsx, /<a href="mailto:hola@jav\.design" className="[^"]*line-through capitalize[^"]*\bblock\b/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("tipografía · exportReact: sin familias de Google, googleHref null; vertical sin efecto con alto hug", () => {
  const doc = withScreen([{ id: "t7-a", type: "text", text: "A", verticalAlign: "bottom", maxLines: 3, width: 100 }]);
  const out = exportReact(doc, "t7-screen");
  assert.equal(out.fonts.googleHref, null);
  assert.doesNotMatch(out.css, /Fuentes de Google|@font-face|--font-(?!weight-)/);
  assert.match(out.tsx, /<span className="line-clamp-3">A<\/span>/);
  assert.doesNotMatch(out.tsx, /justify-end|overflow-hidden/);
});

test("tipografía · href inválido o en un tipo sin enlace no genera <a>", () => {
  const doc = withScreen([
    { id: "t7-bad", type: "text", text: "Mal", href: "javascript:alert(1)" },
    { id: "t7-rect", type: "rect", width: 10, height: 10, href: "https://jav.design" },
  ]);
  assert.doesNotMatch(exportHtml(doc, "t7-screen"), /<a |javascript:/);
  const out = exportReact(doc, "t7-screen");
  assert.doesNotMatch(out.tsx, /<a |javascript:/);
});

// ── Spec 012 · rellenos, bordes y efectos ───────────────────────────────

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** La tarjeta de «hecho cuando» de la spec 012 (T8). */
function fxCard(extra: Record<string, unknown> = {}): JavNode {
  return {
    id: "fx-card",
    type: "frame",
    name: "Tarjeta",
    width: 240,
    height: 160,
    radius: 16,
    fill: [
      { type: "image", src: PNG, fit: "contain" },
      { type: "linear", angle: 135, stops: ["$jav.violet", "#ff7a45"] },
      { type: "solid", color: "#ff0000", opacity: 0.4 },
    ],
    stroke: [
      { color: "$jav.line", width: 2, align: "outside" },
      { color: "#00ff00", width: 1, style: "dashed" },
    ],
    shadow: [
      { x: 0, y: 1, blur: 2, color: "rgba(20,19,26,0.08)" },
      { x: 0, y: 12, blur: 32, spread: -8, color: "rgba(20,19,26,0.18)" },
      { x: 0, y: 2, blur: 4, color: "#000000", inset: true },
    ],
    backdropBlur: 24,
    blendMode: "multiply",
    children: [{ id: "fx-title", type: "text", text: "Hola" }],
    ...extra,
  } as unknown as JavNode;
}

test("012 · documento antiguo: HTML y TSX byte a byte como antes de la spec (instantánea)", async () => {
  const { readFileSync } = await import("node:fs");
  const legacy = JSON.parse(readFileSync(new URL("../../fixtures/render/legacy-styles.json", import.meta.url), "utf8")).legacy as JavDocument;
  const { expected } = JSON.parse(readFileSync(new URL("../../fixtures/export/legacy-exports.json", import.meta.url), "utf8")) as {
    expected: Record<string, string>;
  };
  for (const p of legacy.pages) assert.equal(exportHtml(legacy, { page: p.id }), expected[`html:${p.id}`]);
  for (const p of legacy.pages) {
    for (const n of p.children) {
      const out = exportReact(legacy, n.id);
      assert.equal(out.tsx, expected[`tsx:${n.id}`]);
      assert.equal(out.css, expected[`css:${n.id}`]);
    }
  }
});

test("012 · exportHtml de la tarjeta: capas en orden, bordes, sombras, outline, desenfoque y fusión aislada", () => {
  const doc = withScreen([fxCard()]);
  const html = exportHtml(doc, "fx-card");
  const style = html.match(/<div style="([^"]*)" data-name="Tarjeta">/)?.[1].replace(/&quot;/g, '"');
  assert.ok(style, "la tarjeta sale con su estilo");
  const img = style.indexOf(`url("${PNG}") center / contain no-repeat`);
  const grad = style.indexOf("linear-gradient(135deg, #5B4BFF 0%, #ff7a45 100%)");
  const solid = style.indexOf("linear-gradient(color-mix(in srgb, #ff0000 40%, transparent), color-mix(in srgb, #ff0000 40%, transparent))");
  assert.ok(img >= 0 && grad > img && solid > grad, "background: imagen, degradado y sólida, en ese orden");
  assert.match(
    style,
    /box-shadow:0 0 0 2px #E7E4DC, 0px 1px 2px 0px rgba\(20,19,26,0\.08\), 0px 12px 32px -8px rgba\(20,19,26,0\.18\), inset 0px 2px 4px 0px #000000;/,
  );
  assert.match(style, /outline:1px dashed #00ff00;outline-offset:-1px/);
  assert.match(style, /backdrop-filter:blur\(24px\);-webkit-backdrop-filter:blur\(24px\)/);
  assert.match(style, /mix-blend-mode:multiply/);
  assert.match(html, /<div style="position:relative;min-height:100vh;isolation:isolate">/);
  assert.doesNotMatch(html, /aria-hidden/, "sin imagen translúcida no hay capas div");
});

test("012 · exportHtml: el tema del frame cambia la parada $variable; sin blendMode no hay isolation", () => {
  const doc = withScreen([fxCard({ blendMode: undefined, theme: { modo: "oscuro" } })]);
  const html = exportHtml(doc, "fx-card");
  assert.match(html, /linear-gradient\(135deg, #8478FF 0%, #ff7a45 100%\)/);
  assert.match(html, /<div style="position:relative;min-height:100vh">/);
});

test("012 · exportReact de la tarjeta: style con var(--color-…), shadow-[…] completa, outline, blur, fusión e isolate", () => {
  const doc = withScreen([fxCard()]);
  const out = exportReact(doc, "fx-card");
  const style = out.tsx.match(/style=\{(\{[^\n]*?\})\}/)?.[1];
  assert.ok(style, "la tarjeta lleva style={{…}}");
  const css = JSON.parse(style) as { background: string };
  assert.equal(
    css.background,
    `url("${PNG}") center / contain no-repeat, linear-gradient(135deg, var(--color-jav-violet) 0%, #ff7a45 100%), ` +
      "linear-gradient(color-mix(in srgb, #ff0000 40%, transparent), color-mix(in srgb, #ff0000 40%, transparent))",
  );
  const classes = out.tsx.match(/<div className="([^"]*)" style=/)?.[1].split(" ") ?? [];
  assert.ok(classes.includes("shadow-[0_0_0_2px_var(--color-jav-line),0px_1px_2px_0px_rgba(20,19,26,0.08),0px_12px_32px_-8px_rgba(20,19,26,0.18),inset_0px_2px_4px_0px_#000000]"));
  for (const c of ["outline-dashed", "outline-1", "outline-offset-[-1px]", "outline-[#00ff00]", "backdrop-blur-[24px]", "mix-blend-multiply", "isolate"]) {
    assert.ok(classes.includes(c), `falta ${c} en ${classes.join(" ")}`);
  }
  // Ninguna clase lleva una imagen (cssSafe borra `url(`): las imágenes van en style.
  for (const cls of out.tsx.matchAll(/className="([^"]*)"/g)) assert.doesNotMatch(cls[1], /url|data:/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("012 · exportReact: un degradado → bg-[…]; una sólida limpia en lista → bg-color; borde interior único → inset-ring", () => {
  const doc = withScreen([
    { id: "g1", type: "rect", width: 10, height: 10, fill: { type: "radial", center: [0.5, 0.3], size: [0.6, 0.6], stops: ["$jav.violet", "#fff"] } },
    { id: "g2", type: "rect", width: 10, height: 10, fill: ["#123456"] },
    { id: "g3", type: "rect", width: 10, height: 10, fill: { type: "angular", stops: ["#000", "#fff"] }, stroke: [{ color: "$jav.line", width: 1 }], shadow: [{ x: 0, y: 2, blur: 4, color: "#000", inset: true }] },
    { id: "g4", type: "rect", width: 10, height: 10, fill: [{ type: "solid", color: "#fff", blendMode: "screen" }, "#000"], blur: 300, stroke: { color: "#f00", width: 2, align: "center", sides: ["bottom"] } },
  ] as unknown as JavNode[]);
  const tsx = exportReact(doc, "t7-screen").tsx;
  assert.match(tsx, /bg-\[radial-gradient\(60%_60%_at_50%_30%,var\(--color-jav-violet\)_0%,#fff_100%\)\]/);
  assert.match(tsx, /bg-\[#123456\]/);
  assert.match(tsx, /bg-\[conic-gradient\(from_0deg_at_50%_50%,#000_0%,#fff_100%\)\] inset-ring inset-ring-jav-line shadow-\[inset_0px_2px_4px_0px_#000\]/);
  // Fusión por capa → style con backgroundBlendMode; borde centrado por lado → mitad dentro y mitad fuera.
  assert.match(tsx, /style=\{\{"background":"linear-gradient\(#fff, #fff\), linear-gradient\(#000, #000\)","backgroundBlendMode":"screen, normal"\}\}/);
  assert.match(tsx, /shadow-\[inset_0_-1px_0_0_#f00,0_1px_0_0_#f00\]/);
  assert.match(tsx, /blur-\[250px\]/);
  assert.doesNotMatch(tsx, /isolate/);
  transformSync(tsx, { loader: "tsx" });
});

test("012 · modo capas (imagen < 100 %): div aria-hidden primeros hijos en HTML y TSX, con isolate", () => {
  const card = fxCard({
    fill: [{ type: "image", src: PNG, opacity: 0.5, blendMode: "overlay" }, "#ffffff"],
    stroke: undefined,
    shadow: undefined,
    backdropBlur: undefined,
    blendMode: undefined,
  });
  const doc = withScreen([card, { id: "fx-img", type: "image", src: PNG, fill: [{ type: "image", src: PNG, opacity: 0.5 }], width: 50, height: 50 } as unknown as JavNode]);
  const html = exportHtml(doc, "t7-screen");
  const block = html.slice(html.indexOf('data-name="Tarjeta"'));
  const first = block.split("\n").slice(1, 3);
  assert.match(first[0], /<div aria-hidden="true" style="position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1;background:linear-gradient\(#ffffff, #ffffff\)"><\/div>/);
  assert.match(first[1], /<div aria-hidden="true" style="[^"]*z-index:-1;background:url\(&quot;data:image\/png[^"]*opacity:0\.5;mix-blend-mode:overlay"><\/div>/);
  assert.match(html.match(/<div style="([^"]*)" data-name="Tarjeta">/)![1], /isolation:isolate/);
  assert.doesNotMatch(html.match(/<div style="([^"]*)" data-name="Tarjeta">/)![1], /background:/);

  const tsx = exportReact(doc, "t7-screen").tsx;
  const lines = tsx.split("\n");
  const at = lines.findIndex((l) => l.includes('data-name="Tarjeta"'));
  assert.match(lines[at], /\bisolate\b/);
  assert.match(lines[at + 1], /<div aria-hidden className="pointer-events-none absolute inset-0 -z-10 rounded-\[inherit\]" style=\{\{"background":"linear-gradient\(#ffffff, #ffffff\)"\}\} \/>/);
  assert.match(lines[at + 2], /style=\{\{"background":"url\(\\"data:image\/png[^}]*","opacity":0\.5,"mixBlendMode":"overlay"\}\} \/>/);
  // Una imagen con capas no puede ser <img> (no tiene hijos): div sin rol ni nombre inventado cuando no hay `alt` (U12),
  // igual que el HTML estático; su nombre de capa nunca se convierte en etiqueta accesible.
  assert.match(tsx, /<div className="[^"]*\bisolate\b[^"]*">/);
  assert.doesNotMatch(tsx, /role="img"|aria-label=/);
  for (const cls of tsx.matchAll(/className="([^"]*)"/g)) assert.doesNotMatch(cls[1], /url|data:/);
  transformSync(tsx, { loader: "tsx" });
});

test("012 · texto con fill en lista: no pinta capas y su color de reserva no usa la lista", () => {
  const doc = withScreen([{ id: "tx", type: "text", text: "A", fill: [{ type: "solid", color: "#ff0000", opacity: 0.5 }] } as unknown as JavNode]);
  const tsx = exportReact(doc, "tx").tsx;
  assert.match(tsx, /text-\[#111111\]/);
  assert.doesNotMatch(tsx, /style=|bg-/);
  const html = exportHtml(doc, "tx");
  assert.doesNotMatch(html.slice(html.indexOf("<body>")), /background|aria-hidden/);
});

test("012 · instancia: blendMode/blur/backdropBlur de la raíz impiden la llamada y salen como override", () => {
  const doc = withScreen([], (d) => {
    d.pages[0].children.push({ id: "fx-comp", type: "frame", name: "Chip", reusable: true, x: 6000, y: 0, width: 40, height: 20, fill: "#fff" });
    (d.pages[0].children[d.pages[0].children.length - 2] as JavNode).children = [
      { id: "fx-inst", type: "instance", ref: "fx-comp", blendMode: "screen", blur: 4 } as JavNode,
    ];
  });
  const tsx = exportReact(doc, "t7-screen").tsx;
  assert.doesNotMatch(tsx, /<Chip /);
  assert.match(tsx, /blur-\[4px\]/);
  assert.match(tsx, /mix-blend-screen/);
  assert.match(tsx, /^ {4}<div className="[^"]*\bisolate\b/m, "la raíz exportada aísla la fusión");
  assert.match(exportHtml(doc, "t7-screen"), /min-height:100vh;isolation:isolate/);
});

test("012 · modo capas: borde interior y sombra inset van en una capa encima del relleno (HTML y TSX)", () => {
  const card = fxCard({
    fill: [{ type: "image", src: PNG, opacity: 0.5 }],
    stroke: { color: "#000000", width: 2 },
    shadow: [{ x: 0, y: 4, blur: 8, color: "#000000" }, { x: 0, y: 1, blur: 2, color: "#ffffff", inset: true }],
    backdropBlur: undefined,
    blendMode: undefined,
  });
  const doc = withScreen([card]);
  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /z-index:-1;box-shadow:inset 0 0 0 2px #000000, inset 0px 1px 2px 0px #ffffff"><\/div>/);
  const { tsx } = exportReact(doc, "t7-screen");
  assert.match(tsx, /style=\{\{"boxShadow":"inset 0 0 0 2px #000000, inset 0px 1px 2px 0px #ffffff"\}\}/);
  const root = tsx.split("\n").find((l) => l.includes('data-name="Tarjeta"'))!;
  assert.doesNotMatch(root, /inset-ring|inset_/);
  assert.match(root, /shadow-\[0px_4px_8px_0px_#000000\]/);
});

// ── 013 · Rotación y voltear (D4) ──────────────────────────────────────

function turnedCard(): JavNode {
  return {
    id: "rot-card", type: "frame", name: "Girada", x: 40, y: 40, width: 200, height: 120, fill: "#ffffff", rotation: 15,
    layout: "vertical", gap: 8, padding: 16,
    children: [
      { id: "rot-text", type: "text", text: "Hola", rotation: -12.5 },
      { id: "rot-icon", type: "icon", icon: "arrow-right", width: 24, height: 24, flipX: true },
      { id: "rot-rect", type: "rect", width: 40, height: 20, fill: "#5B4BFF", flipX: true, flipY: true },
      { id: "rot-flipy", type: "rect", width: 40, height: 20, fill: "#ff7a45", rotation: 300, flipY: true },
    ],
  } as unknown as JavNode;
}

test("013 · exportHtml: rotación y volteo como transform de cada nodo", () => {
  const html = exportHtml(withScreen([turnedCard()]), "t7-screen");
  assert.match(html, /data-name="Girada"/);
  assert.match(html, /;transform:rotate\(15deg\)"/);
  assert.match(html, /;transform:rotate\(-12\.5deg\)"/);
  assert.match(html, /;transform:scale\(-1, 1\)"/);
  assert.match(html, /;transform:scale\(-1, -1\)"/);
  assert.match(html, /;transform:rotate\(300deg\) scale\(1, -1\)"/);
});

test("013 · exportReact: rotate-N, -rotate-[x.ydeg], -scale-x-100, -scale-100; compila", () => {
  const { tsx } = exportReact(withScreen([turnedCard()]), "t7-screen");
  const line = (name: string) => tsx.split("\n").find((l) => l.includes(name)) ?? "";
  assert.match(line('data-name="Girada"'), /\brotate-15\b/);
  assert.match(tsx, /-rotate-\[12\.5deg\]/);
  assert.match(tsx, /<ArrowRight className="[^"]*-scale-x-100/);
  assert.match(line("#5B4BFF"), /(^|[\s"])-scale-100\b/);
  assert.match(line("#ff7a45"), /\brotate-300\b.*-scale-y-100\b/);
  transformSync(tsx, { loader: "tsx" });
});

test("013 · exportReact: sin rotación no hay clases rotate/scale; ±360 y 0 tampoco", () => {
  const doc = withScreen([
    { id: "n0", type: "rect", width: 10, height: 10, rotation: 0 },
    { id: "n360", type: "rect", width: 10, height: 10, rotation: 360 },
    { id: "nm360", type: "rect", width: 10, height: 10, rotation: -360, flipX: false },
  ] as unknown as JavNode[]);
  assert.doesNotMatch(exportReact(doc, "t7-screen").tsx, /rotate-|scale-/);
  assert.doesNotMatch(exportHtml(doc, "t7-screen"), /transform:/);
});

test("013 · instancias: girada o volteada sale expandida; sin rotación conserva la del componente", () => {
  const build = (inst: Partial<JavNode>) =>
    withScreen([], (d) => {
      d.pages[0].children.push({
        id: "rot-comp", type: "frame", name: "Chip", reusable: true, x: 6000, y: 0, width: 40, height: 20, fill: "#fff", rotation: 30,
        children: [{ id: "rot-comp-label", type: "text", text: "Hola" }],
      } as unknown as JavNode);
      (d.pages[0].children[d.pages[0].children.length - 2] as JavNode).children = [{ id: "rot-inst", type: "instance", ref: "rot-comp", ...inst } as JavNode];
    });
  const plain = exportReact(build({}), "t7-screen").tsx;
  assert.match(plain, /<Chip /, "sin rotación propia sigue siendo llamada");
  assert.match(plain, /function Chip[\s\S]*?className=\{`[^`]*\brotate-30\b/, "el componente conserva su rotación");
  for (const extra of [{ rotation: -45 }, { flipX: true }, { flipY: true }]) {
    const tsx = exportReact(build(extra as Partial<JavNode>), "t7-screen").tsx;
    assert.doesNotMatch(tsx, /<Chip /, JSON.stringify(extra));
    transformSync(tsx, { loader: "tsx" });
  }
  const turned = exportReact(build({ rotation: -45 }), "t7-screen").tsx;
  assert.match(turned, /-rotate-45\b/);
  assert.doesNotMatch(turned, /\brotate-30\b/, "la de la instancia sustituye a la del componente");
  const html = exportHtml(build({ rotation: -45 }), "t7-screen");
  assert.match(html, /transform:rotate\(-45deg\)/);
});

test("themeCss: un alias que cruza dos ejes respeta los dos modos en el mismo elemento o en un antecesor", () => {
  const css = themeCss(kitDocument("arc", "x"));
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`) >= 0 ? css.indexOf(`${selector} {`) : css.indexOf(`${selector}, `);
    return at < 0 ? "" : css.slice(at, css.indexOf("}", at));
  };
  // Oscuro y violeta en el mismo elemento, o el oscuro en un antecesor (también con .dark).
  const same = rule(`[data-theme-modo="oscuro"][data-theme-acento="violeta"]`);
  assert.match(same, /\[data-theme-modo="oscuro"\] \[data-theme-acento="violeta"\]/);
  assert.match(same, /\.dark\[data-theme-acento="violeta"\], \.dark \[data-theme-acento="violeta"\]/);
  assert.match(same, /--color-arc-accent: var\(--color-arc-oscuro-accent\);/);
  assert.match(css, /@media \(prefers-color-scheme: dark\) \{\n  \[data-theme-modo="auto"\]\[data-theme-acento="violeta"\], \[data-theme-modo="auto"\] \[data-theme-acento="violeta"\] \{\n    --color-arc-accent: var\(--color-arc-oscuro-accent\);/);
  // El bloque de un solo eje sigue usando la rama clara (la predeterminada de «modo»).
  assert.match(rule(`[data-theme-acento="violeta"]`), /--color-arc-accent: var\(--color-arc-claro-accent\);/);
});

test("exportReact: un frame sin layout colocado con x/y dentro de otro sin layout queda absolute (sin relative)", () => {
  const doc = blankDocument("x");
  doc.pages[0].children.push({
    id: "pos-root",
    type: "frame",
    width: 200,
    height: 120,
    layout: "none",
    children: [{ id: "pos-child", type: "frame", x: 30, y: 40, width: 50, height: 20, layout: "none", fill: "#FF0000", children: [] }],
  });
  const tsx = exportReact(doc, "pos-root").tsx;
  const cls = tsx.match(/className="([^"]*left-\[30px\][^"]*)"/)?.[1] ?? "";
  assert.match(cls, /\babsolute\b/);
  assert.doesNotMatch(cls, /\brelative\b/);
});

test("export HTML: una lista scroll-y sale con overflow-y:auto y barra fina (spec 017 · D3)", () => {
  const doc = withScreen([
    {
      id: "t7-list",
      type: "frame",
      layout: "vertical",
      width: 200,
      height: 120,
      overflow: "scroll-y",
      children: Array.from({ length: 6 }, (_, i) => ({ id: `t7-row-${i}`, type: "rect" as const, width: 200, height: 40, fill: "#EEEEEE" })),
    } as JavNode,
  ]);
  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /overflow-x:hidden;overflow-y:auto;scrollbar-width:thin/);
  assert.doesNotMatch(html, /overscroll-behavior/);
});

test("export HTML: path con relleno, borde y flecha → div con clip-path:path( y <svg> (spec 020 · D3)", () => {
  const doc = withScreen([
    {
      id: "v-arrow",
      type: "path",
      name: "Flecha <b>",
      absolute: true,
      x: 10,
      y: 20,
      width: 100,
      height: 50,
      viewBox: [0, 0, 100, 50],
      fillRule: "evenodd",
      paths: [{ points: [{ x: 0, y: 50 }, { x: 100, y: 0 }] }],
      fill: "#FF0000",
      stroke: { color: "#14131A", width: 2, style: "dashed" },
      strokeCap: "round",
      endArrow: "triangle",
      shadow: { x: 0, y: 2, blur: 4, color: "#00000040" },
    } as JavNode,
  ]);
  const html = exportHtml(doc, "t7-screen");
  const block = html.slice(html.indexOf('data-name="Flecha &lt;b&gt;"'));
  assert.match(block, /^data-name="Flecha &lt;b&gt;">\n/);
  assert.match(html, /overflow:visible;filter:drop-shadow\(0px 2px 4px #00000040\)/);
  assert.match(block, /<div aria-hidden="true" style="position:absolute;inset:0;background:#FF0000;clip-path:path\(evenodd, &quot;M0 50 L100 0&quot;\)"><\/div>/);
  assert.match(block, /<svg width="100" height="50" viewBox="0 0 100 50" style="position:absolute;inset:0;overflow:visible" fill="none" aria-hidden="true">/);
  assert.match(block, /<path d="M0 50 [^"]*" stroke="#14131A" stroke-width="2" stroke-linecap="round" stroke-dasharray="6 4"\/>/);
  assert.match(block, /<path d="M100 0 [^"]* Z" fill="#14131A"\/><\/svg>/);
  // La caja no lleva pintura propia.
  const box = html.match(/<div style="([^"]*)" data-name="Flecha/)![1];
  assert.doesNotMatch(box, /background|box-shadow|border-radius|outline/);
});

test("export HTML: una línea recta (alto 0) pinta un <svg> de 1 px de alto con su flecha (spec 020 · D3)", () => {
  const doc = withScreen([
    {
      id: "v-hline",
      type: "path",
      absolute: true,
      width: 120,
      height: 0,
      viewBox: [0, 0, 120, 0],
      paths: [{ points: [{ x: 0, y: 0 }, { x: 120, y: 0 }] }],
      stroke: { color: "#14131A", width: 2 },
      endArrow: "triangle",
    } as JavNode,
  ]);
  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /<svg width="120" height="1" viewBox="0 0 120 1" /);
  assert.match(html, /<path d="M0 0 L116 0" stroke="#14131A" stroke-width="2"\/>/);
  assert.match(html, /<path d="M120 0 [^"]* Z" fill="#14131A"\/><\/svg>/);
  assert.doesNotMatch(html, /height="0"|viewBox="0 0 120 0"/);
});

test("export HTML: polígono sin borde → solo el relleno; sin pintura → div vacío", () => {
  const doc = withScreen([
    { id: "v-poly", type: "polygon", absolute: true, width: 40, height: 40, fill: "#00FF00" } as JavNode,
    { id: "v-none", type: "star", absolute: true, width: 40, height: 40 } as JavNode,
  ]);
  const html = exportHtml(doc, "t7-screen");
  assert.match(html, /clip-path:path\(&quot;M20 0 L/);
  assert.equal((html.match(/<svg /g) ?? []).length, 0);
  assert.match(html, /<div style="[^"]*overflow:visible[^"]*"><\/div>/);
});
