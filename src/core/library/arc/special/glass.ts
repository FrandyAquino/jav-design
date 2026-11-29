import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, SHADOW_THUMB, small, t } from "../parts.ts";
import { at, box, disc, GLASS, layers, lin, oval, photo, rad, SCENE, shadows, stage, sweep, veil } from "./kit.ts";

/**
 * Especiales de Arc (Pro) con aire de iOS y vidrio, en un fotograma: Dock, Liquid Tab Bar, Glass Menu,
 * Glass Segmented, Glass Card, Glass Tab Bar, Control Center y Sheet Stack. El movimiento (lente que se
 * desliza, indicador que se estira, bandejas que crecen) se congela a mitad de camino.
 */

// Dock: la selección (rellena), la etiqueta que se desliza sobre ella y una bandeja que crece del dock.
const DOCK_TOOLS = ["mouse-pointer-2", "pen-tool", "square", "type", "image", "message-circle"];
const dock = stage("arc-dock", "Arc/Dock", 520, 240, [
  box("arc-dock-tray", 150, 34, 168, 52, { layout: "horizontal", align: "center", justify: "center", gap: 10, radius: "$arc.radius.control", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED, children: ["#F15F55", "#F3AD20", "#0DB879", "#0562EF", "$arc.foreground"].map((c, i) => ({ id: `arc-dock-swatch-${i}`, type: "ellipse" as const, name: "Color", width: 20, height: 20, fill: c, ...(i === 3 ? { stroke: { color: "$arc.surface-raised", width: 3, align: "inside" as const } } : {}) })) }),
  at(line("arc-dock-label", 0, [small("arc-dock-label-text", "Pluma", { fontWeight: "$arc.text.weight.medium", color: "$arc.background" })], { height: 24, padding: [0, 10], radius: 8, fill: "$arc.foreground" }), 186, 100),
  box("arc-dock-bar", 90, 140, 340, 64, {
    layout: "horizontal", align: "center", justify: "center", gap: 6, radius: 22, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING,
    children: DOCK_TOOLS.map((g, i) => disc(`arc-dock-tool-${i}`, 46, i === 1 ? "$arc.foreground" : "rgba(0,0,0,0)", g, i === 1 ? "$arc.background" : "$arc.text-secondary", { radius: 15 })),
  }),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Liquid Tab Bar: la lente va entre «Inicio» y «Buscar», estirada como una gota.
const TABS: [string, string][] = [["house", "Inicio"], ["search", "Buscar"], ["bell", "Avisos"], ["user", "Perfil"]];
const liquidTabBar = stage("arc-liquid-tab-bar", "Arc/LiquidTabBar", 420, 140, [
  box("arc-liquid-tab-bar-bar", 20, 38, 380, 64, {
    layout: "none", radius: 999, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED,
    children: [
      box("arc-liquid-tab-bar-lens", 14, 7, 128, 50, { radius: 999, fill: layers(rad(["rgba(255,255,255,0.7)", "rgba(255,255,255,0)"], [0.3, 0.1], [0.6, 0.5]), "$arc.accent-subtle"), stroke: { color: "$arc.accent-tint-border", width: 1 }, shadow: shadows({ x: 0, y: 2, blur: 6, color: "$arc.accent-subtle" }, { x: 0, y: -2, blur: 4, color: "rgba(255,255,255,0.6)", inset: true }) }),
      box("arc-liquid-tab-bar-tabs", 0, 0, 380, 64, {
        layout: "horizontal", align: "center",
        children: TABS.map(([g, label], i) => line(`arc-liquid-tab-bar-tab-${i}`, 6, [icon(`arc-liquid-tab-bar-tab-${i}-icon`, g, 18, i === 0 ? "$arc.accent-strong" : "$arc.text-muted"), ...(i === 0 ? [small(`arc-liquid-tab-bar-tab-${i}-label`, label, { fontSize: "$arc.text.size.sm", fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" })] : [])], { width: "fill", height: "fill", justify: "center" })),
      }),
    ],
  }),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Glass Menu: el panel ya abierto sobre una escena de color, con la píldora de resaltado en la segunda fila.
const MENU: [string, string, string][] = [["file-plus", "Nuevo documento", "⌘N"], ["copy", "Duplicar", "⌘D"], ["folder-input", "Mover a…", "›"], ["share", "Compartir", "⌘⇧S"]];
const menuRow = (id: string, glyph: string, text: string, kbd: string, on = false, danger = false): JavNode =>
  line(id, 10, [icon(`${id}-icon`, glyph, 16, danger ? "$arc.danger" : "$arc.foreground"), t(`${id}-text`, text, { width: "fill", color: danger ? "$arc.danger" : "$arc.foreground" }), small(`${id}-kbd`, kbd)], { name: text, width: "fill", height: 36, padding: [0, 12], radius: 12, ...(on ? { fill: veil("$arc.surface", 0.85), shadow: SHADOW_THUMB } : {}) });
const glassMenu = stage("arc-glass-menu", "Arc/GlassMenu", 380, 360, [
  oval("arc-glass-menu-blob", 210, 20, 150, 150, "rgba(255,226,140,0.9)", { blur: 30 }),
  at(col("arc-glass-menu-panel", 2, [
    ...MENU.map(([g, text, kbd], i) => menuRow(`arc-glass-menu-row-${i}`, g, text, kbd, i === 1)),
    box("arc-glass-menu-sep", 0, 0, 0, 1, { width: "fill", fill: "rgba(255,255,255,0.4)" }),
    menuRow("arc-glass-menu-row-del", "trash-2", "Eliminar", "⌫", false, true),
  ], { width: 260, padding: 6, radius: 20, ...GLASS }), 60, 60),
], { fill: SCENE, radius: "$arc.radius.panel" });

// Glass Segmented: el indicador líquido se estira de «Día» a «Semana» mientras lo arrastran.
const glassSegmented = stage("arc-glass-segmented", "Arc/GlassSegmented", 420, 160, [
  box("arc-glass-segmented-track", 40, 50, 340, 56, {
    layout: "none", radius: 999, ...GLASS,
    children: [
      box("arc-glass-segmented-indicator", 6, 6, 170, 44, { radius: 999, fill: veil("$arc.surface", 0.92), shadow: shadows({ x: 0, y: 4, blur: 14, color: "rgba(20,10,40,0.18)" }, { x: 0, y: -1, blur: 3, color: "rgba(255,255,255,0.8)", inset: true }) }),
      box("arc-glass-segmented-labels", 0, 0, 340, 56, { layout: "horizontal", align: "center", children: ["Día", "Semana", "Mes"].map((text, i) => line(`arc-glass-segmented-seg-${i}`, 0, [medium(`arc-glass-segmented-seg-${i}-t`, text, { color: i < 2 ? "$arc.foreground" : "$arc.text-secondary" })], { width: "fill", height: "fill", justify: "center" })) }),
    ],
  }),
], { fill: SCENE, radius: "$arc.radius.panel" });

// Glass Card: panel de vidrio inclinado hacia el puntero, con el reflejo del borde arriba a la izquierda.
const glassCard = stage("arc-glass-card", "Arc/GlassCard", 340, 420, [
  oval("arc-glass-card-sun", 200, 40, 90, 90, "rgba(255,240,200,0.95)", { blur: 6 }),
  at(col("arc-glass-card-panel", 10, [
    line("arc-glass-card-head", 8, [medium("arc-glass-card-title", "Cala Mesquida", { fontSize: "$arc.text.size.lg", width: "fill" }), line("arc-glass-card-rate", 4, [icon("arc-glass-card-star", "star", 13, "$arc.warning"), small("arc-glass-card-rate-t", "4,9", { color: "$arc.foreground" })])], { width: "fill" }),
    small("arc-glass-card-meta", "Menorca · 18 km · Arena fina", { color: "$arc.text-secondary" }),
    line("arc-glass-card-cta", 6, [small("arc-glass-card-cta-t", "Ver detalles", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), icon("arc-glass-card-cta-i", "arrow-up-right", 14, "$arc.foreground")]),
  ], { width: 276, padding: 18, radius: 22, ...GLASS, fill: layers(rad(["rgba(255,255,255,0.55)", "rgba(255,255,255,0)"], [0.1, 0], [0.5, 0.7]), veil("$arc.surface", 0.55)), rotation: -3 }), 32, 268),
], { fill: photo(1), radius: "$arc.radius.panel" });

// Glass Tab Bar: la barra flota sobre el contenido, la lente agranda la pestaña activa y la búsqueda va aparte.
const glassTabbar = stage("arc-glass-tabbar", "Arc/GlassTabbar", 390, 320, [
  box("arc-glass-tabbar-c1", 20, 20, 350, 150, { radius: 20, fill: photo(5) }),
  box("arc-glass-tabbar-c2", 20, 182, 168, 150, { radius: 20, fill: photo(2) }),
  box("arc-glass-tabbar-c3", 202, 182, 168, 150, { radius: 20, fill: photo(6) }),
  box("arc-glass-tabbar-bar", 20, 238, 282, 62, {
    layout: "horizontal", align: "center", padding: [0, 8], radius: 999, ...GLASS,
    children: TABS.slice(0, 3).map(([g, label], i) => col(`arc-glass-tabbar-tab-${i}`, 2, [icon(`arc-glass-tabbar-tab-${i}-icon`, g, i === 0 ? 22 : 19, i === 0 ? "$arc.accent-strong" : "$arc.foreground"), small(`arc-glass-tabbar-tab-${i}-t`, label, { fontSize: 10, color: i === 0 ? "$arc.accent-strong" : "$arc.foreground" })], { width: "fill", height: 50, align: "center", justify: "center", radius: 999, ...(i === 0 ? { fill: veil("$arc.surface", 0.7), shadow: shadows({ x: 0, y: 2, blur: 8, color: "rgba(0,0,0,0.12)" }, { x: 0, y: -1, blur: 3, color: "rgba(255,255,255,0.8)", inset: true }) } : {}) })),
  }),
  { ...disc("arc-glass-tabbar-search", 62, "rgba(0,0,0,0)", "search", "$arc.foreground"), ...GLASS, fill: veil("$arc.surface", 0.62), radius: 999, x: 310, y: 238 },
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Control Center: baldosas de vidrio, el dial de duración del foco y dos medidores verticales.
const tile = (id: string, glyph: string, title: string, sub: string, on: boolean): JavNode =>
  col(id, 10, [disc(`${id}-dot`, 32, on ? "$arc.control-on" : veil("$arc.surface", 0.8), glyph, on ? "$arc.control-glyph" : "$arc.foreground"), col(`${id}-copy`, 0, [small(`${id}-title`, title, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), small(`${id}-sub`, sub, { color: "$arc.text-secondary" })])], { name: title, width: "fill", height: "fill", padding: 14, radius: 22, ...GLASS });
const meter = (id: string, glyph: string, level: number): JavNode =>
  col(id, 0, [box(`${id}-empty`, 0, 0, 0, 0, { width: "fill", height: "fill" }), line(`${id}-level`, 0, [icon(`${id}-icon`, glyph, 18, "$arc.foreground")], { width: "fill", height: level, justify: "center", padding: [0, 0, 10, 0], align: "end", fill: veil("$arc.surface", 0.92) })], { name: glyph, width: "fill", height: "fill", radius: 22, clip: true, ...GLASS });
const controlCenter = stage("arc-control-center", "Arc/ControlCenter", 360, 360, [
  at(col("arc-control-center-grid", 12, [
    line("arc-control-center-r1", 12, [tile("arc-control-center-focus", "moon", "No molestar", "Hasta las 18:00", true), tile("arc-control-center-sync", "refresh-cw", "Sincronizar", "Hace 2 min", false)], { width: "fill", height: 132 }),
    line("arc-control-center-r2", 12, [
      col("arc-control-center-dial", 8, [
        box("arc-control-center-ring", 0, 0, 92, 92, { layout: "horizontal", align: "center", justify: "center", radius: 999, fill: sweep("$arc.accent", 0.42, "rgba(255,255,255,0.35)"), children: [col("arc-control-center-ring-hole", 0, [medium("arc-control-center-min", "25", { fontSize: "$arc.text.size.xl", lineHeight: 1 }), small("arc-control-center-min-u", "min")], { width: 74, height: 74, align: "center", justify: "center", radius: 999, fill: veil("$arc.surface", 0.95) })] }),
        small("arc-control-center-dial-t", "Sesión de foco", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }),
      ], { width: "fill", height: "fill", align: "center", justify: "center", radius: 22, ...GLASS }),
      meter("arc-control-center-volume", "volume-2", 104), meter("arc-control-center-light", "sun", 66),
    ], { width: "fill", height: "fill" }),
  ], { width: 320, height: 320 }), 20, 20),
], { fill: SCENE, radius: "$arc.radius.panel" });

// Sheet Stack: dos hojas detrás, cada vez más pequeñas y apagadas, y la de delante con su asa.
const sheetStack = stage("arc-sheet-stack", "Arc/SheetStack", 360, 460, [
  box("arc-sheet-stack-back-2", 44, 60, 272, 400, { radius: "$arc.radius.panel", fill: "$arc.surface", opacity: 0.55 }),
  box("arc-sheet-stack-back-1", 30, 82, 300, 400, { radius: "$arc.radius.panel", fill: "$arc.surface", opacity: 0.8, shadow: SHADOW_RAISED }),
  at(col("arc-sheet-stack-front", 14, [
    line("arc-sheet-stack-grab", 0, [box("arc-sheet-stack-grabber", 0, 0, 36, 5, { radius: 999, fill: "$arc.border-strong" })], { width: "fill", justify: "center" }),
    line("arc-sheet-stack-head", 8, [icon("arc-sheet-stack-back", "chevron-left", 18, "$arc.text-secondary"), medium("arc-sheet-stack-title", "Dirección de envío", { width: "fill", fontSize: "$arc.text.size.base" }), icon("arc-sheet-stack-x", "x", 18, "$arc.text-muted")], { width: "fill" }),
    ...[["Calle Mayor 12, 3.º B", "Madrid · 28013", true], ["Avenida del Puerto 4", "Valencia · 46023", false]].map(([a, b, on], i) =>
      line(`arc-sheet-stack-addr-${i}`, 10, [icon(`arc-sheet-stack-addr-${i}-pin`, "map-pin", 16, on ? "$arc.accent" : "$arc.text-muted"), col(`arc-sheet-stack-addr-${i}-copy`, 0, [t(`arc-sheet-stack-addr-${i}-a`, String(a)), small(`arc-sheet-stack-addr-${i}-b`, String(b))], { width: "fill" }), ...(on ? [icon(`arc-sheet-stack-addr-${i}-ok`, "check", 16, "$arc.accent")] : [])], { width: "fill", padding: 12, radius: 14, ...(on ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }) })),
  ], { width: 330, height: 360, padding: [10, 18, 18, 18], radius: ["$arc.radius.panel", "$arc.radius.panel", 0, 0], fill: "$arc.surface", shadow: SHADOW_FLOATING }), 15, 106),
], { fill: lin(["rgba(11,11,11,0.55)", "rgba(11,11,11,0.75)"], 180), radius: "$arc.radius.panel" });

export const ARC_SPECIAL_GLASS = { dock, liquidTabBar, glassMenu, glassSegmented, glassCard, glassTabbar, controlCenter, sheetStack };
