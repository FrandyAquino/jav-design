import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "../../../../src/core/export/exportReact.ts";
import { kitById, kitDocument } from "../../../../src/core/library/kits.ts";
import { BROTE_KIT } from "../../../../src/core/library/own/brote/index.ts";
import { checkComponentProps } from "../../../../src/core/model/componentProps.ts";
import { checkVariantSets, variantSets } from "../../../../src/core/model/componentVariants.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import type { ComponentPropDef, JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { contrastRatio } from "../../../../src/core/render/contrast.ts";
import { googleFont } from "../../../../src/core/render/googleFonts.ts";
import { canonicalIcon } from "../../../../src/core/render/icons.ts";
import { expandInstance, resolveValue } from "../../../../src/core/render/resolve.ts";

const doc = (): JavDocument => kitDocument("brote", "Brote");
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

test("Brote: registrado, con Claro/Oscuro, sin dependencias y documento válido", () => {
  assert.equal(kitById("brote"), BROTE_KIT);
  assert.equal(BROTE_KIT.requires, undefined);
  assert.deepEqual(BROTE_KIT.themes[0].modes.map((m) => m.id), ["claro", "oscuro"]);
  assert.match(BROTE_KIT.description, /^Brote: amable y redondeado, para móvil\./);
  validateDocument(doc());
  for (const n of nodes(doc())) if (n.type === "instance") assert.ok(expandInstance(doc(), n), `instancia rota ${n.id}`);
});

test("Brote: ids con br- y variables con br.", () => {
  for (const n of nodes(doc())) assert.match(n.id, /^br-/, n.id);
  for (const name of Object.keys(BROTE_KIT.variables)) assert.match(name, /^br\./, name);
});

test("Brote: fuentes exactas del catálogo de Google con sus pesos", () => {
  const vars = BROTE_KIT.variables;
  const fonts: [string, string, number[]][] = [
    ["br.font.display", "Bricolage Grotesque", [700, 800]],
    ["br.font.body", "Figtree", [400, 500, 600]],
  ];
  for (const [name, family, weights] of fonts) {
    assert.deepEqual([vars[name].type, vars[name].value], ["string", family]);
    const font = googleFont(family);
    assert.equal(font?.family, family, `${family} no está con su nombre exacto`);
    for (const w of weights) assert.ok(font.normalWeights.includes(w), `${family} sin peso ${w}`);
  }
  // Cada texto usa una de las dos familias y un peso que tiene.
  for (const n of nodes(doc())) {
    if (n.type !== "text") continue;
    const family = n.fontFamily === "$br.font.display" ? "Bricolage Grotesque" : n.fontFamily === "$br.font.body" ? "Figtree" : null;
    assert.ok(family, `${n.id}: fuente ${n.fontFamily}`);
    const weight = typeof n.fontWeight === "number" ? n.fontWeight : 400;
    assert.ok(googleFont(family)!.normalWeights.includes(weight), `${n.id}: ${family} ${weight}`);
  }
});

test("Brote: contraste ≥ 4,5:1 en los pares de D13, en Claro y en Oscuro", () => {
  const d = doc();
  const pairs: [string, string, number, number][] = [
    ["fg", "bg", 14.1, 16.5],
    ["muted", "bg", 5.3, 8.4],
    ["muted", "surface", 5.6, 7.6],
    ["on-primary", "primary", 6.4, 9.8],
    ["primary", "surface", 6.4, 9.2],
    ["primary", "primary-soft", 5.4, 6.8],
    ["on-peach", "peach", 9.1, 8.0],
    ["danger", "surface", 6.6, 7.4],
  ];
  for (const [fg, bg, claro, oscuro] of pairs) {
    for (const [modo, expected] of [["claro", claro], ["oscuro", oscuro]] as const) {
      const ratio = contrastRatio(String(resolveValue(d, `$br.${fg}`, { modo })), String(resolveValue(d, `$br.${bg}`, { modo })));
      assert.ok(ratio >= 4.5, `${fg}/${bg} en ${modo}: ${ratio.toFixed(2)}`);
      assert.equal(Math.round(ratio * 10) / 10, expected, `${fg}/${bg} en ${modo}`);
    }
  }
});

test("Brote: conjuntos y propiedades sin errores de la 031", () => {
  const d = doc();
  const all = new Map(nodes(d).map((n) => [n.id, 0]));
  const sets = checkVariantSets(structuredClone(d), all);
  const props = checkComponentProps(structuredClone(d), all);
  assert.deepEqual([...sets.errors, ...props.errors], []);
  assert.deepEqual([...sets.warnings, ...props.warnings], []);
});

