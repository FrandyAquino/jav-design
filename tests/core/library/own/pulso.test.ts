import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "../../../../src/core/export/exportReact.ts";
import { importKit, kitById, kitDocument } from "../../../../src/core/library/kits.ts";
import { PULSO_KIT } from "../../../../src/core/library/own/pulso/index.ts";
import { blankDocument } from "../../../../src/core/library/starter.ts";
import { checkComponentProps } from "../../../../src/core/model/componentProps.ts";
import { checkVariantSets, variantSets } from "../../../../src/core/model/componentVariants.ts";
import { validateDocument } from "../../../../src/core/model/schema.ts";
import { walk } from "../../../../src/core/model/tree.ts";
import type { ComponentPropDef, JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { contrastRatio } from "../../../../src/core/render/contrast.ts";
import { googleFont } from "../../../../src/core/render/googleFonts.ts";
import { iconRefsIn } from "../../../../src/core/render/iconRefs.ts";
import { canonicalIcon } from "../../../../src/core/render/icons.ts";
import { ensureIconCatalogs, preloadIconGlyphs, type IconResolver } from "../../../../src/core/render/iconSets.ts";
import { expandInstance, resolveValue } from "../../../../src/core/render/resolve.ts";

const doc = (): JavDocument => kitDocument("pulso", "Pulso");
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

test("Pulso: registrado, con Claro/Oscuro, sin dependencias y documento válido", () => {
  assert.equal(kitById("pulso"), PULSO_KIT);
  assert.equal(PULSO_KIT.requires, undefined);
  assert.deepEqual(PULSO_KIT.themes[0].modes.map((m) => m.id), ["claro", "oscuro"]);
  assert.match(PULSO_KIT.description, /^Pulso: técnico y denso\./);
  validateDocument(doc());
  for (const n of nodes(doc())) if (n.type === "instance") assert.ok(expandInstance(doc(), n), `instancia rota ${n.id}`);
});

test("Pulso: ids con pu- y variables con pu.", () => {
  for (const n of nodes(doc())) assert.match(n.id, /^pu-/, n.id);
  for (const name of Object.keys(PULSO_KIT.variables)) assert.match(name, /^pu\./, name);
});

test("Pulso: fuentes exactas del catálogo de Google con sus pesos", () => {
  const vars = PULSO_KIT.variables;
  // ui: 500/600 de la spec, 400 para descripciones y 700 del título del marco (parts.kitFrame). mono: 400/500.
  const fonts: [string, string, number[]][] = [
    ["pu.font.ui", "Space Grotesk", [400, 500, 600, 700]],
    ["pu.font.mono", "JetBrains Mono", [400, 500]],
  ];
  for (const [name, family, weights] of fonts) {
    assert.deepEqual([vars[name].type, vars[name].value], ["string", family]);
    const font = googleFont(family);
    assert.equal(font?.family, family, `${family} no está con su nombre exacto`);
    for (const w of weights) assert.ok(font.normalWeights.includes(w), `${family} sin peso ${w}`);
  }
  const allowed = new Map(fonts.map(([name, family, weights]) => [`$${name}`, { family, weights }]));
  for (const n of nodes(doc())) {
    if (n.type !== "text") continue;
    const font = allowed.get(String(n.fontFamily));
    assert.ok(font, `${n.id}: fuente ${n.fontFamily}`);
    const weight = typeof n.fontWeight === "number" ? n.fontWeight : 400;
    assert.ok(font.weights.includes(weight), `${n.id}: ${font.family} ${weight}`);
  }
});

test("Pulso: contraste ≥ 4,5:1 en los pares de D13, en Claro y en Oscuro", () => {
  const d = doc();
  const pairs: [string, string, number, number][] = [
    ["fg", "bg", 17.1, 16.1],
    ["muted", "bg", 5.5, 6.5],
    // D13 dice 6,1 en Oscuro; el valor medido es 6,047 (redondeo de la spec).
    ["muted", "surface", 5.9, 6.0],
    ["on-accent", "accent", 7.1, 12.9],
    ["accent", "surface", 7.1, 12.0],
    ["ok", "surface", 5.0, 10.4],
    ["warn", "surface", 4.9, 11.8],
    ["err", "surface", 6.5, 6.6],
    ["info", "surface", 6.7, 7.1],
    // Usados en el kit aunque no estén en la tabla de D13: muted en cabecera de tabla, accent en el antetítulo.
    ["muted", "surface-2", 5.2, 5.6],
    ["accent", "bg", 6.5, 12.9],
  ];
  for (const [fg, bg, claro, oscuro] of pairs) {
    for (const [modo, expected] of [["claro", claro], ["oscuro", oscuro]] as const) {
      const ratio = contrastRatio(String(resolveValue(d, `$pu.${fg}`, { modo })), String(resolveValue(d, `$pu.${bg}`, { modo })));
      assert.ok(ratio >= 4.5, `${fg}/${bg} en ${modo}: ${ratio.toFixed(2)}`);
      assert.equal(Math.round(ratio * 10) / 10, expected, `${fg}/${bg} en ${modo}`);
    }
  }
});

test("Pulso: conjuntos y propiedades sin errores ni avisos de la 031; se importa sin avisos", () => {
  const d = doc();
  const all = new Map(nodes(d).map((n) => [n.id, 0]));
  const sets = checkVariantSets(structuredClone(d), all);
  const props = checkComponentProps(structuredClone(d), all);
  assert.deepEqual([...sets.errors, ...props.errors], []);
  assert.deepEqual([...sets.warnings, ...props.warnings], []);
  assert.deepEqual(importKit(blankDocument("x"), "pulso").warnings, []);
});

test("Pulso: 5 conjuntos con sus ejes, valores y variante predeterminada", () => {
  const sets = variantSets(doc());
  const shape = sets.map((s) => [s.id, s.name, s.def.axes.map((a) => [a.id, a.name, a.values]), s.variants.length, s.variants[0].id]);
  assert.deepEqual(shape, [
    ["pu-button-set", "Pulso/Botón", [["variante", "Variante", ["solido", "contorno", "fantasma"]], ["tamano", "Tamaño", ["sm", "md"]]], 6, "pu-button-solido-md"],
    ["pu-status-set", "Pulso/Estado", [["estado", "Estado", ["ok", "aviso", "error", "inactivo"]]], 4, "pu-status-ok"],
    ["pu-switch-set", "Pulso/Interruptor", [["activo", "Activo", ["si", "no"]]], 2, "pu-switch-si"],
    ["pu-tab-set", "Pulso/Pestaña", [["seleccionada", "Seleccionada", ["si", "no"]]], 2, "pu-tab-si"],
    ["pu-nav-item-set", "Pulso/Elemento lateral", [["activo", "Activo", ["si", "no"]]], 2, "pu-nav-item-si"],
  ]);
  for (const s of sets) assert.ok(s.variants.length <= 64);
  // Compacto: controles de 24 (sm) y 28 (md); filas de tabla de 32.
  for (const tone of ["solido", "contorno", "fantasma"]) {
    assert.deepEqual([byId(doc(), `pu-button-${tone}-sm`).height, byId(doc(), `pu-button-${tone}-md`).height], [24, 28]);
  }
  assert.equal(byId(doc(), "pu-service-row").height, 32);
  // Estado: punto de 6 y texto mono.
  const ok = byId(doc(), "pu-status-ok");
  assert.deepEqual([ok.children?.[0].width, ok.children?.[0].height, ok.children?.[1].fontFamily], [6, 6, "$pu.font.mono"]);
});

test("Pulso: propiedades de los tres tipos, con bind en sus capas", () => {
  const d = doc();
  const button = byId(d, "pu-button-set");
  assert.deepEqual(button.componentProps, [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Desplegar" },
    { id: "conIcono", name: "Con icono", type: "boolean", default: true },
    { id: "icono", name: "Icono", type: "swap", default: "pu-icon-rocket", preferred: ["pu-icon-rocket", "pu-icon-play", "pu-icon-undo"] },
  ] satisfies ComponentPropDef[]);
  assert.deepEqual(byId(d, "pu-nav-item-set").componentProps, [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Despliegues" },
    { id: "icono", name: "Icono", type: "swap", default: "pu-icon-rocket", preferred: ["pu-icon-rocket", "pu-icon-chart", "pu-icon-server", "pu-icon-terminal"] },
  ] satisfies ComponentPropDef[]);
  assert.deepEqual(byId(d, "pu-status-set").componentProps, [{ id: "texto", name: "Texto", type: "text", default: "Operativo" }]);
  assert.deepEqual(byId(d, "pu-tab-set").componentProps, [{ id: "etiqueta", name: "Etiqueta", type: "text", default: "Resumen" }]);
  assert.deepEqual(byId(d, "pu-metric").componentProps, [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Latencia p95" },
    { id: "valor", name: "Valor", type: "text", default: "182 ms" },
    { id: "mostrarTendencia", name: "Mostrar tendencia", type: "boolean", default: true },
    { id: "tendencia", name: "Tendencia", type: "text", default: "−12 %" },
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
  assert.ok(bound.get("mostrarTendencia")!.has("visible"));
  assert.ok(bound.get("etiqueta")!.has("text"));
  // Cada variante del botón vincula icono (visible y ref) y etiqueta.
  for (const v of button.children ?? []) {
    const binds = nodes({ ...d, pages: [{ ...d.pages[0], children: [v] }] }).map((n) => n.bind).filter(Boolean);
    assert.deepEqual(binds, [{ visible: "conIcono" }, { ref: "icono" }, { text: "etiqueta" }], v.id);
  }
  // Sólido: el icono intercambiable (fg, sin color propio) va en una pastilla surface, nunca sobre accent.
  for (const size of ["sm", "md"]) assert.equal(byId(d, `pu-button-solido-${size}-holder`).fill, "$pu.surface");
});

test("Pulso: los iconos existen en Material Symbols y llevan iconSet", async () => {
  await ensureIconCatalogs();
  const icons = nodes(doc()).filter((n) => n.type === "icon");
  assert.ok(icons.length >= 9);
  for (const n of icons) {
    assert.equal(n.iconSet, "material", n.id);
    assert.equal(canonicalIcon(n.icon, "material"), n.icon, `${n.id}: "${n.icon}" no es un nombre canónico de Material`);
  }
  const keys = ["rocket", "play", "undo", "search", "more", "terminal", "chart", "server", "check"];
  const comps = keys.map((k) => byId(doc(), `pu-icon-${k}`));
  assert.deepEqual(comps.map((c) => c.children?.[0].icon), ["rocket_launch", "play_arrow", "undo", "search", "more_horiz", "terminal", "monitoring", "dns", "check_circle"]);
  for (const c of comps) assert.deepEqual([c.reusable, c.width, c.height], [true, 18, 18]);
});

test("Pulso: inventario de componentes y demo de despliegues", () => {
  const d = doc();
  const comps = nodes(d).filter((n) => n.reusable && !n.variant).map((n) => n.name);
  for (const name of [
    "Pulso/Métrica",
    "Pulso/Campo de búsqueda",
    "Pulso/Cabecera de tabla",
    "Pulso/Fila de servicio",
    "Pulso/Línea de registro",
    "Pulso/Tecla",
    "Pulso/Toast",
    "Pulso/Encabezado de sección",
  ]) {
    assert.ok(comps.includes(name), `falta ${name}`);
  }
  assert.deepEqual(byId(d, "pu-section-heading").children?.map((c) => [c.id, c.type]), [
    ["pu-sechead-eyebrow", "text"],
    ["pu-sechead-title", "text"],
    ["pu-sechead-description", "text"],
  ]);
  // Sombra solo en el Toast (por variable).
  const shadowed = nodes(d).filter((n) => n.shadow !== undefined).map((n) => n.id);
  assert.deepEqual(shadowed, ["pu-toast"]);
  const demo = PULSO_KIT.demo;
  assert.deepEqual([demo.id, demo.name, demo.width], ["pu-demo", "Pulso · Despliegues", 1280]);
  assert.deepEqual([PULSO_KIT.kit.id, PULSO_KIT.kit.width], ["pu-kit", 760]);
  const demoNodes: JavNode[] = [];
  walk([demo], (n) => void demoNodes.push(n));
  const count = (ref: string) => demoNodes.filter((n) => n.type === "instance" && n.ref === ref).length;
  assert.deepEqual([count("pu-nav-item-si"), count("pu-nav-item-no")], [1, 4]);
  assert.equal(count("pu-metric"), 4);
  assert.equal(count("pu-log-line"), 6);
  assert.deepEqual([count("pu-search"), count("pu-button-contorno-md"), count("pu-button-solido-md"), count("pu-toast"), count("pu-table-head")], [1, 1, 1, 1, 1]);
  assert.ok(count("pu-tab-si") === 1 && count("pu-tab-no") >= 2);
  // 6 servicios con Estados variados.
  const statuses = demoNodes.filter((n) => n.type === "instance" && n.ref?.startsWith("pu-status-")).map((n) => n.ref);
  assert.equal(statuses.length, 6);
  assert.deepEqual([...new Set(statuses)].sort(), ["pu-status-aviso", "pu-status-error", "pu-status-inactivo", "pu-status-ok"]);
});

test("Pulso: kit + demo < 1 500 nodos", () => {
  let count = 0;
  walk([PULSO_KIT.kit, PULSO_KIT.demo], () => void count++);
  assert.ok(count < 1500, `${count} nodos`);
});

test("Pulso: export React de la demo con la función del botón", async () => {
  const d = doc();
  // Con la exportación por familia (T2) los trazados de Material se precargan; sin ella el parámetro sobra.
  const icons = await preloadIconGlyphs(iconRefsIn(d, [byId(d, "pu-demo")]));
  const exportWithIcons = exportReact as (d: JavDocument, id: string, options?: undefined, icons?: IconResolver) => ReturnType<typeof exportReact>;
  const out = exportWithIcons(d, "pu-demo", undefined, icons);
  assert.match(out.tsx, /export function PulsoBoton\(\{ variante = "solido", tamano = "md", etiqueta = "Desplegar"/);
  assert.match(out.tsx, /<PulsoBoton [^>]*variante="contorno"/);
  assert.match(out.tsx, /etiqueta="Ver registro"/);
  assert.match(out.tsx, /export function PulsoMetrica\(/);
  assert.doesNotMatch(out.tsx, /\$pu\./);
});
