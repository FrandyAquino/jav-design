import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, box, CARD, disc, display, layers, monogram, oval, photo, rad, shadows, spacer, stage } from "./kit.ts";

/**
 * Bloques de Arc (Pro) guiados por el movimiento, en un fotograma: Layout Morph, Scroll Story,
 * Semantic Zoom y Exploded View. El scroll y el zoom se representan con un paso activo, capas
 * separadas en profundidad y niveles exteriores desenfocados.
 */

const WIDTH = 1200;
const lead = (id: string, text: string, width: number | "fill") => t(id, text, { fontSize: "$arc.text.size.lg", color: "$arc.text-secondary", width });
const heading = (id: string, title: string, sub: string, width: number | "fill" = 560): JavNode =>
  col(id, 10, [display(`${id}-title`, title, "$arc.text.size.3xl", { letterSpacing: -1.08, width }), lead(`${id}-sub`, sub, width)], { width });

// Layout Morph: las 24 tarjetas en pleno vuelo de la cuadrícula al abanico (se dibujan 13).
const MODES = ["Cuadrícula", "Mampostería", "Lista", "Abanico", "Carrusel", "Hélice"];
const fan: JavNode[] = Array.from({ length: 13 }, (_, i) => {
  const k = i - 6;
  const a = (k * 9 - 90) * (Math.PI / 180);
  const r = 600;
  return box(`arc-block-layout-morph-card-${i}`, Math.round(WIDTH / 2 + Math.cos(a) * r - 70 - 64), Math.round(740 + Math.sin(a) * r - 90), 140, 180, { radius: 16, rotation: k * 9, fill: photo(i), shadow: SHADOW_RAISED, stroke: { color: "rgba(255,255,255,0.6)", width: 2 } });
});
const layoutMorph = col("arc-block-layout-morph", 32, [
  line("arc-block-layout-morph-head", 24, [
    heading("arc-block-layout-morph-heading", "Una galería, seis formas", "Las mismas 24 piezas vuelan entre cuadrícula, mampostería, lista, abanico, carrusel y hélice."),
    spacer("arc-block-layout-morph-s"),
    line("arc-block-layout-morph-modes", 2, MODES.map((m, i) => line(`arc-block-layout-morph-mode-${i}`, 0, [small(`arc-block-layout-morph-mode-${i}-t`, m, { fontWeight: "$arc.text.weight.medium", color: i === 3 ? "$arc.foreground" : "$arc.text-secondary" })], { height: 32, padding: [0, 12], radius: 999, ...(i === 3 ? { fill: "$arc.surface", shadow: SHADOW_RAISED } : {}) })), { padding: 4, radius: 999, fill: "$arc.surface-muted" }),
  ], { width: "fill", align: "end" }),
  box("arc-block-layout-morph-stage", 0, 0, 0, 380, { width: "fill", layout: "none", clip: true, radius: "$arc.radius.surface", fill: rad(["$arc.surface", "$arc.surface-muted"], [0.5, 1], [0.7, 0.9]), children: fan }),
], { name: "Arc/Block/LayoutMorph", reusable: true, width: WIDTH, padding: [80, 64], fill: "$arc.background" });

