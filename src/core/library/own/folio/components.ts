import type { ComponentPropDef, JavNode } from "../../../model/types.ts";
import { col, iconComponent, row, variant, variantSet } from "../parts.ts";
import { eyebrow, fh, ft } from "./tokens.ts";

/** Componentes de Folio (spec 033 · D13 · inventario 1–12). Iconos Phosphor Regular (`iconSet: "phosphor"`). */

// ── 2 · Iconos (componentes para los intercambios) ──────────────────────
export const FOLIO_ICONS: [id: string, name: string, icon: string][] = [
  ["fo-icon-arrow", "Folio/Icono/Flecha", "arrow-right"],
  ["fo-icon-bookmark", "Folio/Icono/Guardar", "bookmark-simple"],
  ["fo-icon-share", "Folio/Icono/Compartir", "share-network"],
  ["fo-icon-search", "Folio/Icono/Buscar", "magnifying-glass"],
  ["fo-icon-user", "Folio/Icono/Usuario", "user"],
  ["fo-icon-quote", "Folio/Icono/Cita", "quotes"],
];
export const ICONS: JavNode[] = FOLIO_ICONS.map(([id, name, icon]) => iconComponent(id, name, icon, "phosphor", 18, "$fo.ink"));

/** Icono suelto (no intercambiable) de Phosphor, con color propio. */
const glyph = (id: string, icon: string, size: number, color: string): JavNode => ({ id, type: "icon", name: "Icono", icon, iconSet: "phosphor", width: size, height: size, color });

/** Instancia (no intercambiable) de un componente de icono a otro tamaño; `color` cambia el del glifo con un override. */
const iconUse = (id: string, ref: string, size: number, color?: string): JavNode => ({
  id,
  type: "instance",
  name: "Icono",
  ref,
  width: size,
  height: size,
  ...(color ? { overrides: { [`${ref}-glyph`]: { color } } } : {}),
});

// ── 1 · Folio/Botón ─────────────────────────────────────────────────────
const BUTTON_PROPS: ComponentPropDef[] = [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Leer más" },
  { id: "conIcono", name: "Con icono", type: "boolean", default: true },
  { id: "icono", name: "Icono", type: "swap", default: "fo-icon-arrow", preferred: ["fo-icon-arrow", "fo-icon-bookmark", "fo-icon-share"] },
];
/**
 * El icono va en una caja («Caja del icono») que vincula `conIcono`; la instancia intercambiable, dentro, vincula
 * `icono`. Una instancia intercambiable no admite color propio (031 · D3): el icono es siempre `ink`, así que en el
 * primario (terracota) la caja es `surface` para que se lea; en secundario y enlace la caja no pinta.
 */
const BUTTON_TONES = {
  primario: { fill: "$fo.accent", label: "$fo.on-accent", box: "$fo.surface" },
  secundario: { fill: "$fo.surface", label: "$fo.ink", stroke: "$fo.ink" },
  enlace: { label: "$fo.accent" },
} as const;
const BUTTON_SIZES = { md: { h: 40, pad: 18, box: 24, icon: 16, font: "$fo.text.size.body" }, sm: { h: 32, pad: 14, box: 20, icon: 14, font: "$fo.text.size.sm" } } as const;
type ButtonTone = keyof typeof BUTTON_TONES;
type ButtonSize = keyof typeof BUTTON_SIZES;

