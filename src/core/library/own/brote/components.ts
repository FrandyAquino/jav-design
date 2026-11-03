import type { ComponentPropDef, JavNode } from "../../../model/types.ts";
import { col, iconComponent, row, variant, variantSet } from "../parts.ts";
import { bh, bt, SOFT_SHADOW } from "./tokens.ts";

/** Componentes de Brote (spec 033 · D13 · inventario 1–7). Iconos Lucide (sin `iconSet`). */

// ── Iconos (componentes para los intercambios) ──────────────────────────
export const BROTE_ICONS: [id: string, name: string, icon: string][] = [
  ["br-icon-arrow", "Brote/Icono/Flecha", "arrow-right"],
  ["br-icon-heart", "Brote/Icono/Corazón", "heart"],
  ["br-icon-sparkles", "Brote/Icono/Destellos", "sparkles"],
  ["br-icon-home", "Brote/Icono/Inicio", "house"],
  ["br-icon-calendar", "Brote/Icono/Calendario", "calendar"],
  ["br-icon-user", "Brote/Icono/Usuario", "user-round"],
  ["br-icon-check", "Brote/Icono/Hecho", "check"],
  ["br-icon-leaf", "Brote/Icono/Brote", "sprout"],
];
export const ICONS: JavNode[] = BROTE_ICONS.map(([id, name, icon]) => iconComponent(id, name, icon, undefined, 20, "$br.fg"));

/** Icono suelto (no intercambiable): para los que van sobre `primary` con `on-primary`. */
const glyph = (id: string, icon: string, size: number, color: string): JavNode => ({ id, type: "icon", name: "Icono", icon, width: size, height: size, color });

/** Instancia de un componente de icono a otro tamaño; `color` cambia el del glifo con un override. */
const iconUse = (id: string, ref: string, size: number, color?: string): JavNode => ({
  id,
  type: "instance",
  name: "Icono",
  ref,
  width: size,
  height: size,
  ...(color ? { overrides: { [`${ref}-glyph`]: { color } } } : {}),
});

// ── 1 · Brote/Botón ─────────────────────────────────────────────────────
const BUTTON_PROPS: ComponentPropDef[] = [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Empezar" },
  { id: "conIcono", name: "Con icono", type: "boolean", default: true },
  { id: "icono", name: "Icono", type: "swap", default: "br-icon-arrow", preferred: ["br-icon-arrow", "br-icon-heart", "br-icon-sparkles"] },
];
/**
 * Pastilla con la etiqueta y, a la derecha, el icono en una insignia redonda clara (`surface` o `primary-soft`):
 * el icono intercambiable no admite color propio (031 · D3) y así se lee igual en las tres variantes.
 */
const BUTTON_TONES = {
  primario: { fill: "$br.primary", label: "$br.on-primary", badge: "$br.surface" },
  suave: { fill: "$br.primary-soft", label: "$br.primary", badge: "$br.surface" },
  contorno: { label: "$br.primary", badge: "$br.primary-soft" },
} as const;
const BUTTON_SIZES = { md: { h: 44, badge: 32, icon: 18, pad: 14 }, lg: { h: 52, badge: 40, icon: 20, pad: 18 } } as const;
type ButtonTone = keyof typeof BUTTON_TONES;
type ButtonSize = keyof typeof BUTTON_SIZES;

function button(tone: ButtonTone, size: ButtonSize): JavNode {
  const id = `br-button-${tone}-${size}`;
  const t = BUTTON_TONES[tone];
  const s = BUTTON_SIZES[size];
  return variant(id, `Brote/Botón ${tone} ${size}`, { variante: tone, tamano: size }, {
    type: "frame",
    width: "hug",
    height: s.h,
    layout: "horizontal",
    align: "center",
    justify: "between",
    padding: (s.h - s.badge) / 2,
    radius: "$br.radius.pill",
    ...("fill" in t ? { fill: t.fill } : { stroke: { color: "$br.primary", width: 1.5 } }),
    children: [
      row(`${id}-content`, [bt(`${id}-label`, "Empezar", { name: "Etiqueta", fontWeight: 600, lineHeight: 1, color: t.label, bind: { text: "etiqueta" } })], 0, {
        name: "Contenido",
        padding: [0, s.pad],
      }),
      row(
        `${id}-badge`,
        [{ id: `${id}-icon`, type: "instance", name: "Icono", ref: "br-icon-arrow", width: s.icon, height: s.icon, bind: { ref: "icono" } }],
        0,
        { name: "Insignia", width: s.badge, height: s.badge, justify: "center", radius: "$br.radius.pill", fill: t.badge, bind: { visible: "conIcono" } },
      ),
    ],
  });
}
const TONES: ButtonTone[] = ["primario", "suave", "contorno"];
const SIZES: ButtonSize[] = ["md", "lg"];
export const BUTTON_SET: JavNode = variantSet(
  "br-button-set",
  "Brote/Botón",
  [
    { id: "variante", name: "Variante", values: TONES },
    { id: "tamano", name: "Tamaño", values: SIZES },
  ],
  // primario-md primero: es la predeterminada.
  SIZES.flatMap((size) => TONES.map((tone) => button(tone, size))),
  BUTTON_PROPS,
);