// Scroll Story: el texto a la izquierda (paso 2 activo) mueve la vista de producto fijada a la derecha.
const STEPS: [string, string][] = [["Importa tus datos", "Conecta Stripe, HubSpot o un CSV y Lumen ordena todo en minutos."], ["Encuentra lo que importa", "Los filtros guardados resaltan las cuentas que necesitan atención."], ["Actúa sin cambiar de pestaña", "Envía, asigna o pausa desde la misma vista."], ["Mide el resultado", "Cada acción queda en el informe semanal."]];
const scrollStory = line("arc-block-scroll-story", 64, [
  line("arc-block-scroll-story-copy", "$arc.space.5", [
    col("arc-block-scroll-story-rail", 0, [box("arc-block-scroll-story-rail-done", 0, 0, 2, 150, { fill: "$arc.foreground" })], { width: 2, height: 420, fill: "$arc.border" }),
    col("arc-block-scroll-story-steps", 56, STEPS.map(([a, b], i) => col(`arc-block-scroll-story-step-${i}`, 8, [small(`arc-block-scroll-story-step-${i}-n`, `0${i + 1}`, { fontFamily: "$arc.font.mono" }), display(`arc-block-scroll-story-step-${i}-t`, a, "$arc.text.size.xl", { width: "fill" }), t(`arc-block-scroll-story-step-${i}-p`, b, { color: "$arc.text-secondary", width: "fill" })], { width: "fill", opacity: i === 1 ? 1 : 0.35 })), { width: "fill" }),
  ], { width: 400, align: "start" }),
  col("arc-block-scroll-story-view", 0, [
    line("arc-block-scroll-story-bar", 6, [...[0, 1, 2].map((i) => oval(`arc-block-scroll-story-dot-${i}`, 0, 0, 10, 10, "$arc.border-strong")), spacer("arc-block-scroll-story-bar-s"), small("arc-block-scroll-story-url", "lumen.app/cuentas"), spacer("arc-block-scroll-story-bar-s2")], { width: "fill", height: 40, padding: [0, 14], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    col("arc-block-scroll-story-body", 12, [
      line("arc-block-scroll-story-filters", 8, ["Riesgo alto", "Renovación < 30 días", "MRR > 1.000 €"].map((f, i) => line(`arc-block-scroll-story-f${i}`, 6, [icon(`arc-block-scroll-story-f${i}-i`, "filter", 12, i === 0 ? "$arc.accent-strong" : "$arc.text-muted"), small(`arc-block-scroll-story-f${i}-t`, f, { color: i === 0 ? "$arc.accent-strong" : "$arc.text-secondary" })], { height: 28, padding: [0, 10], radius: 999, ...(i === 0 ? { fill: "$arc.accent-subtle", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) })), { width: "fill" }),
      ...[["N", "#0B0B0B", "Nubo", "4.200 €", true], ["K", "#0DB879", "Kiro Studio", "1.850 €", true], ["M", "#F48120", "Marea", "980 €", false], ["P", "#0562EF", "Pliego", "640 €", false]].map(([l, c, n, mrr, hot], i) =>
        line(`arc-block-scroll-story-row-${i}`, 12, [monogram(`arc-block-scroll-story-row-${i}-m`, String(l), String(c), 28, "#FFFFFF", 8), t(`arc-block-scroll-story-row-${i}-n`, String(n), { width: "fill" }), t(`arc-block-scroll-story-row-${i}-v`, String(mrr), { fontFamily: "$arc.font.mono", letterSpacing: 0 }), ...(hot ? [{ id: `arc-block-scroll-story-row-${i}-b`, type: "instance" as const, ref: "arc-badge-danger", overrides: { "arc-badge-danger-label": { text: "Riesgo" } } }] : [])], { width: "fill", height: 52, padding: [0, 12], radius: 14, ...(hot ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { opacity: 0.45 }) })),
    ], { width: "fill", padding: "$arc.space.5" }),
  ], { width: "fill", height: 460, clip: true, radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
], { name: "Arc/Block/ScrollStory", reusable: true, width: WIDTH, padding: [96, 64], align: "center", fill: "$arc.background" });

// Semantic Zoom: el mapa de la empresa ya acercado a Ingeniería; el resto de equipos se ve fuera de foco.
const team = (id: string, x: number, y: number, w: number, h: number, name: string, color: string): JavNode =>
  box(id, x, y, w, h, { radius: 32, blur: 3, opacity: 0.6, fill: layers(rad([color, "rgba(0,0,0,0)"], [0.5, 0.5], [0.7, 0.7])), stroke: { color: "$arc.border", width: 1 }, layout: "horizontal", align: "start", padding: "$arc.space.5", children: [medium(`${id}-t`, name, { fontSize: "$arc.text.size.lg" })] });
const project = (id: string, name: string, tasks: [string, boolean][], people: string[]): JavNode =>
  col(id, 10, [
    line(`${id}-h`, 8, [icon(`${id}-i`, "folder-kanban", 15, "$arc.accent"), medium(`${id}-n`, name, { width: "fill" }), line(`${id}-ppl`, 4, people.map((p, i) => monogram(`${id}-p${i}`, p, i ? "$arc.text-secondary" : "$arc.accent", 22, "$arc.background")))], { width: "fill" }),
    ...tasks.map(([task, done], i) => line(`${id}-t${i}`, 8, [icon(`${id}-t${i}-i`, done ? "circle-check" : "circle", 14, done ? "$arc.success" : "$arc.text-muted"), small(`${id}-t${i}-x`, task, { color: done ? "$arc.text-muted" : "$arc.foreground", width: "fill" })], { width: "fill" })),
  ], { width: 260, padding: 14, ...CARD, radius: "$arc.radius.control", shadow: SHADOW_RAISED });
const semanticZoom = stage("arc-block-semantic-zoom", "Arc/Block/SemanticZoom", WIDTH, 640, [
  team("arc-block-semantic-zoom-design", -60, 40, 300, 260, "Diseño", "rgba(237,78,157,0.18)"),
  team("arc-block-semantic-zoom-sales", 960, 380, 320, 260, "Ventas", "rgba(13,184,121,0.18)"),
  team("arc-block-semantic-zoom-ops", 980, -40, 280, 240, "Operaciones", "rgba(243,173,32,0.2)"),
  box("arc-block-semantic-zoom-eng", 270, 130, 660, 380, {
    layout: "vertical", gap: 18, padding: 28, radius: 40, fill: layers(rad(["$arc.accent-subtle", "rgba(0,0,0,0)"], [0.5, 0.4], [0.8, 0.8]), "$arc.surface"), stroke: { color: "$arc.accent-tint-border", width: 1 },
    children: [
      line("arc-block-semantic-zoom-eng-h", 10, [display("arc-block-semantic-zoom-eng-t", "Ingeniería", "$arc.text.size.2xl"), small("arc-block-semantic-zoom-eng-meta", "4 proyectos · 18 personas", { width: "fill" })], { width: "fill", align: "end" }),
      line("arc-block-semantic-zoom-projects", 16, [
        project("arc-block-semantic-zoom-pay", "Pagos v2", [["Migrar a Stripe Billing", true], ["Facturas en PDF", false], ["Reintentos de cobro", false]], ["AM", "JV"]),
        project("arc-block-semantic-zoom-search", "Búsqueda", [["Índice por espacio", true], ["Atajos ⌘K", true], ["Resultados con IA", false]], ["LC", "RS"]),
      ], { width: "fill", align: "start" }),
      line("arc-block-semantic-zoom-far", 16, ["Infraestructura", "App móvil"].map((x, i) => line(`arc-block-semantic-zoom-far-${i}`, 8, [icon(`arc-block-semantic-zoom-far-${i}-i`, "folder", 14), small(`arc-block-semantic-zoom-far-${i}-t`, x)], { width: 260, height: 44, padding: [0, 14], radius: 14, fill: "$arc.surface-muted", opacity: 0.7 })), { width: "fill" }),
    ],
  }),
  at(line("arc-block-semantic-zoom-crumbs", 6, [small("arc-block-semantic-zoom-c0", "Lumen"), icon("arc-block-semantic-zoom-c-i", "chevron-right", 12), small("arc-block-semantic-zoom-c1", "Ingeniería", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { height: 34, padding: [0, 14], radius: 999, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }), 32, 574),
  at(col("arc-block-semantic-zoom-controls", 0, [disc("arc-block-semantic-zoom-in", 36, "rgba(0,0,0,0)", "plus", "$arc.foreground"), disc("arc-block-semantic-zoom-out", 36, "rgba(0,0,0,0)", "minus", "$arc.foreground")], { radius: "$arc.radius.control", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }), 1132, 540),
], { fill: "$arc.surface-muted" });

// Exploded View: la pantalla del móvil separada en cinco capas (escalonadas y algo giradas) con sus etiquetas.
const LAYERS: [string, string][] = [["Fondo", "Degradado y ruido"], ["Contenido", "Lista desplazable"], ["Tarjeta", "Superficie elevada"], ["Navegación", "Barra de vidrio"], ["Estado", "Hora y batería"]];
const layerArt = (i: number): Partial<JavNode> => [
  { fill: photo(4) },
  { fill: "$arc.surface-muted" },
  { fill: "$arc.surface", shadow: SHADOW_RAISED },
  { fill: "rgba(255,255,255,0.35)", backdropBlur: 12, stroke: { color: "rgba(255,255,255,0.7)", width: 1 } },
  { fill: "rgba(0,0,0,0)", stroke: { color: "$arc.accent", width: 1.5, style: "dashed" } },
][i] as Partial<JavNode>;
const explodedView = line("arc-block-exploded-view", 48, [
  col("arc-block-exploded-view-copy", 24, [
    heading("arc-block-exploded-view-heading", "Cada pantalla, capa a capa", "Al hacer scroll el móvil se tumba, sus cinco capas se separan y cada una explica qué hace.", "fill"),
    col("arc-block-exploded-view-list", 10, LAYERS.map(([a, b], i) => line(`arc-block-exploded-view-li-${i}`, 10, [oval(`arc-block-exploded-view-li-${i}-dot`, 0, 0, 8, 8, i === 2 ? "$arc.accent" : "$arc.border-strong"), t(`arc-block-exploded-view-li-${i}-a`, a, { fontWeight: "$arc.text.weight.medium", color: i === 2 ? "$arc.foreground" : "$arc.text-secondary" }), small(`arc-block-exploded-view-li-${i}-b`, b)], { width: "fill" })), { width: "fill" }),
  ], { width: 380 }),
  box("arc-block-exploded-view-stage", 0, 0, 0, 560, {
    width: "fill", layout: "none", radius: "$arc.radius.surface", fill: rad(["$arc.surface", "$arc.surface-muted"], [0.5, 0.5], [0.7, 0.7]),
    children: LAYERS.flatMap(([a], i) => {
      const x = 70 + i * 50;
      const y = 300 - i * 62;
      const lifted = i === 2;
      return [
        box(`arc-block-exploded-view-layer-${i}`, x, y, 180, 220, { radius: "$arc.radius.panel", rotation: -14, opacity: lifted ? 1 : 0.9, ...layerArt(i), ...(i === 1 ? { layout: "vertical", gap: 8, padding: [36, 16], children: [0, 1, 2].map((k) => box(`arc-block-exploded-view-layer-1-row-${k}`, 0, 0, 0, 26, { width: "fill", radius: 8, fill: "$arc.surface" })) } : {}), ...(lifted ? { stroke: { color: "$arc.accent", width: 2 }, shadow: shadows({ x: 0, y: 24, blur: 36, color: "rgba(0,0,0,0.18)" }) } : {}) }),
        at(line(`arc-block-exploded-view-tag-${i}`, 6, [box(`arc-block-exploded-view-tag-${i}-line`, 0, 0, 28, 1, { fill: lifted ? "$arc.accent" : "$arc.border-strong" }), small(`arc-block-exploded-view-tag-${i}-t`, a, { color: lifted ? "$arc.accent-strong" : "$arc.text-secondary", fontWeight: "$arc.text.weight.medium" })]), 490, y + 100),
      ];
    }),
  }),
], { name: "Arc/Block/ExplodedView", reusable: true, width: WIDTH, padding: [96, 64], align: "center", fill: "$arc.background" });

export const ARC_SPECIAL_BLOCKS = { layoutMorph, scrollStory, semanticZoom, explodedView };