function button(tone: ButtonTone, size: ButtonSize): JavNode {
  const id = `fo-button-${tone}-${size}`;
  const t: { fill?: string; label: string; box?: string; stroke?: string } = BUTTON_TONES[tone];
  const s = BUTTON_SIZES[size];
  const inset = (s.h - s.box) / 2;
  return variant(id, `Folio/Botón ${tone} ${size}`, { variante: tone, tamano: size }, {
    type: "frame",
    width: "hug",
    height: s.h,
    layout: "horizontal",
    align: "center",
    gap: tone === "primario" ? 12 : 8,
    padding: tone === "enlace" ? 0 : tone === "primario" ? [0, inset, 0, s.pad] : [0, s.pad],
    radius: "$fo.radius.md",
    ...(t.fill ? { fill: t.fill } : {}),
    ...(t.stroke ? { stroke: { color: t.stroke, width: 1 } } : {}),
    children: [
      ft(`${id}-label`, "Leer más", {
        name: "Etiqueta",
        fontSize: s.font,
        fontWeight: 500,
        lineHeight: 1,
        color: t.label,
        ...(tone === "enlace" ? { textDecoration: "underline" as const } : {}),
        bind: { text: "etiqueta" },
      }),
      row(`${id}-box`, [{ id: `${id}-icon`, type: "instance", name: "Icono", ref: "fo-icon-arrow", width: s.icon, height: s.icon, bind: { ref: "icono" } }], 0, {
        name: "Caja del icono",
        width: s.box,
        height: s.box,
        justify: "center",
        radius: "$fo.radius.sm",
        ...(t.box ? { fill: t.box } : {}),
        bind: { visible: "conIcono" },
      }),
    ],
  });
}
const TONES: ButtonTone[] = ["primario", "secundario", "enlace"];
const SIZES: ButtonSize[] = ["md", "sm"];
export const BUTTON_SET: JavNode = variantSet(
  "fo-button-set",
  "Folio/Botón",
  [
    { id: "variante", name: "Variante", values: TONES },
    { id: "tamano", name: "Tamaño", values: ["sm", "md"] },
  ],
  // primario-md primero: es la predeterminada.
  SIZES.flatMap((size) => TONES.map((tone) => button(tone, size))),
  BUTTON_PROPS,
);

// ── 3 · Folio/Etiqueta ──────────────────────────────────────────────────
type TagTone = "neutro" | "acento" | "oliva";
const TAG_TONES: Record<TagTone, { text: string; fill?: string; stroke?: string }> = {
  neutro: { text: "$fo.ink", stroke: "$fo.line" },
  acento: { text: "$fo.accent", fill: "$fo.accent-soft" },
  oliva: { text: "$fo.olive", stroke: "$fo.olive" },
};
const tag = (tone: TagTone): JavNode => {
  const id = `fo-tag-${tone}`;
  const t = TAG_TONES[tone];
  return variant(id, `Folio/Etiqueta ${tone}`, { tono: tone }, {
    type: "frame",
    width: "hug",
    height: "hug",
    layout: "horizontal",
    align: "center",
    padding: [4, 8],
    radius: "$fo.radius.sm",
    ...(t.fill ? { fill: t.fill } : {}),
    ...(t.stroke ? { stroke: { color: t.stroke, width: 1 } } : {}),
    children: [eyebrow(`${id}-text`, "Ensayo", { name: "Texto", lineHeight: 1.2, color: t.text, bind: { text: "texto" } })],
  });
};
export const TAG_SET: JavNode = variantSet("fo-tag-set", "Folio/Etiqueta", [{ id: "tono", name: "Tono", values: ["neutro", "acento", "oliva"] }], [tag("neutro"), tag("acento"), tag("oliva")], [
  { id: "texto", name: "Texto", type: "text", default: "Ensayo" },
]);

// ── 4 · Folio/Campo ─────────────────────────────────────────────────────
type FieldState = "normal" | "foco" | "error" | "desactivado";
const FIELD_STROKE: Record<FieldState, { color: string; width: number }> = {
  normal: { color: "$fo.line", width: 1 },
  foco: { color: "$fo.accent", width: 1.5 },
  error: { color: "$fo.danger", width: 1.5 },
  desactivado: { color: "$fo.line", width: 1 },
};
const field = (state: FieldState): JavNode => {
  const id = `fo-field-${state}`;
  return variant(id, `Folio/Campo ${state}`, { estado: state }, {
    type: "frame",
    width: 320,
    height: "hug",
    layout: "vertical",
    gap: 6,
    ...(state === "desactivado" ? { opacity: 0.5 } : {}),
    children: [
      ft(`${id}-label`, "Correo", { name: "Etiqueta", fontSize: "$fo.text.size.sm", fontWeight: 500, bind: { text: "etiqueta" } }),
      row(`${id}-box`, [ft(`${id}-placeholder`, "nombre@correo.com", { name: "Marcador", color: "$fo.muted" })], 0, {
        name: "Caja",
        width: "fill",
        height: 40,
        padding: [0, "$fo.space.3"],
        radius: "$fo.radius.md",
        fill: "$fo.surface",
        stroke: FIELD_STROKE[state],
      }),
      ft(`${id}-help`, "Te escribimos una vez al mes.", {
        name: "Ayuda",
        width: "fill",
        fontSize: "$fo.text.size.sm",
        color: state === "error" ? "$fo.danger" : "$fo.muted",
        bind: { text: "ayuda", visible: "mostrarAyuda" },
      }),
    ],
  });
};
export const FIELD_SET: JavNode = variantSet(
  "fo-field-set",
  "Folio/Campo",
  [{ id: "estado", name: "Estado", values: ["normal", "foco", "error", "desactivado"] }],
  [field("normal"), field("foco"), field("error"), field("desactivado")],
  [
    { id: "etiqueta", name: "Etiqueta", type: "text", default: "Correo" },
    { id: "ayuda", name: "Ayuda", type: "text", default: "Te escribimos una vez al mes." },
    { id: "mostrarAyuda", name: "Mostrar ayuda", type: "boolean", default: true },
  ],
);

