import type { JavNode } from "../../model/types.ts";
import { icon, SHADOW_RESTING, t } from "./parts.ts";

/** Acciones de Arc: Button (4 variantes y 3 tamaños), botón de icono, Button Group, Split Button y Copy Button. */

type Variant = "primary" | "secondary" | "ghost" | "danger";

const VARIANTS: Record<Variant, { fill?: string; stroke?: string; ink: string }> = {
  primary: { fill: "$arc.foreground", stroke: "$arc.foreground", ink: "$arc.background" },
  secondary: { fill: "$arc.surface", stroke: "$arc.border", ink: "$arc.foreground" },
  ghost: { ink: "$arc.text-secondary" },
  danger: { fill: "$arc.surface", stroke: "$arc.border", ink: "$arc.danger" },
};

const SIZES = { sm: { height: 36, padding: "$arc.space.3" }, md: { height: 44, padding: "$arc.space.4" }, lg: { height: 50, padding: "$arc.space.5" } };

const title = (s: string) => s[0].toUpperCase() + s.slice(1);

function button(id: string, variant: Variant, text: string, size: keyof typeof SIZES = "md"): JavNode {
  const v = VARIANTS[variant];
  return {
    id,
    type: "frame",
    name: `Arc/Button/${title(variant)}${size === "md" ? "" : ` ${size}`}`,
    reusable: true,
    height: SIZES[size].height,
    layout: "horizontal",
    align: "center",
    justify: "center",
    gap: "$arc.space.2",
    padding: [0, SIZES[size].padding],
    radius: "$arc.radius.control",
    ...(v.fill ? { fill: v.fill } : {}),
    ...(v.stroke ? { stroke: { color: v.stroke, width: 1 } } : {}),
    children: [t(`${id}-label`, text, { fontWeight: "$arc.text.weight.medium", color: v.ink })],
  };
}

const iconButton: JavNode = {
  id: "arc-icon-button",
  type: "frame",
  name: "Arc/Button/Icon",
  reusable: true,
  width: 44,
  height: 44,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.control",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  children: [icon("arc-icon-button-icon", "plus", 16, "$arc.foreground")],
};

const segment = (id: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: "Segmento",
  height: 42,
  layout: "horizontal",
  align: "center",
  justify: "center",
  gap: "$arc.space.2",
  padding: [0, 14],
  ...extra,
  children,
});

/** Separador de 1px con 11px de margen arriba y abajo (`--bg-divider-inset`). */
const divider = (id: string): JavNode => ({ id, type: "frame", name: "Divisor", width: 1, height: 20, fill: "$arc.border" });

const buttonGroup: JavNode = {
  id: "arc-button-group",
  type: "frame",
  name: "Arc/ButtonGroup",
  reusable: true,
  layout: "horizontal",
  align: "center",
  radius: "$arc.radius.control",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  children: [
    segment("arc-button-group-like", [icon("arc-button-group-like-icon", "heart", 16, "$arc.foreground"), t("arc-button-group-like-label", "Me gusta", { fontWeight: "$arc.text.weight.medium" }), t("arc-button-group-like-count", "128", { fontWeight: "$arc.text.weight.medium", color: "$arc.text-secondary" })]),
    divider("arc-button-group-div-1"),
    segment("arc-button-group-share", [icon("arc-button-group-share-icon", "share", 16, "$arc.foreground"), t("arc-button-group-share-label", "Compartir", { fontWeight: "$arc.text.weight.medium" })]),
    divider("arc-button-group-div-2"),
    segment("arc-button-group-more", [icon("arc-button-group-more-icon", "ellipsis", 16, "$arc.text-secondary")], { width: 38, padding: 0 }),
  ],
};

const splitButton: JavNode = {
  id: "arc-split-button",
  type: "frame",
  name: "Arc/SplitButton",
  reusable: true,
  layout: "horizontal",
  align: "center",
  radius: "$arc.radius.control",
  fill: "$arc.foreground",
  stroke: { color: "$arc.foreground", width: 1 },
  children: [
    segment("arc-split-button-main", [t("arc-split-button-label", "Publicar", { fontWeight: "$arc.text.weight.medium", color: "$arc.background" })], { padding: [0, "$arc.space.4"] }),
    {
      id: "arc-split-button-trigger",
      type: "frame",
      name: "Más opciones",
      width: 38,
      height: 42,
      layout: "horizontal",
      align: "center",
      justify: "center",
      stroke: { color: "$arc.inverse-border", width: 1, sides: ["left"] },
      children: [icon("arc-split-button-chevron", "chevron-down", 16, "$arc.background")],
    },
  ],
};

const copyButton: JavNode = {
  id: "arc-copy-button",
  type: "frame",
  name: "Arc/CopyButton",
  reusable: true,
  height: 36,
  layout: "horizontal",
  align: "center",
  gap: "$arc.space.2",
  padding: [0, "$arc.space.3"],
  radius: "$arc.radius.control",
  fill: "$arc.surface",
  stroke: { color: "$arc.border", width: 1 },
  shadow: SHADOW_RESTING,
  children: [icon("arc-copy-button-icon", "copy", 16, "$arc.foreground"), t("arc-copy-button-label", "Copiar", { fontWeight: "$arc.text.weight.medium" })],
};

export const ARC_BUTTONS = {
  primary: button("arc-button", "primary", "Guardar cambios"),
  secondary: button("arc-button-secondary", "secondary", "Cancelar"),
  ghost: button("arc-button-ghost", "ghost", "Omitir"),
  danger: button("arc-button-danger", "danger", "Eliminar"),
  small: button("arc-button-sm", "primary", "Continuar", "sm"),
  large: button("arc-button-lg", "primary", "Empezar gratis", "lg"),
  icon: iconButton,
};

export const ARC_ACTIONS = { buttonGroup, splitButton, copyButton };
