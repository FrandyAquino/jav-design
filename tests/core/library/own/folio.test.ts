import assert from "node:assert/strict";
import { before, test } from "node:test";
import { exportReact } from "../../../../src/core/export/exportReact.ts";
import { kitById, kitDocument } from "../../../../src/core/library/kits.ts";
import { FOLIO_KIT } from "../../../../src/core/library/own/folio/index.ts";
import { checkComponentProps } from "../../../../src/core/model/componentProps.ts";
import { checkVariantSets, variantSets } from "../../../../src/core/model/componentVariants.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import type { ComponentPropDef, JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { contrastRatio } from "../../../../src/core/render/contrast.ts";
import { googleFont } from "../../../../src/core/render/googleFonts.ts";
import { ensureIconCatalogs } from "../../../../src/core/render/iconSets.ts";
import { canonicalIcon } from "../../../../src/core/render/icons.ts";
import { expandInstance, resolveValue } from "../../../../src/core/render/resolve.ts";

before(async () => {
  await ensureIconCatalogs();
});

const doc = (): JavDocument => kitDocument("folio", "Folio");
const nodes = (d: JavDocument): JavNode[] => {
  const out: JavNode[] = [];
  walk(d.pages[0].children, (n) => void out.push(n));
  return out;
};
const byId = (d: JavDocument, id: string): JavNode => {
  const n = nodes(d).find((x) => x.id === id);
  assert.ok(n, `falta ${id}`);
  return n;
};

test("Folio: registrado, con Claro/Oscuro, sin dependencias y documento válido", () => {
  assert.equal(kitById("folio"), FOLIO_KIT);
  assert.equal(FOLIO_KIT.requires, undefined);
  assert.deepEqual(FOLIO_KIT.themes[0].modes.map((m) => m.id), ["claro", "oscuro"]);
  assert.equal(
    FOLIO_KIT.description,
    "Folio: editorial, papel y tinta. Fraunces e Instrument Sans, terracota y oliva, radios pequeños y sin sombras. Botón, Etiqueta, Campo y Aviso con variantes y propiedades; Tarjeta de artículo, Cita, Firma, Navegación, Suscripción, Paginación y Pie. Iconos Phosphor. Con la portada de un número de ejemplo.",
  );
  validateDocument(doc());
  for (const n of nodes(doc())) if (n.type === "instance") assert.ok(expandInstance(doc(), n), `instancia rota ${n.id}`);
});

test("Folio: ids con fo- y variables con fo.", () => {
  for (const n of nodes(doc())) assert.match(n.id, /^fo-/, n.id);
  for (const name of Object.keys(FOLIO_KIT.variables)) assert.match(name, /^fo\./, name);
});

test("Folio: variables de la spec (paleta, escala, radios y espaciado)", () => {
  const v = FOLIO_KIT.variables;
  const palette: Record<string, [string, string]> = {
    paper: ["#F7F2E8", "#16130F"],
    surface: ["#FFFDF8", "#1F1B16"],
    ink: ["#1E1A15", "#F3ECE0"],
    muted: ["#6B6157", "#B3A898"],
    line: ["#E4DACA", "#3A332B"],
    accent: ["#A63D1C", "#F0875C"],
    "on-accent": ["#FFFFFF", "#1E1A15"],
    "accent-soft": ["#F6E2D6", "#3B2419"],
    olive: ["#4F5E2E", "#B5C47E"],
    danger: ["#A3242F", "#FF8A8F"],
  };
  for (const [k, [claro, oscuro]] of Object.entries(palette)) {
    const x = v[`fo.${k}`];
    assert.deepEqual([x.type, x.value, x.axis, x.values?.oscuro], ["color", claro, "modo", oscuro], k);
  }
  const numbers: Record<string, number> = {
    "text.size.display": 56, "text.size.h1": 40, "text.size.h2": 30, "text.size.h3": 22, "text.size.lg": 18, "text.size.body": 16, "text.size.sm": 14, "text.size.xs": 12,
    "text.leading.display": 1.05, "text.leading.tight": 1.2, "text.leading.normal": 1.45, "text.leading.relaxed": 1.65,
    "text.tracking.display": -1.2, "text.tracking.title": -0.4, "text.tracking.normal": 0, "text.tracking.caps": 1.2,
    "radius.sm": 3, "radius.md": 6, "radius.lg": 10,
    "space.1": 4, "space.2": 8, "space.3": 12, "space.4": 16, "space.5": 24, "space.6": 32, "space.7": 48,
  };
  for (const [k, value] of Object.entries(numbers)) assert.deepEqual([v[`fo.${k}`]?.type, v[`fo.${k}`]?.value], ["number", value], k);
});