// ── 5 · Folio/Aviso ─────────────────────────────────────────────────────
type NoticeTone = "info" | "exito" | "error";
const NOTICE_TONES: Record<NoticeTone, { icon: string; color: string; stroke: string }> = {
  info: { icon: "info", color: "$fo.accent", stroke: "$fo.line" },
  exito: { icon: "check-circle", color: "$fo.olive", stroke: "$fo.olive" },
  error: { icon: "warning-circle", color: "$fo.danger", stroke: "$fo.danger" },
};
const notice = (tone: NoticeTone): JavNode => {
  const id = `fo-notice-${tone}`;
  const t = NOTICE_TONES[tone];
  return variant(id, `Folio/Aviso ${tone}`, { tono: tone }, {
    type: "frame",
    width: 480,
    height: "hug",
    layout: "horizontal",
    align: "start",
    gap: 12,
    padding: ["$fo.space.3", "$fo.space.4"],
    radius: "$fo.radius.md",
    fill: "$fo.surface",
    stroke: { color: t.stroke, width: 1 },
    children: [
      glyph(`${id}-icon`, t.icon, 20, t.color),
      ft(`${id}-text`, "Guardamos este artículo en tu lista de lectura.", { name: "Mensaje", width: "fill", fontSize: "$fo.text.size.sm", bind: { text: "mensaje" } }),
    ],
  });
};
export const NOTICE_SET: JavNode = variantSet("fo-notice-set", "Folio/Aviso", [{ id: "tono", name: "Tono", values: ["info", "exito", "error"] }], [notice("info"), notice("exito"), notice("error")], [
  { id: "mensaje", name: "Mensaje", type: "text", default: "Guardamos este artículo en tu lista de lectura." },
]);

// ── 6 · Folio/Tarjeta de artículo ───────────────────────────────────────
/** 336 de ancho: tres caben en la demo (1104 útiles) con 48 entre ellas; imagen 3:2 (336 × 224). */
export const ARTICLE_CARD: JavNode = col(
  "fo-article-card",
  [
    { id: "fo-article-card-image", type: "rect", name: "Imagen", width: "fill", height: 224, radius: "$fo.radius.md", fill: "$fo.accent-soft", bind: { visible: "mostrarImagen" } },
    eyebrow("fo-article-card-category", "Ensayo", { name: "Categoría", bind: { text: "categoria" } }),
    fh("fo-article-card-title", "Lo que el papel recuerda", "$fo.text.size.h3", { name: "Título", width: "fill", bind: { text: "titulo" } }),
    ft("fo-article-card-excerpt", "Una visita a la última imprenta de tipos móviles de la ciudad, donde cada página se compone a mano.", {
      name: "Extracto",
      width: "fill",
      fontSize: "$fo.text.size.sm",
      lineHeight: "$fo.text.leading.relaxed",
      color: "$fo.muted",
      bind: { text: "extracto" },
    }),
  ],
  12,
  {
    name: "Folio/Tarjeta de artículo",
    reusable: true,
    width: 336,
    componentProps: [
      { id: "categoria", name: "Categoría", type: "text", default: "Ensayo" },
      { id: "titulo", name: "Título", type: "text", default: "Lo que el papel recuerda" },
      { id: "extracto", name: "Extracto", type: "text", default: "Una visita a la última imprenta de tipos móviles de la ciudad, donde cada página se compone a mano." },
      { id: "mostrarImagen", name: "Mostrar imagen", type: "boolean", default: true },
    ],
  },
);

