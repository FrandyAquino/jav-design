import type { JavNode } from "../../../model/types.ts";
import { col, field, hint, icon, label, line, medium, SHADOW_RESTING, SHADOW_THUMB, shell, small, t } from "../parts.ts";
import { box, floating, iconBtn, listbox, mono, muted, option, pill, root } from "./kit.ts";

/**
 * Selectores de Arc: Combobox, Multi Select y Morph Select (abiertos), Billing Toggle, Elastic Slider,
 * Range Histogram Slider, Ruler Slider, Color Picker y Emoji Picker (Pro), todos en reposo.
 */

const openShell = (id: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => shell(id, children, { fill: "$arc.surface-muted", ...extra });

const combobox = field("arc-combobox", "Arc/Combobox", 320, [
  label("arc-combobox-label", "País"),
  openShell("arc-combobox-control", [icon("arc-combobox-search", "search"), t("arc-combobox-value", "Es", { width: "fill" }), icon("arc-combobox-chevron", "chevron-up")]),
  listbox("arc-combobox-list", [
    option("arc-combobox-o1", "España", { active: true, selected: true }),
    option("arc-combobox-o2", "Eslovaquia"),
    option("arc-combobox-o3", "Eslovenia"),
    option("arc-combobox-o4", "Estonia"),
  ]),
]);

const checkMark = (id: string, on: boolean): JavNode =>
  line(id, 0, on ? [icon(`${id}-i`, "check", 12, "$arc.control-glyph")] : [], { name: "Casilla", width: 16, height: 16, justify: "center", radius: 5, ...(on ? { fill: "$arc.control-on" } : { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }) });

const chipTag = (id: string, text: string): JavNode =>
  line(id, 2, [t(`${id}-t`, text, { fontSize: "$arc.text.size.xs", fontWeight: "$arc.text.weight.medium", letterSpacing: 0 }), icon(`${id}-x`, "x", 12)], { name: text, height: 26, padding: [0, 6, 0, 9], radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

const multiSelect = field("arc-multi-select", "Arc/MultiSelect", 340, [
  label("arc-multi-select-label", "Equipos"),
  openShell("arc-multi-select-control", [
    line("arc-multi-select-tags", 4, [chipTag("arc-multi-select-t1", "Diseño"), chipTag("arc-multi-select-t2", "Producto"), pill("arc-multi-select-more", "+1", "$arc.surface")], { width: "fill" }),
    icon("arc-multi-select-chevron", "chevron-up"),
  ], { padding: [0, "$arc.space.3", 0, 8] }),
  listbox("arc-multi-select-list", [
    option("arc-multi-select-o1", "Diseño", { active: true, lead: checkMark("arc-multi-select-o1-c", true), meta: "8" }),
    option("arc-multi-select-o2", "Producto", { lead: checkMark("arc-multi-select-o2-c", true), meta: "5" }),
    option("arc-multi-select-o3", "Ingeniería", { lead: checkMark("arc-multi-select-o3-c", true), meta: "14" }),
    option("arc-multi-select-o4", "Marketing", { lead: checkMark("arc-multi-select-o4-c", false), meta: "6" }),
  ]),
  hint("arc-multi-select-hint", "3 equipos seleccionados"),
]);

const dot = (id: string, color: string): JavNode => box(id, "Color", 8, 8, { radius: 999, fill: color });

const morphSelect = col(
  "arc-morph-select",
  2,
  [
    line("arc-morph-select-head", "$arc.space.2", [small("arc-morph-select-label", "Prioridad", { width: "fill" }), icon("arc-morph-select-chevron", "chevron-up", 14)], { width: "fill", height: 30, padding: [0, 10] }),
    option("arc-morph-select-o1", "Urgente", { lead: dot("arc-morph-select-o1-d", "$arc.danger") }),
    option("arc-morph-select-o2", "Alta", { lead: dot("arc-morph-select-o2-d", "$arc.warning") }),
    option("arc-morph-select-o3", "Media", { active: true, selected: true, lead: dot("arc-morph-select-o3-d", "$arc.accent") }),
    option("arc-morph-select-o4", "Baja", { lead: dot("arc-morph-select-o4-d", "$arc.text-muted") }),
  ],
  root("MorphSelect", { width: 240, padding: 5, ...floating(20) }),
);

const seg = (id: string, text: string, on: boolean, extra: JavNode[] = []): JavNode =>
  line(id, 6, [medium(`${id}-t`, text, { color: on ? "$arc.foreground" : "$arc.text-muted" }), ...extra], { name: text, height: 36, padding: [0, 14], radius: "$arc.radius.pill", ...(on ? { fill: "$arc.surface", shadow: SHADOW_RESTING, stroke: { color: "$arc.border", width: 1 } } : {}) });

const billingToggle = col(
  "arc-billing-toggle",
  "$arc.space.4",
  [
    line("arc-billing-toggle-switch", 2, [seg("arc-billing-toggle-month", "Mensual", false), seg("arc-billing-toggle-year", "Anual", true, [pill("arc-billing-toggle-save", "−20 %", "$arc.success-subtle", "$arc.success")])], { padding: 3, radius: "$arc.radius.pill", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
    line("arc-billing-toggle-price", 4, [
      t("arc-billing-toggle-amount", "96 €", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.3xl", fontWeight: "$arc.text.weight.medium", letterSpacing: "$arc.text.tracking.display", lineHeight: 1 }),
      col("arc-billing-toggle-per", 0, [small("arc-billing-toggle-per-t", "al año"), small("arc-billing-toggle-per-m", "8 € al mes", { color: "$arc.success" })]),
    ], { align: "end" }),
  ],
  root("BillingToggle", { align: "center" }),
);

/** Pista de slider en capas (`layout: none`): fondo, relleno y extras encima. */
const track = (id: string, w: number, from: number, to: number, extra: JavNode[] = []): JavNode => ({
  id,
  type: "frame",
  name: "Pista",
  width: w,
  height: 24,
  layout: "none",
  children: [box(`${id}-bg`, "Fondo", w, 6, { x: 0, y: 9, radius: 3, fill: "$arc.control-track" }), box(`${id}-fill`, "Relleno", to - from, 6, { x: from, y: 9, radius: 3, fill: "$arc.control-fill" }), ...extra],
});

const thumb = (id: string, x: number): JavNode => ({ id, type: "ellipse", name: "Thumb", x: x - 11, y: 1, width: 22, height: 22, fill: "$arc.control-thumb", shadow: SHADOW_THUMB });

const elasticSlider = col(
  "arc-elastic-slider",
  6,
  [
    line("arc-elastic-slider-head", 0, [label("arc-elastic-slider-label", "Opacidad")], { width: "fill" }),
    {
      id: "arc-elastic-slider-stage",
      type: "frame",
      name: "Control",
      width: 300,
      height: 64,
      layout: "none",
      children: [
        track("arc-elastic-slider-track", 300, 0, 216, [0, 75, 150, 225, 300].map((x, i) => box(`arc-elastic-slider-tick${i}`, "Detención", 2, 2, { x: Math.min(Math.max(x - 1, 2), 296), y: 11, radius: 1, fill: "$arc.control-thumb" })).concat(thumb("arc-elastic-slider-thumb", 216))),
        line("arc-elastic-slider-tag", 0, [mono("arc-elastic-slider-tag-t", "72 %", { fontSize: "$arc.text.size.xs", color: "$arc.background" })], { x: 192, y: 34, height: 24, padding: [0, 8], radius: 8, fill: "$arc.foreground", rotation: -4 }),
      ],
    },
  ],
  root("ElasticSlider", { width: 300 }),
);

// Posiciones del ejemplo: 24 barras de 10px con 3px de hueco; el rango cubre de la 5 a la 16.
const HIST = [6, 10, 14, 22, 30, 38, 44, 52, 48, 40, 34, 30, 36, 42, 34, 26, 20, 16, 12, 10, 8, 6, 5, 4];

const rangeHistogramSlider = col(
  "arc-range-histogram-slider",
  "$arc.space.2",
  [
    line("arc-range-histogram-slider-head", 0, [label("arc-range-histogram-slider-label", "Precio por noche"), box("arc-range-histogram-slider-sp", "Hueco", "fill", 1), t("arc-range-histogram-slider-value", "40 € – 160 €", { color: "$arc.text-secondary" })], { width: "fill" }),
    line("arc-range-histogram-slider-bars", 3, HIST.map((h, i) => box(`arc-range-histogram-slider-b${i}`, "Barra", 10, h, { radius: [3, 3, 0, 0], fill: i >= 5 && i <= 16 ? "$arc.control-fill" : "$arc.control-track" })), { align: "end", height: 56, padding: [0, 0, 0, 0] }),
    track("arc-range-histogram-slider-track", 309, 65, 221, [thumb("arc-range-histogram-slider-min", 65), thumb("arc-range-histogram-slider-max", 221)]),
    line("arc-range-histogram-slider-scale", 0, [small("arc-range-histogram-slider-lo", "0 €"), box("arc-range-histogram-slider-sp2", "Hueco", "fill", 1), small("arc-range-histogram-slider-hi", "300 € o más")], { width: "fill" }),
  ],
  root("RangeHistogramSlider", { width: 309 }),
);

const rulerSlider = col(
  "arc-ruler-slider",
  "$arc.space.3",
  [
    line("arc-ruler-slider-readout", 4, [t("arc-ruler-slider-value", "72", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.6 }), muted("arc-ruler-slider-unit", "kg")], { align: "end" }),
    {
      id: "arc-ruler-slider-tape",
      type: "frame",
      name: "Cinta",
      width: 300,
      height: 48,
      layout: "none",
      clip: true,
      children: [
        line("arc-ruler-slider-ticks", 10, Array.from({ length: 26 }, (_, i) => box(`arc-ruler-slider-k${i}`, "Marca", 1.5, i % 5 === 0 ? 24 : 12, { radius: 1, fill: i % 5 === 0 ? "$arc.text-secondary" : "$arc.border-strong" })), { x: 12, y: 6, height: 24, align: "start" }),
        box("arc-ruler-slider-needle", "Aguja", 2, 36, { x: 149.5, y: 0, radius: 1, fill: "$arc.accent" }),
        ...[65, 70, 75, 80].map((v, i) => small(`arc-ruler-slider-l${i}`, String(v), { x: 12 + (i + 1) * 57.5 - 11.25, y: 32, width: 24, textAlign: "center" })),
      ],
    },
  ],
  root("RulerSlider", { align: "center", width: 300, padding: [0, 0, 4, 0] }),
);

const gradient = (stops: string[], angle: number) => ({ type: "linear", angle, stops });
const layers = (...paints: object[]): string => paints as unknown as string;

const swatch = (id: string, color: string, on = false): JavNode => box(id, "Muestra", 22, 22, { radius: 999, fill: color, stroke: { color: on ? "$arc.foreground" : "$arc.border", width: on ? 2 : 1 } });

const colorPicker = col(
  "arc-color-picker",
  "$arc.space.2",
  [
    line("arc-color-picker-trigger", "$arc.space.2", [swatch("arc-color-picker-trigger-sw", "#7747FF"), mono("arc-color-picker-trigger-t", "#7747FF")], { height: 40, padding: [0, 12, 0, 9], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
    col("arc-color-picker-panel", "$arc.space.3", [
      {
        id: "arc-color-picker-area",
        type: "frame",
        name: "Saturación",
        width: "fill",
        height: 150,
        layout: "none",
        radius: 14,
        fill: layers(gradient(["rgba(0,0,0,0)", "#000000"], 180), gradient(["#FFFFFF", "#5B2BFF"], 90)),
        children: [{ id: "arc-color-picker-area-thumb", type: "ellipse", name: "Thumb", x: 170, y: 26, width: 16, height: 16, fill: "#7747FF", stroke: { color: "#FFFFFF", width: 2 }, shadow: SHADOW_THUMB }],
      },
      line("arc-color-picker-hue-row", "$arc.space.2", [
        iconBtn("arc-color-picker-eyedropper", "pipette", 32, "$arc.foreground", { fill: "$arc.surface-muted" }),
        {
          id: "arc-color-picker-hue",
          type: "frame",
          name: "Tono",
          width: "fill",
          height: 12,
          layout: "none",
          radius: 6,
          fill: gradient(["#FF0000", "#FFFF00", "#00FF00", "#00FFFF", "#0000FF", "#FF00FF", "#FF0000"], 90) as unknown as string,
          children: [{ id: "arc-color-picker-hue-thumb", type: "ellipse", name: "Thumb", x: 158, y: -3, width: 18, height: 18, fill: "#5B2BFF", stroke: { color: "#FFFFFF", width: 2 }, shadow: SHADOW_THUMB }],
        },
      ], { width: "fill" }),
      line("arc-color-picker-value", "$arc.space.2", [
        line("arc-color-picker-format", 4, [small("arc-color-picker-format-t", "HEX", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), icon("arc-color-picker-format-i", "chevrons-up-down", 12)], { height: 34, padding: [0, 10], radius: 12, fill: "$arc.surface-muted" }),
        line("arc-color-picker-hex", 0, [mono("arc-color-picker-hex-t", "#7747FF", { width: "fill" }), small("arc-color-picker-alpha", "100 %")], { width: "fill", height: 34, padding: [0, 10], radius: 12, stroke: { color: "$arc.border", width: 1 } }),
      ], { width: "fill" }),
      line("arc-color-picker-swatches", 6, [
        swatch("arc-color-picker-s1", "#7747FF", true),
        swatch("arc-color-picker-s2", "#0562EF"),
        swatch("arc-color-picker-s3", "#0DB879"),
        swatch("arc-color-picker-s4", "#F3AD20"),
        swatch("arc-color-picker-s5", "#F15F55"),
        swatch("arc-color-picker-s6", "#ED4E9D"),
        iconBtn("arc-color-picker-add", "plus", 22, "$arc.text-muted", { radius: 999, stroke: { color: "$arc.border", width: 1, style: "dashed" } }),
      ], { width: "fill" }),
      line("arc-color-picker-contrast", 6, [small("arc-color-picker-contrast-t", "Contraste con blanco", { width: "fill" }), small("arc-color-picker-contrast-v", "5,1:1", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), pill("arc-color-picker-contrast-aa", "AA", "$arc.success-subtle", "$arc.success")], { width: "fill", padding: ["$arc.space.2", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
    ], { width: 264, padding: "$arc.space.3", ...floating(20) }),
  ],
  root("ColorPicker"),
);

const EMOJI_ROWS = [
  ["👍", "🎉", "❤️", "😂", "🔥", "👀", "🙏", "✅"],
  ["😀", "😃", "😄", "😁", "😆", "🥹", "😅", "🤣"],
  ["🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩"],
  ["😘", "😋", "😛", "🤔", "🫡", "🤗", "😴", "😎"],
];

const emojiRow = (id: string, list: string[], active = -1): JavNode =>
  line(id, 0, list.map((e, i) => line(`${id}-${i}`, 0, [t(`${id}-${i}-t`, e, { fontSize: 20, letterSpacing: 0, lineHeight: 1 })], { name: e, width: 36, height: 36, justify: "center", radius: 10, ...(i === active ? { fill: "$arc.surface-muted" } : {}) })));

const emojiPicker = col(
  "arc-emoji-picker",
  "$arc.space.2",
  [
    shell("arc-emoji-picker-search", [icon("arc-emoji-picker-search-i", "search"), muted("arc-emoji-picker-search-t", "Buscar emoji", { width: "fill" }), t("arc-emoji-picker-tone", "✋", { letterSpacing: 0 })], { height: 38, radius: 14, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
    line("arc-emoji-picker-tabs", 0, ["clock", "smile", "cat", "pizza", "plane", "lightbulb", "heart", "flag"].map((g, i) => iconBtn(`arc-emoji-picker-tab${i}`, g, 36, i === 1 ? "$arc.foreground" : "$arc.text-muted", i === 1 ? { fill: "$arc.surface-muted", radius: 10 } : { radius: 10 })), { width: "fill", padding: [0, 0, 6, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } }),
    small("arc-emoji-picker-recent", "Usados recientemente", { fontWeight: "$arc.text.weight.medium" }),
    emojiRow("arc-emoji-picker-r0", EMOJI_ROWS[0]),
    small("arc-emoji-picker-faces", "Caras y emociones", { fontWeight: "$arc.text.weight.medium" }),
    col("arc-emoji-picker-grid", 0, EMOJI_ROWS.slice(1).map((r, i) => emojiRow(`arc-emoji-picker-r${i + 1}`, r, i === 0 ? 5 : -1))),
    line("arc-emoji-picker-preview", "$arc.space.2", [t("arc-emoji-picker-preview-e", "🥹", { fontSize: 24, letterSpacing: 0, lineHeight: 1 }), col("arc-emoji-picker-preview-copy", 0, [medium("arc-emoji-picker-preview-name", "Cara conteniendo las lágrimas"), mono("arc-emoji-picker-preview-code", ":holding_back_tears:", { fontSize: "$arc.text.size.xs", color: "$arc.text-muted" })], { width: "fill" })], { width: "fill", padding: ["$arc.space.2", 4, 0, 4], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  root("EmojiPicker", { width: 312, padding: "$arc.space.2", ...floating(22) }),
);

export const ARC_FORMS_PICKERS = { combobox, multiSelect, morphSelect, billingToggle, elasticSlider, rangeHistogramSlider, rulerSlider, colorPicker, emojiPicker };