test("Folio: fuentes exactas del catálogo de Google con sus pesos", () => {
  const vars = FOLIO_KIT.variables;
  const fonts: [string, string, number[]][] = [
    ["fo.font.display", "Fraunces", [600]],
    ["fo.font.body", "Instrument Sans", [400, 500, 600]],
  ];
  for (const [name, family, weights] of fonts) {
    assert.deepEqual([vars[name].type, vars[name].value], ["string", family]);
    const font = googleFont(family);
    assert.equal(font?.family, family, `${family} no está con su nombre exacto`);
    for (const w of weights) assert.ok(font.normalWeights.includes(w), `${family} sin peso ${w}`);
  }
  let italics = 0;
  for (const n of nodes(doc())) {
    if (n.type !== "text") continue;
    const family = n.fontFamily === "$fo.font.display" ? "Fraunces" : n.fontFamily === "$fo.font.body" ? "Instrument Sans" : null;
    assert.ok(family, `${n.id}: fuente ${n.fontFamily}`);
    const weight = typeof n.fontWeight === "number" ? n.fontWeight : 400;
    const font = googleFont(family)!;
    const weights = n.fontStyle === "italic" ? font.italicWeights : font.normalWeights;
    if (n.fontStyle === "italic") italics++;
    assert.ok(weights.includes(weight), `${n.id}: ${family} ${weight} ${n.fontStyle ?? "normal"}`);
  }
  // La cita destacada: Fraunces cursiva 28.
  const quote = byId(doc(), "fo-quote-text");
  assert.deepEqual([quote.fontFamily, quote.fontStyle, quote.fontSize], ["$fo.font.display", "italic", 28]);
  assert.ok(italics >= 1);
});

test("Folio: contraste ≥ 4,5:1 en los pares de D13 (y los de uso), en Claro y en Oscuro", () => {
  const d = doc();
  const pairs: [string, string, number, number][] = [
    ["ink", "paper", 15.5, 15.8],
    ["muted", "paper", 5.4, 7.9],
    ["muted", "surface", 5.9, 7.3], // 5,949: la tabla de la spec dice 6,0
    ["on-accent", "accent", 6.4, 6.9],
    ["accent", "surface", 6.2, 6.8], // 6,249: la tabla de la spec dice 6,3
    ["accent", "accent-soft", 5.1, 5.7],
    ["danger", "surface", 7.2, 7.6], // 7,246: la spec dice 7,3
    ["olive", "surface", 6.9, 9.1], // 6,948: la spec dice 7,0
    // Usados además en el kit: enlaces y antetítulos sobre papel, iniciales de la firma, página actual, error sobre papel.
    ["accent", "paper", 5.7, 7.3],
    ["paper", "olive", 6.3, 9.8],
    ["paper", "ink", 15.5, 15.8],
    ["danger", "paper", 6.6, 8.2],
  ];
  for (const [fg, bg, claro, oscuro] of pairs) {
    for (const [modo, expected] of [["claro", claro], ["oscuro", oscuro]] as const) {
      const ratio = contrastRatio(String(resolveValue(d, `$fo.${fg}`, { modo })), String(resolveValue(d, `$fo.${bg}`, { modo })));
      assert.ok(ratio >= 4.5, `${fg}/${bg} en ${modo}: ${ratio.toFixed(2)}`);
      assert.equal(Math.round(ratio * 10) / 10, expected, `${fg}/${bg} en ${modo}`);
    }
  }
});

test("Folio: sin sombras", () => {
  for (const n of nodes(doc())) assert.equal(n.shadow, undefined, n.id);
});

test("Folio: conjuntos y propiedades sin errores ni avisos de la 031", () => {
  const d = doc();
  const all = new Map(nodes(d).map((n) => [n.id, 0]));
  const sets = checkVariantSets(structuredClone(d), all);
  const props = checkComponentProps(structuredClone(d), all);
  assert.deepEqual([...sets.errors, ...props.errors], []);
  assert.deepEqual([...sets.warnings, ...props.warnings], []);
});

