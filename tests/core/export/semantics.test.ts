import assert from "node:assert/strict";
import { test } from "node:test";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { cloneDocumentData } from "../../../src/core/model/clone.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

/** U12: la semántica explícita (`semantic`, `alt`) sale igual en HTML estático y en React; quitarla vuelve al defecto. */

function docWith(children: JavNode[]): JavDocument {
  const now = "2026-12-29T00:00:00.000Z";
  return { format: "jav", version: 2, name: "Semántica", variables: {}, pages: [{ id: "p1", name: "Página", children }], meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now } } as JavDocument;
}
const screen = (): JavNode => ({
  id: "screen", type: "frame", name: "Botón de compra", width: 400, height: 300, layout: "vertical", children: [
    { id: "title", type: "text", name: "Título", text: "Hola" },
    { id: "box", type: "frame", name: "Nav", width: 100, height: 40 },
    { id: "deco", type: "rect", name: "Foto héroe", width: 20, height: 20, fill: "#000000" },
  ],
});
const set = (doc: JavDocument, id: string, props: Record<string, unknown>) => applyOps(doc, [{ op: "update", id, props }]).doc;
const react = (doc: JavDocument) => exportReact(doc, "screen").tsx;

test("encabezado, región y alt: HTML y React emiten las mismas etiquetas y ARIA", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "title", { semantic: "h2" });
  doc = set(doc, "box", { semantic: "nav" });
  doc = set(doc, "deco", { alt: "Paisaje" });
  const html = exportHtml(doc);
  assert.match(html, /<h2 [^>]*data-name="Título"/);
  assert.match(html, /<nav [^>]*data-name="Nav"/);
  assert.match(html, /role="img" aria-label="Paisaje"/);
  const tsx = react(doc);
  assert.match(tsx, /<h2 [^>]*>Hola<\/h2>/);
  assert.match(tsx, /<nav [^>]*data-name="Nav"/);
  assert.match(tsx, /<div role="img" aria-label="Paisaje" /);
});

test("alt vacío = decorativa en las dos salidas; quitar la semántica vuelve a la representación por defecto", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "deco", { alt: "" });
  doc = set(doc, "title", { semantic: "h1" });
  assert.match(exportHtml(doc), /aria-hidden="true"/);
  assert.match(react(doc), /<div aria-hidden="true" /);
  const cleared = set(set(doc, "deco", { alt: null }), "title", { semantic: null });
  const tsx = react(cleared);
  assert.match(tsx, /<p [^>]*>Hola<\/p>/);
  assert.doesNotMatch(tsx, /<h1|aria-hidden="true" class|role="img"/);
  assert.equal(react(cleared), react(docWith([screen()])), "sin campos, salida idéntica a la original");
});

test("nunca deduce semántica del nombre de la capa", () => {
  const doc = docWith([screen()]);
  for (const out of [exportHtml(doc), react(doc)]) {
    assert.doesNotMatch(out, /<button|role="button"|<nav|role="img"/);
  }
});

test("frame como encabezado o lista usa roles ARIA en ambas salidas; un enlace tiene prioridad", () => {
  let doc = docWith([screen()]);
  doc = set(doc, "box", { semantic: "h3" });
  assert.match(exportHtml(doc), /role="heading" aria-level="3"/);
  assert.match(react(doc), /role="heading" aria-level="3"/);
  doc = set(doc, "box", { semantic: "ul", href: "https://example.com" });
  assert.match(react(doc), /<a href="https:\/\/example.com"/);
  assert.doesNotMatch(react(doc), /role="list"/);
});

test("copiar conserva la semántica; un override de instancia la cambia solo en la instancia", () => {
  let doc = docWith([{ ...screen(), reusable: true }]);
  doc = set(doc, "title", { semantic: "h2" });
  const copy = cloneDocumentData(doc);
  assert.equal(copy.pages[0].children[0].children?.[0].semantic, "h2");
  doc = applyOps(doc, [{ op: "insert", node: { id: "inst", type: "instance", ref: "screen", x: 500, y: 0 } }]).doc;
  doc = set(doc, "inst/title", { semantic: "h4" });
  const inst = doc.pages[0].children.find((n) => n.id === "inst")!;
  assert.equal(inst.overrides?.title?.semantic, "h4");
  assert.match(exportHtml(doc, "inst"), /<h4 /);
  assert.match(exportHtml(doc, "screen"), /<h2 /);
});