// ── 7 · Folio/Cita destacada ────────────────────────────────────────────
export const PULL_QUOTE: JavNode = col(
  "fo-quote",
  [
    iconUse("fo-quote-mark", "fo-icon-quote", 32, "$fo.accent"),
    ft("fo-quote-text", "Leer despacio no es leer menos: es dejar que las frases terminen de llegar.", {
      name: "Cita",
      width: "fill",
      fontFamily: "$fo.font.display",
      fontSize: 28,
      fontWeight: 400,
      fontStyle: "italic",
      lineHeight: "$fo.text.leading.tight",
      letterSpacing: "$fo.text.tracking.title",
      bind: { text: "cita" },
    }),
    ft("fo-quote-author", "Lucía Marín, editora de Folio", { name: "Autor", fontSize: "$fo.text.size.sm", fontWeight: 500, color: "$fo.muted", bind: { text: "autor" } }),
  ],
  16,
  {
    name: "Folio/Cita destacada",
    reusable: true,
    width: 640,
    padding: [32, 0],
    stroke: { color: "$fo.line", width: 1, sides: ["top", "bottom"] },
    componentProps: [
      { id: "cita", name: "Cita", type: "text", default: "Leer despacio no es leer menos: es dejar que las frases terminen de llegar." },
      { id: "autor", name: "Autor", type: "text", default: "Lucía Marín, editora de Folio" },
    ],
  },
);

// ── 8 · Folio/Firma ─────────────────────────────────────────────────────
export const BYLINE: JavNode = row(
  "fo-byline",
  [
    // Avatar: círculo de 32 `olive` con iniciales `paper` (frame con radio de pastilla: una elipse no tiene hijos).
    row("fo-byline-avatar", [ft("fo-byline-initials", "LM", { name: "Iniciales", fontSize: "$fo.text.size.xs", fontWeight: 600, lineHeight: 1, color: "$fo.paper" })], 0, {
      name: "Avatar",
      width: 32,
      height: 32,
      justify: "center",
      radius: 999,
      fill: "$fo.olive",
    }),
    col(
      "fo-byline-text",
      [
        ft("fo-byline-name", "Lucía Marín", { name: "Nombre", fontSize: "$fo.text.size.sm", fontWeight: 600, lineHeight: 1.3, bind: { text: "nombre" } }),
        ft("fo-byline-date", "12 de marzo · 8 min de lectura", { name: "Fecha", fontSize: "$fo.text.size.xs", lineHeight: 1.3, color: "$fo.muted", bind: { text: "fecha" } }),
      ],
      2,
      { name: "Texto" },
    ),
  ],
  12,
  {
    name: "Folio/Firma",
    reusable: true,
    componentProps: [
      { id: "nombre", name: "Nombre", type: "text", default: "Lucía Marín" },
      { id: "fecha", name: "Fecha", type: "text", default: "12 de marzo · 8 min de lectura" },
    ],
  },
);

// ── 9 · Folio/Encabezado de sección ─────────────────────────────────────
export const SECTION_HEADING: JavNode = col(
  "fo-section-heading",
  [
    eyebrow("fo-sechead-eyebrow", "Antetítulo"),
    fh("fo-sechead-title", "Título de la sección", "$fo.text.size.h2", { name: "Título", width: "fill" }),
    ft("fo-sechead-description", "Una o dos frases que explican por qué importa esta sección.", { name: "Descripción", width: "fill", color: "$fo.muted", lineHeight: "$fo.text.leading.relaxed" }),
  ],
  10,
  { name: "Folio/Encabezado de sección", reusable: true, width: "fill" },
);

// ── 10 · Folio/Navegación ───────────────────────────────────────────────
const NAV_LINKS = ["Ensayos", "Entrevistas", "Archivo", "Sobre Folio"];
export const NAVIGATION: JavNode = row(
  "fo-nav",
  [
    fh("fo-nav-brand", "Folio", "$fo.text.size.h3", { name: "Marca", lineHeight: 1 }),
    row(
      "fo-nav-end",
      [
        row(
          "fo-nav-links",
          NAV_LINKS.map((label, i) => ft(`fo-nav-link-${i + 1}`, label, { name: label, fontSize: "$fo.text.size.sm", fontWeight: 500, lineHeight: 1 })),
          "$fo.space.5",
          { name: "Enlaces" },
        ),
        row("fo-nav-search", [iconUse("fo-nav-search-icon", "fo-icon-search", 18)], 0, {
          name: "Buscar",
          width: 40,
          height: 40,
          justify: "center",
          radius: "$fo.radius.md",
          stroke: { color: "$fo.line", width: 1 },
        }),
      ],
      32,
      { name: "Final" },
    ),
  ],
  24,
  {
    name: "Folio/Navegación",
    reusable: true,
    width: "fill",
    height: 72,
    justify: "between",
    stroke: { color: "$fo.line", width: 1, sides: ["bottom"] },
  },
);

