import type { JavNode } from "../../model/types.ts";
import { icon, label, SHADOW_RESTING, SHADOW_THUMB, t } from "./parts.ts";

/**
 * Controles de Arc: Checkbox, Switch, Radio Group, Radio Cards, Segmented Control, Slider, Chip Group,
 * Rating, Badge (5 tonos) y Avatar (3 tamaños).
 */

const small = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { fontSize: "$arc.text.size.xs", letterSpacing: 0, color: "$arc.text-muted", ...extra });

const checkbox = (id: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: `Arc/Checkbox/${on ? "On" : "Off"}`,
  reusable: true,
  layout: "horizontal",
  align: "start",
  children: [
    {
      id: `${id}-box`,
      type: "frame",
      name: "Caja",
      width: 44,
      height: 44,
      layout: "horizontal",
      align: "center",
      justify: "center",
      children: [
        {
          id: `${id}-visual`,
          type: "frame",
          name: "Marca",
          width: 18,
          height: 18,
          layout: "horizontal",
          align: "center",
          justify: "center",
          radius: 5,
          ...(on ? { fill: "$arc.control-on" } : { fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
          children: on ? [icon(`${id}-check`, "check", 14, "$arc.control-glyph")] : [],
        },
      ],
    },
    {
      id: `${id}-copy`,
      type: "frame",
      name: "Texto",
      layout: "vertical",
      gap: 2,
      padding: [12, 0, 0, 1],
      children: [label(`${id}-label`, on ? "Recibir resumen semanal" : "Avisos por correo"), small(`${id}-description`, "Puedes cambiarlo cuando quieras.")],
    },
  ],
});

const switchControl = (id: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: `Arc/Switch/${on ? "On" : "Off"}`,
  reusable: true,
  height: 44,
  layout: "horizontal",
  align: "center",
  gap: "$arc.space.3",
  children: [
    {
      id: `${id}-track`,
      type: "frame",
      name: "Pista",
      width: 42,
      height: 24,
      layout: "horizontal",
      align: "center",
      justify: on ? "end" : "start",
      padding: 3,
      radius: "$arc.radius.pill",
      fill: on ? "$arc.control-on" : "$arc.control-track",
      children: [{ id: `${id}-thumb`, type: "ellipse", name: "Thumb", width: 18, height: 18, fill: on ? "$arc.control-thumb-on" : "$arc.control-thumb", shadow: SHADOW_THUMB }],
    },
    t(`${id}-label`, on ? "Modo compacto" : "Sonidos"),
  ],
});

function radioOption(id: string, title: string, description: string, checked: boolean): JavNode {
  return {
    id,
    type: "frame",
    name: title,
    width: "fill",
    layout: "horizontal",
    align: "center",
    gap: "$arc.space.3",
    padding: "$arc.space.3",
    radius: "$arc.radius.control",
    ...(checked ? { fill: "$arc.control-on-tint", stroke: { color: "$arc.control-on", width: 1 } } : { stroke: { color: "$arc.border", width: 1 } }),
    children: [
      {
        id: `${id}-mark`,
        type: "frame",
        name: "Marca",
        width: 17,
        height: 17,
        layout: "horizontal",
        align: "center",
        justify: "center",
        radius: 999,
        ...(checked ? { fill: "$arc.control-on" } : { stroke: { color: "$arc.border-strong", width: 1 } }),
        children: checked ? [{ id: `${id}-dot`, type: "ellipse", name: "Punto", width: 7, height: 7, fill: "$arc.control-glyph" }] : [],
      },
      {
        id: `${id}-copy`,
        type: "frame",
        name: "Texto",
        width: "fill",
        layout: "vertical",
        gap: 2,
        children: [t(`${id}-title`, title, { fontWeight: "$arc.text.weight.medium", color: checked ? "$arc.foreground" : "$arc.text-secondary" }), small(`${id}-description`, description)],
      },
    ],
  };
}

const radioGroup: JavNode = {
  id: "arc-radio-group",
  type: "frame",
  name: "Arc/RadioGroup",
  reusable: true,
  width: 320,
  layout: "vertical",
  gap: "$arc.space.2",
  children: [
    label("arc-radio-group-legend", "Visibilidad"),
    radioOption("arc-radio-public", "Pública", "Cualquiera con el enlace puede verla.", true),
    radioOption("arc-radio-team", "Equipo", "Solo las personas de tu equipo.", false),
    radioOption("arc-radio-private", "Privada", "Solo tú.", false),
  ],
};

