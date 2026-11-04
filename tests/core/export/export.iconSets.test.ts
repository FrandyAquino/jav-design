// Spec 033 · D9: exportación por familia de iconos (Lucide igual que siempre, Phosphor importado, Material en línea).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transformSync } from "esbuild";
import { exportCode } from "../../../src/core/export/code.ts";
import { exportHtml } from "../../../src/core/export/exportHtml.ts";
import { exportHtmlTailwind, exportReact, exportReactMany } from "../../../src/core/export/exportReact.ts";
import { iconRefsIn } from "../../../src/core/render/iconRefs.ts";
import { ensureIconCatalogs, ICON_PATH_PATTERN, loadIconGlyph, preloadIconGlyphs, type IconResolver } from "../../../src/core/render/iconSets.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

const NOW = "2026-11-03T00:00:00.000Z";

function doc(children: JavNode[], extra: JavNode[] = []): JavDocument {
  return {
    format: "jav",
    version: 2,
    name: "Iconos",
    variables: {},
    pages: [{ id: "p1", name: "Página", children: [...extra, { id: "screen", type: "frame", name: "Pantalla", x: 0, y: 0, width: 400, height: 300, layout: "vertical", gap: 8, children }] }],
    meta: { createdWith: "Jav Design", createdAt: NOW, updatedAt: NOW },
  } as JavDocument;
}

const icon = (id: string, name: string, iconSet?: "material" | "phosphor"): JavNode =>
  ({ id, type: "icon", icon: name, ...(iconSet ? { iconSet } : {}), width: 20, height: 20, color: "#111111" }) as JavNode;

async function resolverFor(d: JavDocument): Promise<IconResolver> {
  await ensureIconCatalogs();
  return preloadIconGlyphs(iconRefsIn(d, d.pages[0].children));
}

const MIXED = () =>
  doc([
    icon("l1", "arrow-right"),
    icon("p1", "house", "phosphor"),
    icon("p2", "ArrowRightIcon", "phosphor"),
    icon("p3", "no-existe-nunca", "phosphor"),
    icon("m1", "arrow_forward", "material"),
    icon("m2", "ArrowForward", "material"),
    icon("m3", "10k", "material"),
  ]);