// ── 3 · Brote/Chip ──────────────────────────────────────────────────────
const chip = (selected: boolean): JavNode => {
  const id = `br-chip-${selected ? "si" : "no"}`;
  return variant(id, `Brote/Chip ${selected ? "seleccionado" : "normal"}`, { seleccionado: selected ? "si" : "no" }, {
    type: "frame",
    width: "hug",
    height: 40,
    layout: "horizontal",
    align: "center",
    gap: 6,
    padding: [0, 16],
    radius: "$br.radius.pill",
    ...(selected ? { fill: "$br.primary" } : { fill: "$br.surface", stroke: { color: "$br.line", width: 1.5 } }),
    children: [
      ...(selected ? [glyph(`${id}-check`, "check", 16, "$br.on-primary")] : []),
      bt(`${id}-text`, "Mañana", { name: "Texto", fontSize: "$br.text.size.sm", fontWeight: selected ? 600 : 500, lineHeight: 1, color: selected ? "$br.on-primary" : "$br.fg", bind: { text: "texto" } }),
    ],
  });
};
export const CHIP_SET: JavNode = variantSet("br-chip-set", "Brote/Chip", [{ id: "seleccionado", name: "Seleccionado", values: ["si", "no"] }], [chip(true), chip(false)], [
  { id: "texto", name: "Texto", type: "text", default: "Mañana" },
]);

// ── 4 · Brote/Casilla ───────────────────────────────────────────────────
const check = (checked: boolean): JavNode => {
  const id = `br-check-${checked ? "si" : "no"}`;
  return variant(id, `Brote/Casilla ${checked ? "marcada" : "sin marcar"}`, { marcada: checked ? "si" : "no" }, {
    type: "frame",
    width: "hug",
    height: 44,
    layout: "horizontal",
    align: "center",
    gap: 12,
    children: [
      row(`${id}-box`, checked ? [glyph(`${id}-tick`, "check", 16, "$br.on-primary")] : [], 0, {
        name: "Caja",
        width: 24,
        height: 24,
        justify: "center",
        radius: 8,
        ...(checked ? { fill: "$br.primary" } : { fill: "$br.surface", stroke: { color: "$br.muted", width: 1.5 } }),
      }),
      bt(`${id}-label`, "Beber agua", { name: "Etiqueta", fontWeight: 500, bind: { text: "etiqueta" } }),
    ],
  });
};
export const CHECK_SET: JavNode = variantSet("br-check-set", "Brote/Casilla", [{ id: "marcada", name: "Marcada", values: ["si", "no"] }], [check(true), check(false)], [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Beber agua" },
]);

// ── 5 · Brote/Paso ──────────────────────────────────────────────────────
type StepState = "hecho" | "actual" | "pendiente";
const step = (state: StepState): JavNode => {
  const id = `br-step-${state}`;
  const dot: JavNode =
    state === "hecho"
      ? row(`${id}-dot`, [glyph(`${id}-tick`, "check", 16, "$br.on-primary")], 0, { fill: "$br.primary" })
      : row(`${id}-dot`, [bt(`${id}-num`, state === "actual" ? "2" : "3", { name: "Número", fontSize: "$br.text.size.sm", fontWeight: 700, lineHeight: 1, color: state === "actual" ? "$br.primary" : "$br.muted" })], 0, {
          fill: state === "actual" ? "$br.primary-soft" : "$br.surface",
          stroke: { color: state === "actual" ? "$br.primary" : "$br.muted", width: state === "actual" ? 2 : 1.5 },
        });
  Object.assign(dot, { name: "Punto", width: 32, height: 32, justify: "center", radius: "$br.radius.pill" });
  return variant(id, `Brote/Paso ${state}`, { estado: state }, {
    type: "frame",
    width: 96,
    height: "hug",
    layout: "vertical",
    align: "center",
    gap: 8,
    children: [
      dot,
      bt(`${id}-label`, "Tu objetivo", {
        name: "Etiqueta",
        fontSize: "$br.text.size.xs",
        fontWeight: state === "actual" ? 600 : 500,
        textAlign: "center",
        color: state === "actual" ? "$br.fg" : "$br.muted",
        bind: { text: "etiqueta" },
      }),
    ],
  });
};
export const STEP_SET: JavNode = variantSet("br-step-set", "Brote/Paso", [{ id: "estado", name: "Estado", values: ["hecho", "actual", "pendiente"] }], [step("hecho"), step("actual"), step("pendiente")], [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Tu objetivo" },
]);