test("el esquema rechaza etiquetas fuera de la lista y alt demasiado largo no amplía campos", () => {
  const doc = docWith([screen()]);
  assert.throws(() => set(doc, "title", { semantic: "button" }));
  assert.throws(() => set(doc, "box", { role: "button" }));
});

// Raíces de componentes (U12): mismas reglas que cualquier capa en funciones simples, con props y conjuntos de variantes.
import { transformSync } from "esbuild";
import { variantsFixture } from "../../../scripts/check-react-export.ts";
import { locate } from "../../../src/core/model/tree.ts";

const fnBody = (tsx: string, name: string) => {
  const start = tsx.indexOf(`export function ${name}(`);
  assert.ok(start >= 0, `falta la función ${name}`);
  return tsx.slice(start, tsx.indexOf("\n}\n", start) + 2);
};
const patch = (doc: JavDocument, id: string, props: Partial<JavNode>) => Object.assign(locate(doc, id)!.node, props);

test("raíz de componente: encabezado, región y alt explícitos en funciones simples, con props y variantes", () => {
  const doc = variantsFixture();
  patch(doc, "tag", { semantic: "h3" });
  patch(doc, "card", { semantic: "article" });
  for (const v of locate(doc, "btn-set")!.node.children ?? []) v.semantic = "nav";
  const tsx = exportReact(doc, "screen").tsx;
  assert.match(fnBody(tsx, "Etiqueta"), /return \(\n\s+<div role="heading" aria-level="3" className=/);
  assert.match(fnBody(tsx, "Tarjeta"), /<article className=[^]*<\/article>/);
  const boton = fnBody(tsx, "Boton");
  assert.equal(boton.match(/<nav className=/g)?.length, 5, "cada variante abre con <nav>");
  assert.equal(boton.match(/<\/nav>/g)?.length, 5);
  assert.doesNotMatch(boton, /^\s+<div className=\{`/m);
  transformSync(tsx, { loader: "tsx" });
});

test("raíz de componente: alt describe o decora, y un enlace tiene prioridad", () => {
  const doc = variantsFixture();
  patch(doc, "tag", { alt: "Insignia beta", semantic: "nav" });
  patch(doc, "card", { alt: "" });
  let tsx = exportReact(doc, "screen").tsx;
  assert.match(fnBody(tsx, "Etiqueta"), /<div role="img" aria-label="Insignia beta" className=/);
  assert.match(fnBody(tsx, "Tarjeta"), /<div aria-hidden="true" className=/);
  patch(doc, "tag", { href: "https://example.com/beta" });
  tsx = exportReact(doc, "screen").tsx;
  assert.match(fnBody(tsx, "Etiqueta"), /<a href="https:\/\/example.com\/beta" target="_blank" rel="noopener noreferrer" className=/);
  assert.doesNotMatch(fnBody(tsx, "Etiqueta"), /role="img"|<nav/);
  transformSync(tsx, { loader: "tsx" });
});

test("sin campos, la raíz de componente sigue siendo un <div> y ningún nombre se vuelve etiqueta accesible", () => {
  const doc = variantsFixture();
  patch(doc, "tag-text", { name: "Navegación principal" });
  patch(doc, "card-title", { name: "Botón comprar" });
  const tsx = exportReact(doc, "screen").tsx;
  assert.match(fnBody(tsx, "Etiqueta"), /return \(\n\s+<div className=/);
  assert.doesNotMatch(tsx, /<nav|<button|role="button"|role="img"|aria-label="(Navegación principal|Botón comprar|Botón)"/);
});

test("imagen sin alt: nunca el nombre de la capa (alt=\"\" previo); descrita y decorativa exactas", () => {
  const img = (extra: Partial<JavNode>): JavNode => ({ id: "pic", type: "image", name: "Retrato de Ana", width: 40, height: 40, src: "https://example.com/a.png", ...extra });
  const out = (extra: Partial<JavNode>) => {
    const doc = docWith([{ id: "screen", type: "frame", width: 100, height: 100, children: [img(extra)] }]);
    return { html: exportHtml(doc), tsx: exportReact(doc, "screen").tsx };
  };
  for (const layers of [{}, { opacity: 0.5, fill: "#ff000080" }] as Partial<JavNode>[]) {
    const unset = out(layers);
    for (const o of [unset.html, unset.tsx]) assert.doesNotMatch(o, /(alt|aria-label)="Retrato/);
    assert.match(unset.tsx, /alt=""|role="img" aria-label=""/);
    assert.match(out({ ...layers, alt: "Ana sonríe" }).tsx, /alt="Ana sonríe"|role="img" aria-label="Ana sonríe"/);
    const deco = out({ ...layers, alt: "" }).tsx;
    assert.match(deco, /alt=""|aria-hidden="true"/);
  }
});

import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRequire } from "node:module";
import { semanticsState } from "../../../src/editor/features/inspector/semanticsModel.ts";

/** Profundidad máxima de `<a>` en un HTML renderizado (1 = ningún enlace dentro de otro). */
function linkDepth(html: string): number {
  let depth = 0, max = 0;
  for (const m of html.matchAll(/<a\b|<\/a>/g)) { depth += m[0] === "</a>" ? -1 : 1; max = Math.max(max, depth); }
  return max;
}

/** Compila el TSX y renderiza la función `name` con sus valores por defecto: estructura real, no solo texto. */
function renderFn(tsx: string, name: string): string {
  const req = createRequire(import.meta.url);
  const js = transformSync(tsx, { loader: "tsx", format: "cjs", jsx: "automatic" }).code;
  const mod: { exports: Record<string, unknown> } = { exports: {} };
  const stub = new Proxy({}, { get: () => () => null });
  new Function("module", "exports", "require", js)(mod, mod.exports, (id: string) => (id === "lucide-react" ? stub : req(id)));
  return renderToStaticMarkup(createElement(mod.exports[name] as ComponentType));
}

test("raíz enlazada: los enlaces internos se omiten en funciones simples, con props y variantes (sin <a> anidado)", () => {
  const doc = variantsFixture();
  patch(doc, "tag", { href: "https://example.com/beta" });
  patch(doc, "tag-text", { href: "#dentro" });
  patch(doc, "card", { href: "#tarjeta" });
  patch(doc, "card-title", { href: "#titulo" });
  for (const v of locate(doc, "btn-set")!.node.children ?? []) {
    v.href = "#boton";
    for (const c of v.children ?? []) if (c.type === "text") c.href = "#etiqueta";
  }
  const tsx = exportReact(doc, "screen").tsx;
  for (const fn of ["Etiqueta", "Tarjeta"]) {
    const body = fnBody(tsx, fn);
    assert.equal(body.match(/enlace omitido: dentro de otro enlace/g)?.length, 1, `${fn}: nota de enlace omitido`);
    assert.doesNotMatch(body, /href="#(dentro|titulo)"/, `${fn}: sin enlace interno`);
    const html = renderFn(tsx, fn);
    assert.equal(html.match(/<a /g)?.length, 1, `${fn} renderiza un solo <a>: ${html}`);
    assert.ok(html.startsWith("<a "), `${fn}: la raíz es el enlace`);
  }
  // Variantes con intercambio dentro del enlace: sin llamadas a Boton; cada instancia expandida y sin anidar.
  assert.doesNotMatch(tsx, /<Boton\b|export function Boton\(/);
  assert.doesNotMatch(tsx, /href="#etiqueta"/);
  const screenHtml = renderFn(tsx, tsx.slice(tsx.lastIndexOf("export function")).match(/export function (\w+)/)![1]!);
  assert.equal(linkDepth(screenHtml), 1, screenHtml);
  // HTML estático hace lo mismo con la instancia expandida.
  assert.doesNotMatch(exportHtml(doc, "c-tag"), /href="#dentro"/);
});

test("raíz de instancia: semantic y alt se guardan como override de la raíz, se ven, se exportan y quitarlos hereda", () => {
  let doc = variantsFixture();
  doc = applyOps(doc, [{ op: "update", id: "c-tag", props: { semantic: "nav" } }]).doc;
  assert.equal(semanticsState(doc, ["c-tag"]).semantic, "nav", "el inspector ve el valor de la instancia");
  assert.equal(locate(doc, "tag")!.node.semantic, undefined, "el componente no cambia");
  assert.match(exportHtml(doc, "c-tag"), /^<nav |<nav /m);
  const tsx = exportReact(doc, "screen").tsx;
  assert.match(tsx, /<nav [^>]*data-name="Etiqueta"/, "la instancia se expande con su etiqueta");
  doc = applyOps(doc, [{ op: "update", id: "c-tag", props: { alt: "Insignia" } }]).doc;
  assert.equal(semanticsState(doc, ["c-tag"]).altText, "Insignia");
  assert.match(exportHtml(doc, "c-tag"), /role="img" aria-label="Insignia"/);
  // Quitar con null vuelve al valor del componente.
  // Documento ya confirmado: sus raíces compartidas están congeladas, así que también aquí se usan ops.
  doc = applyOps(doc, [{ op: "update", id: "tag", props: { semantic: "aside" } }, { op: "update", id: "c-tag", props: { semantic: null, alt: null } }]).doc;
  const st = semanticsState(doc, ["c-tag"]);
  assert.equal(st.semantic, "aside");
  assert.equal(st.altMode, "unset");
  transformSync(exportReact(doc, "screen").tsx, { loader: "tsx" });
});

test("instancias dentro de un enlace se expanden en línea: sin <a> anidado aunque otra variante o la raíz tengan enlace", () => {
  const doc = variantsFixture();
  // La variante elegida (md · normal) no tiene enlace; otra variante del conjunto sí.
  const variants = locate(doc, "btn-set")!.node.children ?? [];
  const other = variants.find((v) => v.id !== "btn-md-normal")!;
  other.href = "#otra";
  patch(doc, "tag", { href: "#raiz" });
  const screen = locate(doc, "screen")!.node;
  screen.children = [{ id: "u12-outer", type: "frame", name: "Envoltorio", href: "https://example.com/fuera", width: 300, height: 200, layout: "vertical", children: [
    { id: "u12-b", type: "instance", ref: "btn-md-normal", propValues: { label: "Pagar" } },
    { id: "u12-t", type: "instance", ref: "tag" },
    { id: "u12-c", type: "instance", ref: "card", propValues: { showBadge: false }, overrides: { "card-title": { text: "Resumen" } } },
  ] }, { id: "u12-free", type: "instance", ref: "tag" }];
  const tsx = exportReact(doc, "screen").tsx;
  const screenFn = tsx.slice(tsx.lastIndexOf("export function"));
  const outer = screenFn.slice(screenFn.indexOf('href="https://example.com/fuera"'), screenFn.indexOf("</a>"));
  assert.doesNotMatch(outer, /<(Boton|Etiqueta|Tarjeta)\b/, "nada llamable dentro del enlace");
  assert.match(outer, />Pagar</, "props de la instancia conservadas");
  assert.match(outer, />Resumen</, "override conservado");
  assert.match(outer, /\bhidden\b[^"]*"[^>]*data-name="Insignia"/, "booleana a false conservada (insignia oculta)");
  assert.match(outer, /enlace omitido: dentro de otro enlace/);
  assert.match(screenFn, /<Etiqueta\b/, "fuera del enlace sigue siendo una llamada");
  const fnName = screenFn.match(/export function (\w+)/)![1]!;
  const html = renderFn(tsx, fnName);
  const inner = html.slice(html.indexOf('href="https://example.com/fuera"'));
  const firstClose = inner.indexOf("</a>");
  assert.equal(inner.slice(0, firstClose).match(/<a /g)?.length ?? 0, 0, `un solo <a> en el envoltorio: ${html}`);
});

test("intercambio dentro de una variante enlazada: las instancias se expanden con el valor elegido (no el por defecto)", () => {
  const doc = variantsFixture();
  for (const v of locate(doc, "btn-set")!.node.children ?? []) v.href = "#boton";
  patch(doc, "ico-arrow", { href: "#icono" });
  const out = exportReact(doc, "screen");
  assert.doesNotMatch(out.tsx, /<Boton\b/, "ninguna llamada que ignore la prop icon");
  const slice = (name: string, next: string) => out.tsx.slice(out.tsx.indexOf(`data-name="${name}"`), out.tsx.indexOf(`data-name="${next}"`));
  const heart = slice("Corazón", "Override");
  assert.match(heart, /<Heart\b/, "b-swap conserva el corazón elegido");
  assert.doesNotMatch(heart, /<ArrowRight\b/);
  assert.match(slice("Pagar", "Sin icono"), />Pagar</, "props de texto conservadas");
  assert.match(slice("Override", "Expandida"), />Pagar ya</, "override conservado");
  assert.match(slice("Predeterminada", "Grande"), /<ArrowRight\b/, "la predeterminada sigue con la flecha");
  const html = renderFn(out.tsx, out.tsx.slice(out.tsx.lastIndexOf("export function")).match(/export function (\w+)/)![1]!);
  assert.equal(linkDepth(html), 1, html);
  assert.doesNotMatch(html, /href="#icono"/);
  // Control: sin enlace en la variante, el intercambio sigue siendo una prop de la llamada.
  const plain = variantsFixture();
  patch(plain, "ico-arrow", { href: "#icono" });
  const plainTsx = exportReact(plain, "screen").tsx;
  assert.match(plainTsx, /<Boton [^>]*icon=\{IconoCorazon\}/);
  assert.match(fnBody(plainTsx, "Boton"), /<IconSwap\b/);
});

test("Code Connect con semántica explícita: se conserva el componente generado y se avisa", () => {
  const doc = variantsFixture();
  patch(doc, "tag", { semantic: "nav", alt: "Insignia", codeConnect: { module: "@/components/tag", export: "Tag" } } as Partial<JavNode>);
  const out = exportReact(doc, "screen");
  assert.ok(out.warnings.some((w) => /Code Connect: .*conserva el componente generado porque tiene semántica/.test(w)), out.warnings.join(" | "));
  assert.doesNotMatch(out.tsx, /RepoTag/);
  assert.match(fnBody(out.tsx, "Etiqueta"), /role="img" aria-label="Insignia"/);
  const plain = variantsFixture();
  patch(plain, "tag", { codeConnect: { module: "@/components/tag", export: "Tag" } } as Partial<JavNode>);
  assert.match(exportReact(plain, "screen").tsx, /RepoTag/, "sin semántica el adaptador se usa como siempre");
});
test("Code Connect: la semántica de instancias anidadas (raíz, override, variante, intercambio) conserva el generado", () => {
  const cc = { module: "@/components/outer", export: "Outer" };
  const base = (): JavDocument => {
    const doc = variantsFixture();
    const screen = locate(doc, "screen")!.node;
    screen.children = [...(screen.children ?? []), { id: "use-outer", type: "instance", ref: "outer" }];
    doc.pages[0]!.children.push({ id: "outer", type: "frame", name: "Outer", reusable: true, codeConnect: cc, x: 900, children: [{ id: "outer-tag", type: "instance", ref: "tag" }] } as JavNode);
    return doc;
  };
  const cases: [string, (d: JavDocument) => void][] = [
    ["raíz del componente anidado", (d) => patch(d, "tag", { semantic: "nav" })],
    ["texto dentro del anidado", (d) => patch(d, "tag-text", { semantic: "h2" })],
    ["override en la instancia anidada", (d) => patch(d, "outer-tag", { overrides: { "tag-text": { semantic: "p" } } } as Partial<JavNode>)],
    ["raíz de la instancia anidada", (d) => patch(d, "outer-tag", { alt: "Insignia" })],
    ["intercambio vinculado con alt propio", (d) => { const o = locate(d, "outer")!.node; o.componentProps = [{ id: "pick", name: "Pieza", type: "swap", default: "tag" }]; patch(d, "outer-tag", { bind: { ref: "pick" }, alt: "Pieza" } as Partial<JavNode>); }],
    ["referencia ausente", (d) => patch(d, "outer-tag", { ref: "nada" })],
  ];
  for (const [label, apply] of cases) {
    const doc = base();
    apply(doc);
    const out = exportReact(doc, "screen");
    assert.doesNotMatch(out.tsx, /RepoOuter/, `${label}: no usa el adaptador`);
    // O se conserva el componente generado, o (intercambio con metadatos) la llamada entera se expande.
    assert.ok(out.warnings.some((w) => /Outer conserva el componente generado porque tiene semántica|use-outer conserva el diseño expandido/.test(w)), `${label}: ${out.warnings.join(" | ")}`);
    if (label.startsWith("intercambio")) assert.match(out.tsx, /aria-label="Pieza"/, `${label}: el alt llega a la salida`);
  }
  // Variante con semántica solo en una variante no elegida del conjunto anidado.
  const v = base();
  locate(v, "outer")!.node.children = [{ id: "outer-btn", type: "instance", ref: "btn-md-normal" }];
  patch(v, "btn-md-normal-label", { semantic: "h3" });
  assert.doesNotMatch(exportReact(v, "screen").tsx, /RepoOuter/);
  // Intercambio vinculado sin metadatos propios: el componente elegido viaja como prop (se escribe aparte, con su
  // semántica), así que el adaptador se mantiene.
  const swap = base();
  const o2 = locate(swap, "outer")!.node;
  o2.componentProps = [{ id: "pick", name: "Pieza", type: "swap", default: "tag" }];
  patch(swap, "tag", { semantic: "nav" });
  patch(swap, "outer-tag", { bind: { ref: "pick" } } as Partial<JavNode>);
  const swapOut = exportReact(swap, "screen");
  assert.match(swapOut.tsx, /RepoOuter/);
  assert.match(fnBody(swapOut.tsx, "Etiqueta"), /<nav /, "el componente intercambiado conserva su <nav>");
  // Control: sin semántica en el árbol efectivo, se usa el adaptador.
  assert.match(exportReact(base(), "screen").tsx, /RepoOuter/);
});

import { buildReactPackage } from "../../../src/core/export/reactPackage.ts";

test("intercambio vinculado con metadatos propios: nada se pierde; la llamada se expande con el valor elegido (HTML, React y paquete)", () => {
  const doc = variantsFixture();
  doc.pages[0]!.children.push({
    id: "holder", type: "frame", name: "Soporte", reusable: true, x: 900, layout: "horizontal",
    componentProps: [{ id: "pick", name: "Pieza", type: "swap", default: "ico-arrow", preferred: ["ico-arrow", "ico-heart"] }],
    children: [{ id: "holder-i", type: "instance", ref: "ico-arrow", bind: { ref: "pick" }, alt: "Pieza", overrides: { "ico-arrow-glyph": { alt: "nunca" } } }],
  } as JavNode);
  const screen = locate(doc, "screen")!.node;
  screen.children = [{ id: "use-holder", type: "instance", ref: "holder", propValues: { pick: "ico-heart" } }];
  const out = exportReact(doc, "screen");
  assert.doesNotMatch(out.tsx, /<Soporte\b|<PickSwap\b|<IconSwap\b/, "sin llamada que pierda el alt");
  const fn = out.tsx.slice(out.tsx.lastIndexOf("export function")).match(/export function (\w+)/)![1]!;
  const html = renderFn(out.tsx, fn);
  assert.match(html, /role="img" aria-label="Pieza"/, html);
  assert.match(out.tsx, /<Heart\b/, "valor elegido (corazón), no el por defecto");
  assert.doesNotMatch(out.tsx.slice(out.tsx.indexOf('aria-label="Pieza"')), /<ArrowRight\b/);
  assert.match(exportHtml(doc, "use-holder"), /role="img" aria-label="Pieza"/);
  const pkg = buildReactPackage(doc, "screen", { docId: "doc-u12", revision: "1" });
  const files = pkg.files.filter((f) => typeof f.data === "string" && f.path.endsWith(".tsx")).map((f) => f.data as string).join("\n");
  assert.match(files, /aria-label="Pieza"/);
  assert.match(files, /<Heart\b/);
  // Sin metadatos en la capa vinculada, el intercambio sigue siendo una prop de la llamada.
  const plain = variantsFixture();
  plain.pages[0]!.children.push({ id: "holder", type: "frame", name: "Soporte", reusable: true, x: 900, componentProps: [{ id: "pick", name: "Pieza", type: "swap", default: "ico-arrow", preferred: ["ico-arrow", "ico-heart"] }], children: [{ id: "holder-i", type: "instance", ref: "ico-arrow", bind: { ref: "pick" } }] } as JavNode);
  locate(plain, "screen")!.node.children = [{ id: "use-holder", type: "instance", ref: "holder", propValues: { pick: "ico-heart" } }];
  assert.match(exportReact(plain, "screen").tsx, /<Soporte [^>]*pick=\{IconoCorazon\}/);
});