test("Folio: 4 conjuntos con sus ejes, valores y variante predeterminada", () => {
  const sets = variantSets(doc());
  const shape = sets.map((s) => [s.id, s.name, s.def.axes.map((a) => [a.id, a.name, a.values]), s.variants.length, s.variants[0].id]);
  assert.deepEqual(shape, [
    ["fo-button-set", "Folio/Botón", [["variante", "Variante", ["primario", "secundario", "enlace"]], ["tamano", "Tamaño", ["sm", "md"]]], 6, "fo-button-primario-md"],
    ["fo-tag-set", "Folio/Etiqueta", [["tono", "Tono", ["neutro", "acento", "oliva"]]], 3, "fo-tag-neutro"],
    ["fo-field-set", "Folio/Campo", [["estado", "Estado", ["normal", "foco", "error", "desactivado"]]], 4, "fo-field-normal"],
    ["fo-notice-set", "Folio/Aviso", [["tono", "Tono", ["info", "exito", "error"]]], 3, "fo-notice-info"],
  ]);
  for (const s of sets) assert.ok(s.variants.length <= 64);
  const ids = sets[0].variants.map((v) => v.id).sort();
  assert.deepEqual(ids, ["fo-button-enlace-md", "fo-button-enlace-sm", "fo-button-primario-md", "fo-button-primario-sm", "fo-button-secundario-md", "fo-button-secundario-sm"]);
  // Control md: 40 px de alto y 18 de padding horizontal; radio md.
  const md = byId(doc(), "fo-button-secundario-md");
  assert.deepEqual([md.height, md.padding, md.radius], [40, [0, 18], "$fo.radius.md"]);
  // Campo: error en danger, desactivado al 50 %.
  const err = byId(doc(), "fo-field-error");
  assert.equal(err.children?.[1].stroke && (err.children[1].stroke as { color: string }).color, "$fo.danger");
  assert.equal(err.children?.[2].color, "$fo.danger");
  assert.equal(byId(doc(), "fo-field-desactivado").opacity, 0.5);
  // Aviso: iconos info, check-circle, warning-circle.
  assert.deepEqual(["info", "exito", "error"].map((t) => byId(doc(), `fo-notice-${t}-icon`).icon), ["info", "check-circle", "warning-circle"]);
});

test("Folio: propiedades de los tres tipos, con bind en sus capas", () => {
  const d = doc();
  const button = byId(d, "fo-button-set");
  assert.deepEqual(button.componentProps, [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Leer más" },
    { id: "conIcono", name: "Con icono", type: "boolean", default: true },
    { id: "icono", name: "Icono", type: "swap", default: "fo-icon-arrow", preferred: ["fo-icon-arrow", "fo-icon-bookmark", "fo-icon-share"] },
  ] satisfies ComponentPropDef[]);
  assert.deepEqual(byId(d, "fo-tag-set").componentProps, [{ id: "texto", name: "Texto", type: "text", default: "Ensayo" }]);
  assert.deepEqual(byId(d, "fo-field-set").componentProps?.map((p) => [p.id, p.type, p.default]), [
    ["etiqueta", "text", "Correo"],
    ["ayuda", "text", "Te escribimos una vez al mes."],
    ["mostrarAyuda", "boolean", true],
  ]);
  assert.deepEqual(byId(d, "fo-notice-set").componentProps?.map((p) => p.id), ["mensaje"]);
  assert.deepEqual(byId(d, "fo-article-card").componentProps?.map((p) => [p.id, p.type]), [
    ["categoria", "text"],
    ["titulo", "text"],
    ["extracto", "text"],
    ["mostrarImagen", "boolean"],
  ]);
  assert.deepEqual(byId(d, "fo-quote").componentProps?.map((p) => p.id), ["cita", "autor"]);
  assert.deepEqual(byId(d, "fo-byline").componentProps?.map((p) => p.id), ["nombre", "fecha"]);
  const types = new Set<string>();
  const bound = new Map<string, Set<string>>();
  for (const n of nodes(d)) {
    for (const def of n.componentProps ?? []) types.add(def.type);
    for (const [field, prop] of Object.entries(n.bind ?? {})) {
      if (!bound.has(prop)) bound.set(prop, new Set());
      bound.get(prop)!.add(field);
    }
  }
  assert.deepEqual([...types].sort(), ["boolean", "swap", "text"]);
  assert.deepEqual([...bound.get("icono")!], ["ref"]);
  assert.ok(bound.get("conIcono")!.has("visible"));
  assert.ok(bound.get("mostrarAyuda")!.has("visible"));
  assert.ok(bound.get("mostrarImagen")!.has("visible"));
  for (const p of ["etiqueta", "texto", "ayuda", "mensaje", "categoria", "titulo", "extracto", "cita", "autor", "nombre", "fecha"]) assert.ok(bound.get(p)?.has("text"), p);
  // Cada variante del botón vincula etiqueta, caja del icono e icono.
  for (const v of button.children ?? []) {
    const binds = nodes({ ...d, pages: [{ ...d.pages[0], children: [v] }] }).map((n) => n.bind).filter(Boolean);
    assert.deepEqual(binds, [{ text: "etiqueta" }, { visible: "conIcono" }, { ref: "icono" }], v.id);
  }
  // El primario lleva el icono (ink) en una caja surface: nunca ink sobre accent.
  assert.equal(byId(d, "fo-button-primario-md-box").fill, "$fo.surface");
});