// ── 7 · Insignia ────────────────────────────────────────────────────────
export const BADGE: JavNode = row(
  "br-badge",
  [bt("br-badge-text", "Nuevo", { name: "Texto", fontSize: "$br.text.size.xs", fontWeight: 600, lineHeight: 1.3, color: "$br.on-peach", bind: { text: "texto" } })],
  0,
  { name: "Brote/Insignia", reusable: true, width: "hug", height: "hug", padding: [4, 10], radius: "$br.radius.pill", fill: "$br.peach", componentProps: [{ id: "texto", name: "Texto", type: "text", default: "Nuevo" }] },
);

// ── 6 · Brote/Tarjeta de hábito ─────────────────────────────────────────
export const HABIT_CARD: JavNode = row(
  "br-habit-card",
  [
    row("br-habit-card-ico", [iconUse("br-habit-card-leaf", "br-icon-leaf", 24)], 0, { name: "Icono", width: 48, height: 48, justify: "center", radius: "$br.radius.pill", fill: "$br.primary-soft" }),
    col(
      "br-habit-card-body",
      [
        bh("br-habit-card-title", "Caminar 20 min", "$br.text.size.h3", { name: "Título", width: "fill", bind: { text: "titulo" } }),
        row(
          "br-habit-card-meta",
          [
            { id: "br-habit-card-badge", type: "instance", name: "Insignia", ref: "br-badge", propValues: { texto: "En racha" }, bind: { visible: "mostrarInsignia" } },
            bt("br-habit-card-streak", "5 días", { name: "Racha", fontSize: "$br.text.size.sm", color: "$br.muted", bind: { text: "racha" } }),
          ],
          8,
        ),
      ],
      4,
      { name: "Texto", width: "fill" },
    ),
    row("br-habit-card-done", [iconUse("br-habit-card-done-ico", "br-icon-check", 20)], 0, {
      name: "Marcar hecho",
      width: 44,
      height: 44,
      justify: "center",
      radius: "$br.radius.pill",
      stroke: { color: "$br.muted", width: 1.5 },
    }),
  ],
  16,
  {
    name: "Brote/Tarjeta de hábito",
    reusable: true,
    width: 342,
    height: "hug",
    padding: 20,
    radius: "$br.radius.lg",
    fill: "$br.surface",
    shadow: SOFT_SHADOW,
    componentProps: [
      { id: "titulo", name: "Título", type: "text", default: "Caminar 20 min" },
      { id: "racha", name: "Racha", type: "text", default: "5 días" },
      { id: "mostrarInsignia", name: "Mostrar insignia", type: "boolean", default: true },
    ],
  },
);

// ── 7 · Progreso, Campo, Saludo, Estado vacío, Barra inferior ───────────
export const PROGRESS: JavNode = col(
  "br-progress",
  [
    row(
      "br-progress-head",
      [
        bt("br-progress-caption", "Tu progreso de hoy", { name: "Leyenda", fontSize: "$br.text.size.sm", color: "$br.muted" }),
        bt("br-progress-label", "3 de 5", { name: "Etiqueta", fontSize: "$br.text.size.sm", fontWeight: 600, bind: { text: "etiqueta" } }),
      ],
      8,
      { width: "fill", justify: "between", name: "Cabecera" },
    ),
    row("br-progress-track", [{ id: "br-progress-bar", type: "frame", name: "Relleno", width: 205, height: "fill", radius: "$br.radius.pill", fill: "$br.primary" }], 0, {
      name: "Pista",
      width: "fill",
      height: 8,
      radius: "$br.radius.pill",
      fill: "$br.primary-soft",
      clip: true,
    }),
  ],
  8,
  { name: "Brote/Progreso", reusable: true, width: 342, componentProps: [{ id: "etiqueta", name: "Etiqueta", type: "text", default: "3 de 5" }] },
);

export const FIELD: JavNode = col(
  "br-field",
  [
    bt("br-field-label", "Tu nombre", { name: "Etiqueta", fontSize: "$br.text.size.sm", fontWeight: 600, bind: { text: "etiqueta" } }),
    row("br-field-box", [bt("br-field-placeholder", "Escribe aquí", { name: "Marcador", color: "$br.muted", bind: { text: "marcador" } })], 0, {
      name: "Caja",
      width: "fill",
      height: 48,
      padding: [0, 20],
      radius: "$br.radius.pill",
      fill: "$br.surface",
      stroke: { color: "$br.muted", width: 1 },
    }),
  ],
  6,
  {
    name: "Brote/Campo",
    reusable: true,
    width: 342,
    componentProps: [
      { id: "etiqueta", name: "Etiqueta", type: "text", default: "Tu nombre" },
      { id: "marcador", name: "Marcador", type: "text", default: "Escribe aquí" },
    ],
  },
);