// ── 11 · Folio/Suscripción ──────────────────────────────────────────────
export const SUBSCRIBE: JavNode = col(
  "fo-subscribe",
  [
    eyebrow("fo-subscribe-eyebrow", "Boletín"),
    fh("fo-subscribe-title", "Recibe Folio en tu correo", "$fo.text.size.h2", { name: "Título", width: "fill" }),
    ft("fo-subscribe-text", "Un número al mes, sin prisas: ensayos, entrevistas y una lectura recomendada.", { name: "Texto", width: "fill", color: "$fo.muted" }),
    row(
      "fo-subscribe-form",
      [
        { id: "fo-subscribe-field", type: "instance", name: "Campo", ref: "fo-field-normal", width: 360, propValues: { mostrarAyuda: false } },
        { id: "fo-subscribe-button", type: "instance", name: "Botón", ref: "fo-button-primario-md", propValues: { etiqueta: "Suscribirme", conIcono: false } },
      ],
      12,
      { name: "Formulario", align: "end" },
    ),
  ],
  12,
  { name: "Folio/Suscripción", reusable: true, width: 640, padding: 32, radius: "$fo.radius.lg", fill: "$fo.surface", stroke: { color: "$fo.line", width: 1 } },
);

// ── 12 · Folio/Paginación y Folio/Pie ───────────────────────────────────
const pageCell = (id: string, label: string, current = false): JavNode =>
  row(id, [ft(`${id}-label`, label, { name: "Número", fontSize: "$fo.text.size.sm", fontWeight: current ? 600 : 500, lineHeight: 1, color: current ? "$fo.paper" : "$fo.ink" })], 0, {
    name: `Página ${label}`,
    width: 40,
    height: 40,
    justify: "center",
    radius: "$fo.radius.md",
    ...(current ? { fill: "$fo.ink" } : {}),
  });
const pageStep = (id: string, label: string, icon: string, iconFirst: boolean): JavNode => {
  const parts = [glyph(`${id}-icon`, icon, 16, "$fo.ink"), ft(`${id}-label`, label, { name: "Etiqueta", fontSize: "$fo.text.size.sm", fontWeight: 500, lineHeight: 1 })];
  return row(id, iconFirst ? parts : parts.reverse(), 6, { name: label, height: 40, padding: [0, 12], radius: "$fo.radius.md", stroke: { color: "$fo.line", width: 1 } });
};
export const PAGINATION: JavNode = row(
  "fo-pagination",
  [
    pageStep("fo-pagination-prev", "Anterior", "caret-left", true),
    pageCell("fo-pagination-1", "1", true),
    pageCell("fo-pagination-2", "2"),
    pageCell("fo-pagination-3", "3"),
    pageCell("fo-pagination-gap", "…"),
    pageCell("fo-pagination-12", "12"),
    pageStep("fo-pagination-next", "Siguiente", "caret-right", false),
  ],
  4,
  { name: "Folio/Paginación", reusable: true },
);

export const FOOTER: JavNode = row(
  "fo-footer",
  [
    col(
      "fo-footer-brand",
      [
        fh("fo-footer-name", "Folio", "$fo.text.size.h3", { name: "Marca", lineHeight: 1 }),
        ft("fo-footer-tagline", "Revista independiente de ideas lentas.", { name: "Lema", fontSize: "$fo.text.size.sm", color: "$fo.muted" }),
      ],
      8,
      { name: "Marca" },
    ),
    ft("fo-footer-legal", "© 2026 Folio · Número 12", { name: "Legal", fontSize: "$fo.text.size.xs", color: "$fo.muted" }),
  ],
  24,
  { name: "Folio/Pie", reusable: true, width: "fill", justify: "between", align: "end", padding: [24, 0], stroke: { color: "$fo.line", width: 1, sides: ["top"] } },
);