test("React: Lucide igual, Phosphor importado y ordenado, Material en línea al final con SVGProps y atribución", async () => {
  const d = MIXED();
  const out = exportReact(d, "screen", undefined, await resolverFor(d));
  assert.match(out.tsx, /^import type \{ SVGProps \} from "react";$/m);
  assert.match(out.tsx, /^import \{ ArrowRight \} from "lucide-react";$/m);
  // Inexistente → reserva `question`; orden alfabético de los exports.
  assert.match(out.tsx, /^import \{ ArrowRightIcon, HouseIcon, QuestionIcon \} from "@phosphor-icons\/react";$/m);
  assert.match(out.tsx, /<HouseIcon className="[^"]*" aria-hidden \/>/);
  assert.match(out.tsx, /<MaterialArrowForward className="[^"]*" aria-hidden \/>/);
  assert.match(out.tsx, /<Material10k className="[^"]*" aria-hidden \/>/);
  // Una función por icono (arrow_forward y ArrowForward son el mismo), una sola atribución, al final.
  assert.equal(out.tsx.match(/function MaterialArrowForward\(/g)?.length, 1);
  assert.equal(out.tsx.match(/Material Symbols Outlined \(Google, Apache-2\.0\)/g)?.length, 1);
  const tail = out.tsx.slice(out.tsx.indexOf("// Material Symbols Outlined"));
  assert.ok(tail.indexOf("function Material10k(") < tail.indexOf("function MaterialArrowForward("));
  assert.ok(out.tsx.indexOf("export function Pantalla(") < out.tsx.indexOf("// Material Symbols Outlined"));
  const glyph = await loadIconGlyph("material", "arrow_forward");
  assert.ok(glyph && glyph.paths.length > 0);
  assert.ok(
    out.tsx.includes(
      `function MaterialArrowForward(props: SVGProps<SVGSVGElement>) {\n  return (\n    <svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" {...props}>\n      <path d="${glyph.paths[0]}" />`,
    ),
  );
  assert.ok(out.tsx.endsWith("  );\n}\n"));
  transformSync(out.tsx, { loader: "tsx" });
});

test("React: un export de Phosphor que choca con una función del archivo va con alias Ph…; Material choca → …2", async () => {
  const d = doc([icon("p1", "house", "phosphor"), icon("m1", "home", "material")]);
  d.pages[0].children[0].name = "HouseIcon";
  d.pages[0].children[0].children!.push({ id: "m-inner", type: "frame", name: "Material Home", width: 10, height: 10 } as JavNode);
  const out = exportReactMany(d, { ids: ["screen"] }, undefined, await resolverFor(d));
  assert.match(out.tsx, /export function HouseIcon\(\)/);
  assert.match(out.tsx, /import \{ HouseIcon as PhHouseIcon \} from "@phosphor-icons\/react";/);
  assert.match(out.tsx, /<PhHouseIcon /);
  assert.match(out.tsx, /function MaterialHome\(props/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("React con ComponentType/ReactNode: SVGProps se suma al mismo import type", async () => {
  const comp: JavNode = {
    id: "ico-m",
    type: "frame",
    name: "Icono M",
    reusable: true,
    x: 600,
    y: 0,
    width: 20,
    height: 20,
    children: [{ ...icon("ico-m-g", "search", "material"), x: 0, y: 0 }],
  } as JavNode;
  const card: JavNode = {
    id: "card",
    type: "frame",
    name: "Tarjeta",
    reusable: true,
    x: 600,
    y: 100,
    width: 200,
    height: "hug",
    layout: "horizontal",
    componentProps: [{ id: "ic", name: "Icono", type: "swap", default: "ico-m" }],
    children: [
      { id: "card-ic", type: "instance", ref: "ico-m", bind: { ref: "ic" } },
      { id: "card-slot", type: "frame", name: "Hueco", width: "hug", height: "hug", slot: {} },
    ],
  } as JavNode;
  const d = doc([{ id: "c1", type: "instance", ref: "card" } as JavNode], [comp, card]);
  const out = exportReact(d, "screen", undefined, await resolverFor(d));
  assert.match(out.tsx, /^import type \{ ComponentType, ReactNode, SVGProps \} from "react";$/m);
  assert.match(out.tsx, /function MaterialSearch\(props/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("swap a un componente de icono Material: el intercambio exporta su función y el glifo en línea", async () => {
  const mk = (id: string, name: string, glyph: string): JavNode =>
    ({ id, type: "frame", name, reusable: true, x: 600, y: 0, width: 18, height: 18, children: [{ ...icon(`${id}-g`, glyph, "material"), x: 0, y: 0, width: 18, height: 18 }] }) as JavNode;
  const btn: JavNode = {
    id: "btn",
    type: "frame",
    name: "Botón",
    reusable: true,
    x: 600,
    y: 100,
    width: "hug",
    height: 28,
    layout: "horizontal",
    componentProps: [{ id: "icono", name: "Icono", type: "swap", default: "ic-rocket", preferred: ["ic-rocket", "ic-undo"] }],
    children: [{ id: "btn-ic", type: "instance", ref: "ic-rocket", bind: { ref: "icono" } }],
  } as JavNode;
  const d = doc([{ id: "b1", type: "instance", ref: "btn", propValues: { icono: "ic-undo" } } as JavNode], [mk("ic-rocket", "Cohete", "rocket_launch"), mk("ic-undo", "Deshacer", "undo"), btn]);
  const out = exportReact(d, "screen", undefined, await resolverFor(d));
  assert.match(out.tsx, /function MaterialRocketLaunch\(props/);
  assert.match(out.tsx, /function MaterialUndo\(props/);
  transformSync(out.tsx, { loader: "tsx" });
});

test("HTML + CSS: <svg> en línea para Material y Phosphor, Lucide con data-lucide y atribución en <head>", async () => {
  const d = MIXED();
  const html = exportHtml(d, "screen", "none", await resolverFor(d));
  assert.match(html, /<i data-lucide="arrow-right"/);
  assert.match(html, /<svg viewBox="0 -960 960 960" fill="currentColor" aria-hidden="true" style="width:100%;height:100%"><path d="[^"]+"\/><\/svg>/);
  assert.match(html, /<svg viewBox="0 0 256 256" fill="currentColor" aria-hidden="true" style="width:100%;height:100%">(<path d="[^"]+"\/>)+<\/svg>/);
  const head = html.slice(0, html.indexOf("</head>"));
  assert.ok(head.includes("  <!-- Iconos: Material Symbols (Google, Apache-2.0) · Phosphor (MIT) -->\n"));
  for (const d of html.matchAll(/<path d="([^"]+)"\/>/g)) assert.match(d[1], ICON_PATH_PATTERN);
  // Solo Phosphor: la atribución solo nombra Phosphor.
  const only = doc([icon("p1", "house", "phosphor")]);
  assert.match(exportHtml(only, "screen", "none", await resolverFor(only)), /<!-- Iconos: Phosphor \(MIT\) -->/);
});

test("HTML + Tailwind y exportCode: mismo <svg> en línea y atribución en el documento completo", async () => {
  const d = MIXED();
  const icons = await resolverFor(d);
  const full = exportHtmlTailwind(d, { ids: ["screen"] }, { fullDocument: true }, icons).html;
  assert.match(full, /<!-- Iconos: Material Symbols \(Google, Apache-2\.0\) · Phosphor \(MIT\) -->/);
  assert.match(full, /<div class="[^"]*"><svg viewBox="0 -960 960 960" fill="currentColor"/);
  const fragment = exportHtmlTailwind(d, { ids: ["screen"] }, undefined, icons).html;
  assert.doesNotMatch(fragment, /<!-- Iconos/);
  for (const format of ["react-tailwind", "html-tailwind", "html-css"] as const) {
    const out = exportCode(d, { ids: ["screen"] }, format, { fullDocument: true }, icons);
    assert.ok(/viewBox="0 -960 960 960"/.test(out.code), format);
  }
});

test("sin resolutor y con Material o Phosphor → error exacto con todos los que faltan", async () => {
  const d = doc([icon("m1", "arrow_forward", "material"), icon("m2", "search", "material"), icon("l1", "house")]);
  const message = "faltan los trazados de los iconos material:arrow_forward, material:search; precárgalos con preloadIconGlyphs";
  assert.throws(() => exportReact(d, "screen"), { message });
  assert.throws(() => exportHtml(d, "screen"), { message });
  assert.throws(() => exportHtmlTailwind(d, { ids: ["screen"] }), { message });
  assert.throws(() => exportCode(d, { ids: ["screen"] }, "html-css"), { message });
});

test("solo Lucide: salida idéntica con o sin resolutor (y sin atribución)", async () => {
  const d = doc([icon("l1", "arrow-right"), icon("l2", "chrome")]);
  const icons = await resolverFor(d);
  assert.equal(exportReact(d, "screen", undefined, icons).tsx, exportReact(d, "screen").tsx);
  assert.equal(exportHtml(d, "screen", "none", icons), exportHtml(d, "screen"));
  assert.doesNotMatch(exportHtml(d, "screen"), /Iconos:|<svg/);
});

test("legacy-exports.json byte a byte (con y sin resolutor)", async () => {
  const legacy = JSON.parse(readFileSync(new URL("../../fixtures/render/legacy-styles.json", import.meta.url), "utf8")).legacy as JavDocument;
  const { expected } = JSON.parse(readFileSync(new URL("../../fixtures/export/legacy-exports.json", import.meta.url), "utf8")) as { expected: Record<string, string> };
  const icons = await preloadIconGlyphs(iconRefsIn(legacy, legacy.pages.flatMap((p) => p.children)));
  for (const p of legacy.pages) {
    assert.equal(exportHtml(legacy, { page: p.id }), expected[`html:${p.id}`]);
    assert.equal(exportHtml(legacy, { page: p.id }, "none", icons), expected[`html:${p.id}`]);
    for (const n of p.children) {
      assert.equal(exportReact(legacy, n.id).tsx, expected[`tsx:${n.id}`]);
      assert.equal(exportReact(legacy, n.id, undefined, icons).tsx, expected[`tsx:${n.id}`]);
    }
  }
});

test("icono Material sin nombre (y sin otro Material): la reserva se precarga y HTML y React exportan con ella", async () => {
  const d = doc([{ id: "m0", type: "icon", iconSet: "material", width: 20, height: 20, color: "#111111" } as JavNode]);
  assert.deepEqual(iconRefsIn(d, d.pages[0].children), [{ set: "material", name: "" }]);
  const icons = await resolverFor(d);
  const help = await loadIconGlyph("material", "help");
  assert.ok(help);
  const html = exportHtml(d, "screen", "none", icons);
  assert.match(html, /<svg[^>]*>/);
  assert.ok(html.includes(help.paths[0].slice(0, 40)), "el <svg> del HTML lleva el trazado de help");
  const tsx = exportReact(d, "screen", undefined, icons).tsx;
  assert.match(tsx, /function MaterialHelp\(/);
  assert.match(tsx, /<MaterialHelp className="[^"]*" aria-hidden \/>/);
});

test("variables de iconos: precarga y exportadores respetan el modo del ancestro", async () => {
  const d = doc([icon("p", "$glyph", "phosphor"), icon("m", "$material", "material"), icon("l", "$lucide")]);
  d.themes = [{ id: "mode", name: "Modo", modes: [{ id: "light", name: "Claro" }, { id: "dark", name: "Oscuro" }] }];
  d.variables = {
    glyph: { type: "string", value: "house", axis: "mode", values: { dark: "star" } },
    material: { type: "string", value: "home", axis: "mode", values: { dark: "arrow_forward" } },
    lucide: { type: "string", value: "home", axis: "mode", values: { dark: "arrow-right" } },
  };
  d.pages[0]!.children[0]!.theme = { mode: "dark" };
  const refs = iconRefsIn(d, d.pages[0]!.children);
  assert.deepEqual(refs.map((r) => r.name), ["star", "arrow_forward", "arrow-right"]);
  const resolve = await resolverFor(d);
  const react = exportReact(d, "screen", undefined, resolve).tsx;
  assert.match(react, /StarIcon/);
  assert.match(react, /MaterialArrowForward/);
  assert.match(react, /ArrowRight/);
  for (const output of [exportHtml(d, { id: "screen" }, undefined, resolve), exportHtmlTailwind(d, { ids: ["screen"] }, undefined, resolve).html]) {
    assert.match(output, /data-lucide="arrow-right"/);
    assert.doesNotMatch(output, /\$glyph|\$material|\$lucide/);
  }
});