export const GREETING: JavNode = row(
  "br-greeting",
  [
    row("br-greeting-avatar", [bh("br-greeting-initial", "A", "$br.text.size.body", { name: "Inicial", lineHeight: 1, color: "$br.on-peach" })], 0, {
      name: "Avatar",
      width: 40,
      height: 40,
      justify: "center",
      radius: "$br.radius.pill",
      fill: "$br.peach",
    }),
    col(
      "br-greeting-text",
      [
        bh("br-greeting-title", "Hola, Ana", "$br.text.size.h3", { name: "Saludo", bind: { text: "saludo" } }),
        bt("br-greeting-subtitle", "Vamos a por un buen día", { name: "Subtítulo", fontSize: "$br.text.size.sm", color: "$br.muted", bind: { text: "subtitulo" } }),
      ],
      2,
      { name: "Texto" },
    ),
  ],
  12,
  {
    name: "Brote/Saludo",
    reusable: true,
    componentProps: [
      { id: "saludo", name: "Saludo", type: "text", default: "Hola, Ana" },
      { id: "subtitulo", name: "Subtítulo", type: "text", default: "Vamos a por un buen día" },
    ],
  },
);

export const EMPTY_STATE: JavNode = col(
  "br-empty",
  [
    row("br-empty-ico", [iconUse("br-empty-glyph", "br-icon-sparkles", 32)], 0, { name: "Icono", width: 64, height: 64, justify: "center", radius: "$br.radius.pill", fill: "$br.primary-soft" }),
    bh("br-empty-title", "Aún no hay hábitos", "$br.text.size.h3", { name: "Título", textAlign: "center", bind: { text: "titulo" } }),
    bt("br-empty-text", "Empieza con uno pequeño: beber agua también cuenta.", { name: "Texto", width: "fill", textAlign: "center", fontSize: "$br.text.size.sm", color: "$br.muted", bind: { text: "texto" } }),
    { id: "br-empty-action", type: "instance", name: "Botón", ref: "br-button-suave-md", propValues: { etiqueta: "Crear mi primer hábito", icono: "br-icon-sparkles" } },
  ],
  12,
  {
    name: "Brote/Estado vacío",
    reusable: true,
    width: 342,
    align: "center",
    padding: [32, 24],
    radius: "$br.radius.lg",
    fill: "$br.surface",
    componentProps: [
      { id: "titulo", name: "Título", type: "text", default: "Aún no hay hábitos" },
      { id: "texto", name: "Texto", type: "text", default: "Empieza con uno pequeño: beber agua también cuenta." },
    ],
  },
);

const TABS: [key: string, label: string, icon: string][] = [
  ["hoy", "Hoy", "br-icon-home"],
  ["plan", "Plan", "br-icon-calendar"],
  ["animo", "Ánimo", "br-icon-heart"],
  ["perfil", "Perfil", "br-icon-user"],
];
export const TAB_BAR: JavNode = row(
  "br-tabbar",
  TABS.map(([key, label, icon], i) =>
    col(
      `br-tabbar-${key}`,
      [
        iconUse(`br-tabbar-${key}-ico`, icon, 24, i === 0 ? "$br.primary" : "$br.muted"),
        bt(`br-tabbar-${key}-label`, label, { name: "Etiqueta", fontSize: "$br.text.size.xs", fontWeight: i === 0 ? 600 : 500, lineHeight: 1, color: i === 0 ? "$br.primary" : "$br.muted" }),
      ],
      4,
      { name: label, width: 72, height: 52, align: "center", justify: "center" },
    ),
  ),
  0,
  {
    name: "Brote/Barra inferior",
    reusable: true,
    width: 390,
    height: 72,
    justify: "around",
    padding: [10, 8],
    fill: "$br.surface",
    stroke: { color: "$br.line", width: 1, sides: ["top"] },
  },
);

// ── Encabezado de sección ──────────────────────────────────────────────
export const SECTION_HEADING: JavNode = col(
  "br-section-heading",
  [
    bt("br-sechead-eyebrow", "Antetítulo", { name: "Antetítulo", fontSize: "$br.text.size.xs", fontWeight: 600, color: "$br.primary" }),
    bh("br-sechead-title", "Título de la sección", "$br.text.size.h2", { name: "Título", width: "fill", fontWeight: 800, lineHeight: "$br.text.leading.tight", letterSpacing: "$br.text.tracking.display" }),
    bt("br-sechead-description", "Una o dos frases cercanas que cuentan para qué sirve esta sección.", { name: "Descripción", width: "fill", color: "$br.muted" }),
  ],
  8,
  { name: "Brote/Encabezado de sección", reusable: true, width: "fill" },
);