function radioCard(id: string, title: string, glyph: string, description: string, price: string, checked: boolean): JavNode {
  return {
    id,
    type: "frame",
    name: title,
    width: "fill",
    layout: "vertical",
    gap: 4,
    padding: [14, 16],
    radius: 20,
    ...(checked ? { fill: "$arc.control-on-tint", stroke: { color: "$arc.control-on", width: 1.5 } } : { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    children: [
      {
        id: `${id}-head`,
        type: "frame",
        width: "fill",
        layout: "horizontal",
        align: "center",
        gap: 8,
        children: [
          icon(`${id}-icon`, glyph, 18, checked ? "$arc.foreground" : "$arc.text-secondary"),
          t(`${id}-title`, title, { fontWeight: "$arc.text.weight.medium", width: "fill" }),
          {
            id: `${id}-indicator`,
            type: "frame",
            name: "Indicador",
            width: 18,
            height: 18,
            layout: "horizontal",
            align: "center",
            justify: "center",
            radius: 999,
            ...(checked ? { fill: "$arc.control-on" } : { stroke: { color: "$arc.border-strong", width: 1.5 } }),
            children: checked ? [{ id: `${id}-dot`, type: "ellipse", name: "Punto", width: 6, height: 6, fill: "$arc.control-glyph" }] : [],
          },
        ],
      },
      small(`${id}-description`, description, { color: "$arc.text-secondary", width: "fill" }),
      t(`${id}-meta`, price, { fontSize: "$arc.text.size.lg" }),
    ],
  };
}

const radioCards: JavNode = {
  id: "arc-radio-cards",
  type: "frame",
  name: "Arc/RadioCards",
  reusable: true,
  width: 440,
  layout: "horizontal",
  gap: 10,
  children: [
    radioCard("arc-radio-card-pro", "Pro", "zap", "Para equipos pequeños.", "12 €/mes", true),
    radioCard("arc-radio-card-team", "Empresa", "building-2", "SSO y permisos por rol.", "39 €/mes", false),
  ],
};

const segment = (id: string, text: string, selected: boolean): JavNode => ({
  id,
  type: "frame",
  name: text,
  height: 36,
  layout: "horizontal",
  align: "center",
  padding: [0, 12],
  radius: 14,
  ...(selected ? { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING } : {}),
  children: [t(`${id}-label`, text, { fontWeight: "$arc.text.weight.medium", color: selected ? "$arc.foreground" : "$arc.text-muted" })],
});

const segmentedControl: JavNode = {
  id: "arc-segmented",
  type: "frame",
  name: "Arc/SegmentedControl",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 2,
  padding: 3,
  radius: "$arc.radius.control",
  fill: "$arc.surface-muted",
  stroke: { color: "$arc.border", width: 1 },
  children: [segment("arc-segmented-day", "Día", false), segment("arc-segmented-week", "Semana", true), segment("arc-segmented-month", "Mes", false)],
};

const slider: JavNode = {
  id: "arc-slider",
  type: "frame",
  name: "Arc/Slider",
  reusable: true,
  width: 320,
  layout: "vertical",
  children: [
    {
      id: "arc-slider-header",
      type: "frame",
      width: "fill",
      layout: "horizontal",
      justify: "between",
      children: [label("arc-slider-label", "Volumen"), t("arc-slider-readout", "60 %", { color: "$arc.text-secondary" })],
    },
    {
      id: "arc-slider-control",
      type: "frame",
      name: "Control",
      width: "fill",
      height: 44,
      layout: "horizontal",
      align: "center",
      children: [
        { id: "arc-slider-fill", type: "frame", name: "Relleno", width: 168, height: 6, radius: [3, 0, 0, 3], fill: "$arc.control-fill" },
        { id: "arc-slider-thumb", type: "ellipse", name: "Thumb", width: 22, height: 22, fill: "$arc.control-thumb", shadow: SHADOW_THUMB },
        { id: "arc-slider-track", type: "frame", name: "Pista", width: "fill", height: 6, radius: [0, 3, 3, 0], fill: "$arc.control-track" },
      ],
    },
  ],
};

const chip = (id: string, text: string, selected: boolean): JavNode => ({
  id,
  type: "frame",
  name: `Chip · ${text}`,
  height: 36,
  layout: "horizontal",
  align: "center",
  gap: 4,
  padding: [0, 14, 0, selected ? 12 : 14],
  radius: "$arc.radius.pill",
  ...(selected ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
  children: [...(selected ? [icon(`${id}-check`, "check", 14, "$arc.accent-strong")] : []), t(`${id}-label`, text, { fontWeight: "$arc.text.weight.medium", color: selected ? "$arc.foreground" : "$arc.text-secondary" })],
});

const chipGroup: JavNode = {
  id: "arc-chip-group",
  type: "frame",
  name: "Arc/ChipGroup",
  reusable: true,
  width: 440,
  layout: "horizontal",
  wrap: true,
  gap: "$arc.space.2",
  children: [
    chip("arc-chip-design", "Diseño", true),
    chip("arc-chip-code", "Código", true),
    chip("arc-chip-research", "Investigación", false),
    chip("arc-chip-marketing", "Marketing", false),
    {
      id: "arc-chip-more",
      type: "frame",
      name: "Más",
      height: 36,
      layout: "horizontal",
      align: "center",
      padding: [0, 14],
      radius: "$arc.radius.pill",
      fill: "$arc.surface-muted",
      stroke: { color: "$arc.border", width: 1 },
      children: [t("arc-chip-more-label", "+3", { fontWeight: "$arc.text.weight.medium", color: "$arc.text-muted" })],
    },
  ],
};

// Lucide solo dibuja el contorno: la estrella llena es el carácter ★ con el color de relleno.
const star = (id: string, on: boolean): JavNode => t(id, "★", { fontSize: 26, lineHeight: 1, letterSpacing: 0, color: on ? "$arc.warning" : "$arc.border-strong", width: 32, textAlign: "center" });

const rating: JavNode = {
  id: "arc-rating",
  type: "frame",
  name: "Arc/Rating",
  reusable: true,
  layout: "vertical",
  gap: 6,
  children: [
    label("arc-rating-label", "Valora la experiencia"),
    {
      id: "arc-rating-row",
      type: "frame",
      layout: "horizontal",
      align: "center",
      gap: 8,
      children: [
        { id: "arc-rating-stars", type: "frame", name: "Estrellas", layout: "horizontal", gap: 2, children: [1, 2, 3, 4, 5].map((n) => star(`arc-rating-star-${n}`, n <= 4)) },
        t("arc-rating-value", "4 de 5", { color: "$arc.text-secondary" }),
      ],
    },
  ],
};

type Tone = "neutral" | "success" | "info" | "warning" | "danger";
const TONES: Record<Tone, { name: string; text: string; ink: string; fill: string; stroke: string }> = {
  neutral: { name: "Neutral", text: "Borrador", ink: "$arc.text-secondary", fill: "$arc.surface-muted", stroke: "$arc.border" },
  success: { name: "Success", text: "Activo", ink: "$arc.success", fill: "$arc.success-subtle", stroke: "$arc.success-border" },
  info: { name: "Info", text: "Nuevo", ink: "$arc.accent-strong", fill: "$arc.accent-subtle", stroke: "$arc.info-border" },
  warning: { name: "Warning", text: "Pendiente", ink: "$arc.warning", fill: "$arc.warning-subtle", stroke: "$arc.warning-border" },
  danger: { name: "Danger", text: "Vencido", ink: "$arc.danger", fill: "$arc.danger-subtle", stroke: "$arc.danger-border" },
};

const badge = (tone: Tone): JavNode => {
  const s = TONES[tone];
  const id = tone === "neutral" ? "arc-badge" : `arc-badge-${tone}`;
  return {
    id,
    type: "frame",
    name: `Arc/Badge/${s.name}`,
    reusable: true,
    height: 26,
    layout: "horizontal",
    align: "center",
    padding: [0, 10],
    radius: "$arc.radius.pill",
    fill: s.fill,
    stroke: { color: s.stroke, width: 1 },
    children: [t(`${id}-label`, s.text, { fontSize: "$arc.text.size.xs", fontWeight: "$arc.text.weight.medium", lineHeight: 1, letterSpacing: -0.12, color: s.ink })],
  };
};

const AVATAR_SIZES = { sm: { size: 28, text: 10 }, md: { size: 36, text: 12 }, lg: { size: 48, text: 14 } };

const avatar = (size: keyof typeof AVATAR_SIZES): JavNode => {
  const s = AVATAR_SIZES[size];
  const id = size === "md" ? "arc-avatar" : `arc-avatar-${size}`;
  return {
    id,
    type: "frame",
    name: `Arc/Avatar${size === "md" ? "" : ` ${size}`}`,
    reusable: true,
    width: s.size,
    height: s.size,
    layout: "horizontal",
    align: "center",
    justify: "center",
    radius: "$arc.radius.pill",
    fill: "$arc.surface-muted",
    stroke: { color: "$arc.border", width: 1 },
    clip: true,
    children: [t(`${id}-initials`, "JV", { fontSize: s.text, fontWeight: "$arc.text.weight.medium", letterSpacing: 0 })],
  };
};

export const ARC_TOGGLES = {
  checkboxOn: checkbox("arc-checkbox", true),
  checkboxOff: checkbox("arc-checkbox-off", false),
  switchOn: switchControl("arc-switch", true),
  switchOff: switchControl("arc-switch-off", false),
};

export const ARC_CHOICES = { radioGroup, radioCards, segmentedControl, slider, chipGroup, rating };

export const ARC_BADGES = (["neutral", "success", "info", "warning", "danger"] as const).map(badge);
export const ARC_AVATARS = (["sm", "md", "lg"] as const).map(avatar);