test("Brote: 4 conjuntos con sus ejes, valores y variante predeterminada", () => {
  const sets = variantSets(doc());
  const shape = sets.map((s) => [s.id, s.name, s.def.axes.map((a) => [a.id, a.name, a.values]), s.variants.length, s.variants[0].id]);
  assert.deepEqual(shape, [
    ["br-button-set", "Brote/Botón", [["variante", "Variante", ["primario", "suave", "contorno"]], ["tamano", "Tamaño", ["md", "lg"]]], 6, "br-button-primario-md"],
    ["br-chip-set", "Brote/Chip", [["seleccionado", "Seleccionado", ["si", "no"]]], 2, "br-chip-si"],
    ["br-check-set", "Brote/Casilla", [["marcada", "Marcada", ["si", "no"]]], 2, "br-check-si"],
    ["br-step-set", "Brote/Paso", [["estado", "Estado", ["hecho", "actual", "pendiente"]]], 3, "br-step-hecho"],
  ]);
  for (const s of sets) assert.ok(s.variants.length <= 64);
  // Botón: md 44 px y lg 52 px, pastilla.
  for (const size of ["md", "lg"] as const) {
    const b = byId(doc(), `br-button-primario-${size}`);
    assert.deepEqual([b.height, b.radius], [size === "md" ? 44 : 52, "$br.radius.pill"]);
  }
});

test("Brote: propiedades de los tres tipos, con bind en sus capas", () => {
  const d = doc();
  const button = byId(d, "br-button-set");
  assert.deepEqual(button.componentProps, [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Empezar" },
    { id: "conIcono", name: "Con icono", type: "boolean", default: true },
    { id: "icono", name: "Icono", type: "swap", default: "br-icon-arrow", preferred: ["br-icon-arrow", "br-icon-heart", "br-icon-sparkles"] },
  ] satisfies ComponentPropDef[]);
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
  assert.ok(bound.get("etiqueta")!.has("text"));
  assert.ok(bound.get("mostrarInsignia")!.has("visible"));
  // Cada variante del botón vincula etiqueta, icono e insignia.
  for (const v of button.children ?? []) {
    const binds = nodes({ ...d, pages: [{ ...d.pages[0], children: [v] }] }).map((n) => n.bind).filter(Boolean);
    assert.deepEqual(binds, [{ text: "etiqueta" }, { visible: "conIcono" }, { ref: "icono" }], v.id);
  }
});

test("Brote: los iconos existen en Lucide y no llevan iconSet", () => {
  const icons = nodes(doc()).filter((n) => n.type === "icon");
  assert.ok(icons.length >= 8);
  for (const n of icons) {
    assert.equal(canonicalIcon(n.icon), n.icon, `${n.id}: "${n.icon}" no es un nombre canónico de Lucide`);
    assert.equal("iconSet" in n, false, n.id);
  }
  const comps = ["arrow", "heart", "sparkles", "home", "calendar", "user", "check", "leaf"].map((k) => byId(doc(), `br-icon-${k}`));
  assert.deepEqual(comps.map((c) => c.children?.[0].icon), ["arrow-right", "heart", "sparkles", "house", "calendar", "user-round", "check", "sprout"]);
  for (const c of comps) assert.deepEqual([c.reusable, c.width, c.height], [true, 20, 20]);
});

test("Brote: inventario de componentes y demo móvil", () => {
  const d = doc();
  const comps = nodes(d).filter((n) => n.reusable && !n.variant).map((n) => n.name);
  for (const name of [
    "Brote/Tarjeta de hábito",
    "Brote/Progreso",
    "Brote/Campo",
    "Brote/Saludo",
    "Brote/Insignia",
    "Brote/Estado vacío",
    "Brote/Barra inferior",
    "Brote/Encabezado de sección",
  ]) {
    assert.ok(comps.includes(name), `falta ${name}`);
  }
  assert.deepEqual(byId(d, "br-section-heading").children?.map((c) => [c.id, c.type]), [
    ["br-sechead-eyebrow", "text"],
    ["br-sechead-title", "text"],
    ["br-sechead-description", "text"],
  ]);
  const demo = BROTE_KIT.demo;
  assert.deepEqual([demo.id, demo.name, demo.width, demo.height], ["br-demo", "Brote · Tu día", 390, 844]);
  assert.deepEqual([BROTE_KIT.kit.id, BROTE_KIT.kit.width], ["br-kit", 720]);
  const refs = new Set(nodes(d).filter((n) => n.type === "instance").map((n) => n.ref));
  for (const ref of ["br-greeting", "br-progress", "br-chip-si", "br-chip-no", "br-habit-card", "br-check-si", "br-check-no", "br-button-primario-lg", "br-tabbar"]) {
    assert.ok(refs.has(ref), `la demo no usa ${ref}`);
  }
});

test("Brote: kit + demo < 1 500 nodos", () => {
  let count = 0;
  walk([BROTE_KIT.kit, BROTE_KIT.demo], () => void count++);
  assert.ok(count < 1500, `${count} nodos`);
});

test("Brote: export React de la demo con la función del botón", () => {
  const out = exportReact(doc(), "br-demo");
  assert.match(out.tsx, /export function BroteBoton\(\{ variante = "primario", tamano = "md", etiqueta = "Empezar"/);
  assert.match(out.tsx, /<BroteBoton [^>]*tamano="lg"/);
  assert.match(out.tsx, /etiqueta="Añadir hábito"/);
  assert.match(out.tsx, /from "lucide-react"/);
  assert.doesNotMatch(out.tsx, /\$br\./);
});