test("Folio: los iconos existen en Phosphor y llevan iconSet", () => {
  const icons = nodes(doc()).filter((n) => n.type === "icon");
  assert.ok(icons.length >= 9);
  for (const n of icons) {
    assert.equal(n.iconSet, "phosphor", n.id);
    assert.equal(canonicalIcon(n.icon, "phosphor"), n.icon, `${n.id}: "${n.icon}" no es un nombre canónico de Phosphor`);
  }
  const comps = ["arrow", "bookmark", "share", "search", "user", "quote"].map((k) => byId(doc(), `fo-icon-${k}`));
  assert.deepEqual(comps.map((c) => c.children?.[0].icon), ["arrow-right", "bookmark-simple", "share-network", "magnifying-glass", "user", "quotes"]);
  for (const c of comps) assert.deepEqual([c.reusable, c.width, c.height, c.children?.[0].color], [true, 18, 18, "$fo.ink"]);
});

test("Folio: inventario de componentes y demo", () => {
  const d = doc();
  const comps = nodes(d).filter((n) => n.reusable && !n.variant).map((n) => n.name);
  for (const name of [
    "Folio/Tarjeta de artículo",
    "Folio/Cita destacada",
    "Folio/Firma",
    "Folio/Encabezado de sección",
    "Folio/Navegación",
    "Folio/Suscripción",
    "Folio/Paginación",
    "Folio/Pie",
  ]) {
    assert.ok(comps.includes(name), `falta ${name}`);
  }
  assert.deepEqual(byId(d, "fo-section-heading").children?.map((c) => [c.id, c.type]), [
    ["fo-sechead-eyebrow", "text"],
    ["fo-sechead-title", "text"],
    ["fo-sechead-description", "text"],
  ]);
  // Tarjeta: imagen 3:2 en accent-soft, sin URLs.
  const image = byId(d, "fo-article-card-image");
  assert.deepEqual([image.type, image.fill, byId(d, "fo-article-card").width, image.height], ["rect", "$fo.accent-soft", 336, 224]);
  // Suscripción: Campo normal y Botón primario-md «Suscribirme» sin icono.
  const sub = byId(d, "fo-subscribe-button");
  assert.deepEqual([byId(d, "fo-subscribe-field").ref, sub.ref, sub.propValues], ["fo-field-normal", "fo-button-primario-md", { etiqueta: "Suscribirme", conIcono: false }]);
  assert.equal(byId(d, "fo-nav-brand").fontSize, "$fo.text.size.h3");
  assert.equal(nodes(d).filter((n) => n.id.startsWith("fo-nav-link-")).length, 4);
  const demo = FOLIO_KIT.demo;
  assert.deepEqual([demo.id, demo.name, demo.width], ["fo-demo", "Folio · Número 12", 1200]);
  assert.deepEqual([FOLIO_KIT.kit.id, FOLIO_KIT.kit.width], ["fo-kit", 720]);
  const demoRefs: string[] = [];
  walk([demo], (n) => void (n.type === "instance" && demoRefs.push(n.ref!)));
  assert.deepEqual(demoRefs, ["fo-nav", "fo-tag-acento", "fo-byline", "fo-button-primario-md", "fo-article-card", "fo-article-card", "fo-article-card", "fo-quote", "fo-subscribe", "fo-footer"]);
  assert.equal(JSON.stringify([FOLIO_KIT.kit, demo]).includes("http"), false);
});

test("Folio: kit + demo < 1 500 nodos", () => {
  let count = 0;
  walk([FOLIO_KIT.kit, FOLIO_KIT.demo], () => void count++);
  assert.ok(count < 1500, `${count} nodos`);
});

test("Folio: export React de la demo con la función del botón y sus props", () => {
  const out = exportReact(doc(), "fo-demo");
  assert.match(out.tsx, /export function FolioBoton\(\{ variante = "primario", tamano = "md", etiqueta = "Leer más"/);
  assert.match(out.tsx, /<FolioBoton[ />]/);
  assert.match(out.tsx, /etiqueta="Suscribirme"/);
  assert.match(out.tsx, /export function FolioTarjetaDeArticulo\(\{[^}]*titulo = "Lo que el papel recuerda"/);
  assert.doesNotMatch(out.tsx, /\$fo\./);
});

test("Folio: export React importa los iconos de @phosphor-icons/react", () => {
  const out = exportReact(doc(), "fo-demo");
  assert.match(out.tsx, /from "@phosphor-icons\/react"/);
  assert.match(out.tsx, /ArrowRightIcon/);
});
