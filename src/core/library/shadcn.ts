import type { JavNode, ThemeAxis, Variable } from "../model/types.ts";
import { MODE_THEMES } from "./starter.ts";

/** Claro y Oscuro de shadcn/ui (`:root` y `.dark` del tema neutral). */
export const SHADCN_THEMES: ThemeAxis[] = MODE_THEMES;

/**
 * Kit inspirado en shadcn/ui (tema neutral; Oscuro con los valores de `.dark` pasados de oklch a hex). Los nombres de variables siguen
 * los de shadcn para que el export a Tailwind genere `bg-primary`, `text-muted-foreground`…
 */
export const SHADCN_VARIABLES: Record<string, Variable> = {
  background: { type: "color", value: "#FFFFFF", axis: "modo", values: { oscuro: "#0A0A0A" } },
  foreground: { type: "color", value: "#0A0A0A", axis: "modo", values: { oscuro: "#FAFAFA" } },
  card: { type: "color", value: "#FFFFFF", axis: "modo", values: { oscuro: "#171717" } },
  "card-foreground": { type: "color", value: "#0A0A0A", axis: "modo", values: { oscuro: "#FAFAFA" } },
  primary: { type: "color", value: "#171717", axis: "modo", values: { oscuro: "#E5E5E5" } },
  "primary-foreground": { type: "color", value: "#FAFAFA", axis: "modo", values: { oscuro: "#171717" } },
  secondary: { type: "color", value: "#F5F5F5", axis: "modo", values: { oscuro: "#262626" } },
  "secondary-foreground": { type: "color", value: "#171717", axis: "modo", values: { oscuro: "#FAFAFA" } },
  muted: { type: "color", value: "#F5F5F5", axis: "modo", values: { oscuro: "#262626" } },
  "muted-foreground": { type: "color", value: "#737373", axis: "modo", values: { oscuro: "#A1A1A1" } },
  accent: { type: "color", value: "#F5F5F5", axis: "modo", values: { oscuro: "#262626" } },
  "accent-foreground": { type: "color", value: "#171717", axis: "modo", values: { oscuro: "#FAFAFA" } },
  destructive: { type: "color", value: "#E7000B", axis: "modo", values: { oscuro: "#FF6467" } },
  border: { type: "color", value: "#E5E5E5", axis: "modo", values: { oscuro: "rgba(255,255,255,0.1)" } },
  input: { type: "color", value: "#E5E5E5", axis: "modo", values: { oscuro: "rgba(255,255,255,0.15)" } },
  ring: { type: "color", value: "#A1A1A1", axis: "modo", values: { oscuro: "#737373" } },
  "radius.sm": { type: "number", value: 6 },
  "radius.md": { type: "number", value: 8 },
  "radius.lg": { type: "number", value: 10 },
  "radius.xl": { type: "number", value: 14 },
  // Escala tipográfica de Tailwind: el export genera `text-h2`, `font-semibold`…
  "text.size.h1": { type: "number", value: 36 },
  "text.size.h2": { type: "number", value: 30 },
  "text.size.h3": { type: "number", value: 24 },
  "text.size.h4": { type: "number", value: 20 },
  "text.size.lg": { type: "number", value: 18 },
  "text.size.base": { type: "number", value: 16 },
  "text.size.sm": { type: "number", value: 14 },
  "text.size.xs": { type: "number", value: 12 },
  "text.weight.normal": { type: "number", value: 400 },
  "text.weight.medium": { type: "number", value: 500 },
  "text.weight.semibold": { type: "number", value: 600 },
  "text.weight.bold": { type: "number", value: 700 },
  "text.weight.extrabold": { type: "number", value: 800 },
  // Interlineado: los mismos valores que `--leading-*` de Tailwind (`leading-none` es 1).
  "text.leading.none": { type: "number", value: 1 },
  "text.leading.tight": { type: "number", value: 1.25 },
  "text.leading.snug": { type: "number", value: 1.375 },
  "text.leading.normal": { type: "number", value: 1.5 },
  "text.leading.relaxed": { type: "number", value: 1.625 },
  "text.leading.loose": { type: "number", value: 2 },
  // Espaciado en px: `tracking-tight` de Tailwind (-0.025em) para cada título. Con nombres propios
  // (`tracking-h2`) para no pisar la escala en em de Tailwind (`--tracking-tight`) del proyecto.
  "text.tracking.h1": { type: "number", value: -0.9 },
  "text.tracking.h2": { type: "number", value: -0.75 },
  "text.tracking.h3": { type: "number", value: -0.6 },
  "text.tracking.h4": { type: "number", value: -0.5 },
  "text.tracking.normal": { type: "number", value: 0 },
};

const SHADOW_XS = { x: 0, y: 1, blur: 2, color: "rgba(0,0,0,0.05)" };
const SHADOW_SM = { x: 0, y: 1, blur: 3, color: "rgba(0,0,0,0.1)" };

const t = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "text",
  name: text.slice(0, 24),
  text,
  fontSize: "$text.size.sm",
  color: "$foreground",
  lineHeight: 1.43,
  ...extra,
});

const section = (id: string, title: string, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: title,
  width: "fill",
  layout: "vertical",
  gap: 12,
  children: [t(`${id}-t`, title, { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", color: "$muted-foreground" }), ...children],
});

const row = (id: string, children: JavNode[]): JavNode => ({ id, type: "frame", layout: "horizontal", align: "center", gap: 12, wrap: true, width: "fill", children });

function button(id: string, name: string, label: string, style: Partial<JavNode>, labelColor: string): JavNode {
  return {
    id,
    type: "frame",
    name: `shadcn/Button/${name}`,
    reusable: true,
    height: 36,
    layout: "horizontal",
    align: "center",
    justify: "center",
    gap: 8,
    padding: [8, 16],
    radius: "$radius.md",
    ...style,
    children: [t(`${id}-label`, label, { fontWeight: "$text.weight.medium", color: labelColor })],
  };
}

function badge(id: string, name: string, label: string, style: Partial<JavNode>, color: string): JavNode {
  return {
    id,
    type: "frame",
    name: `shadcn/Badge/${name}`,
    reusable: true,
    layout: "horizontal",
    align: "center",
    padding: [2, 8],
    radius: "$radius.md",
    ...style,
    children: [t(`${id}-label`, label, { fontSize: "$text.size.xs", fontWeight: "$text.weight.medium", lineHeight: 1.33, color })],
  };
}

const input: JavNode = {
  id: "sh-input",
  type: "frame",
  name: "shadcn/Input",
  reusable: true,
  width: 280,
  height: 36,
  layout: "horizontal",
  align: "center",
  padding: [4, 12],
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  children: [t("sh-input-value", "nombre@jav.studio", { color: "$muted-foreground" })],
};

const field: JavNode = {
  id: "sh-field",
  type: "frame",
  name: "shadcn/Field",
  reusable: true,
  width: 280,
  layout: "vertical",
  gap: 8,
  children: [
    t("sh-field-label", "Email", { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }),
    { id: "sh-field-input", type: "instance", ref: "sh-input", width: "fill" },
  ],
};

const textarea: JavNode = {
  id: "sh-textarea",
  type: "frame",
  name: "shadcn/Textarea",
  reusable: true,
  width: 280,
  height: 64,
  layout: "vertical",
  padding: [8, 12],
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  children: [t("sh-textarea-value", "Escribe tu mensaje aquí.", { color: "$muted-foreground", width: "fill" })],
};

const select: JavNode = {
  id: "sh-select",
  type: "frame",
  name: "shadcn/Select",
  reusable: true,
  width: 180,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "between",
  gap: 8,
  padding: [8, 12],
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  children: [
    t("sh-select-value", "Elige una opción", { color: "$muted-foreground" }),
    { id: "sh-select-icon", type: "icon", icon: "chevron-down", width: 16, height: 16, color: "$muted-foreground", opacity: 0.5 },
  ],
};

const checkbox = (id: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: `shadcn/Checkbox/${on ? "On" : "Off"}`,
  reusable: true,
  width: 16,
  height: 16,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 4,
  ...(on ? { fill: "$primary" } : { fill: "$background", stroke: { color: "$input", width: 1 }, shadow: SHADOW_XS }),
  children: on ? [{ id: `${id}-check`, type: "icon", icon: "check", width: 14, height: 14, color: "$primary-foreground" }] : [],
});

const switchControl = (id: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: `shadcn/Switch/${on ? "On" : "Off"}`,
  reusable: true,
  width: 32,
  height: 18,
  layout: "horizontal",
  align: "center",
  justify: on ? "end" : "start",
  padding: 1,
  radius: 999,
  fill: on ? "$primary" : "$input",
  children: [{ id: `${id}-thumb`, type: "ellipse", name: "Thumb", width: 16, height: 16, fill: on ? "$primary-foreground" : "$background" }],
});

const avatar: JavNode = {
  id: "sh-avatar",
  type: "frame",
  name: "shadcn/Avatar",
  reusable: true,
  width: 32,
  height: 32,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 999,
  fill: "$muted",
  clip: true,
  children: [t("sh-avatar-initials", "JV", { fontSize: 13, fontWeight: "$text.weight.medium" })],
};

const progress: JavNode = {
  id: "sh-progress",
  type: "frame",
  name: "shadcn/Progress",
  reusable: true,
  width: 280,
  height: 8,
  layout: "horizontal",
  radius: 999,
  fill: "rgba(23,23,23,0.2)",
  clip: true,
  children: [{ id: "sh-progress-bar", type: "frame", name: "Indicador", width: 168, height: "fill", fill: "$primary", radius: 999 }],
};

const separator: JavNode = {
  id: "sh-separator",
  type: "frame",
  name: "shadcn/Separator",
  reusable: true,
  width: 280,
  height: 1,
  fill: "$border",
};

const alert: JavNode = {
  id: "sh-alert",
  type: "frame",
  name: "shadcn/Alert",
  reusable: true,
  width: 420,
  layout: "horizontal",
  align: "start",
  gap: 12,
  padding: [12, 16],
  radius: "$radius.lg",
  fill: "$card",
  stroke: { color: "$border", width: 1 },
  children: [
    { id: "sh-alert-icon", type: "icon", icon: "circle-alert", width: 16, height: 16, color: "$foreground" },
    {
      id: "sh-alert-body",
      type: "frame",
      width: "fill",
      layout: "vertical",
      gap: 2,
      children: [
        t("sh-alert-title", "Cambios guardados", { fontWeight: "$text.weight.medium" }),
        t("sh-alert-description", "Tus agentes ya pueden usar la nueva versión del kit.", { color: "$muted-foreground", width: "fill" }),
      ],
    },
  ],
};

const tabs: JavNode = {
  id: "sh-tabs",
  type: "frame",
  name: "shadcn/Tabs",
  reusable: true,
  height: 36,
  layout: "horizontal",
  align: "center",
  padding: 3,
  radius: "$radius.lg",
  fill: "$muted",
  children: [
    {
      id: "sh-tabs-active",
      type: "frame",
      name: "Tab activa",
      height: "fill",
      layout: "horizontal",
      align: "center",
      padding: [4, 12],
      radius: "$radius.md",
      fill: "$background",
      shadow: SHADOW_SM,
      children: [t("sh-tabs-active-label", "Cuenta", { fontWeight: "$text.weight.medium" })],
    },
    {
      id: "sh-tabs-inactive",
      type: "frame",
      name: "Tab",
      height: "fill",
      layout: "horizontal",
      align: "center",
      padding: [4, 12],
      children: [t("sh-tabs-inactive-label", "Contraseña", { fontWeight: "$text.weight.medium", color: "$muted-foreground" })],
    },
  ],
};

const card: JavNode = {
  id: "sh-card",
  type: "frame",
  name: "shadcn/Card",
  reusable: true,
  width: 360,
  layout: "vertical",
  gap: 24,
  padding: [24, 0],
  radius: "$radius.xl",
  fill: "$card",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_SM,
  children: [
    {
      id: "sh-card-header",
      type: "frame",
      name: "CardHeader",
      width: "fill",
      layout: "vertical",
      gap: 6,
      padding: [0, 24],
      children: [
        t("sh-card-title", "Proyecto Jav", { fontWeight: "$text.weight.semibold", lineHeight: "$text.leading.none" }),
        t("sh-card-description", "Despliega tu nuevo diseño en un clic.", { color: "$muted-foreground", width: "fill" }),
      ],
    },
    {
      id: "sh-card-content",
      type: "frame",
      name: "CardContent",
      width: "fill",
      layout: "vertical",
      gap: 16,
      padding: [0, 24],
      children: [{ id: "sh-card-field", type: "instance", ref: "sh-field", width: "fill", overrides: { "sh-field-label": { text: "Nombre" } } }],
    },
    {
      id: "sh-card-footer",
      type: "frame",
      name: "CardFooter",
      width: "fill",
      layout: "horizontal",
      justify: "between",
      padding: [0, 24],
      children: [
        { id: "sh-card-cancel", type: "instance", ref: "sh-button-outline", overrides: { "sh-button-outline-label": { text: "Cancelar" } } },
        { id: "sh-card-ok", type: "instance", ref: "sh-button", overrides: { "sh-button-label": { text: "Desplegar" } } },
      ],
    },
  ],
};

const sectionHeading: JavNode = {
  id: "sh-section-heading",
  type: "frame",
  name: "shadcn/SectionHeading",
  reusable: true,
  width: "fill",
  layout: "vertical",
  gap: 12,
  align: "start",
  children: [
    t("sh-section-heading-eyebrow", "Antetítulo", {
      fontSize: "$text.size.sm",
      fontWeight: "$text.weight.medium",
      color: "$muted-foreground",
    }),
    t("sh-section-heading-title", "Título de la sección", {
      fontSize: "$text.size.h2",
      fontWeight: "$text.weight.semibold",
      color: "$foreground",
      letterSpacing: "$text.tracking.h2",
      lineHeight: 1.2,
      width: "fill",
    }),
    t("sh-section-heading-description", "Una o dos frases que explican por qué importa esta sección.", {
      fontSize: "$text.size.base",
      color: "$muted-foreground",
      lineHeight: "$text.leading.normal",
      width: "fill",
    }),
  ],
};

export const SHADCN_KIT: JavNode = {
  id: "sh-kit",
  type: "frame",
  name: "shadcn/ui · Kit",
  x: 0,
  y: 0,
  width: 520,
  layout: "vertical",
  gap: 32,
  padding: 40,
  fill: "$background",
  radius: 16,
  stroke: { color: "$border", width: 1 },
  children: [
    {
      id: "sh-kit-head",
      type: "frame",
      width: "fill",
      layout: "vertical",
      gap: 4,
      children: [
        t("sh-kit-title", "shadcn/ui", { fontSize: "$text.size.h3", fontWeight: "$text.weight.semibold", letterSpacing: "$text.tracking.h3" }),
        t("sh-kit-sub", "Componentes base para Jav Design · tema neutral", { color: "$muted-foreground" }),
      ],
    },
    section("sh-sec-buttons", "Button", [
      row("sh-row-buttons", [
        button("sh-button", "Default", "Botón", { fill: "$primary", shadow: SHADOW_XS }, "$primary-foreground"),
        button("sh-button-secondary", "Secondary", "Secundario", { fill: "$secondary", shadow: SHADOW_XS }, "$secondary-foreground"),
        button("sh-button-outline", "Outline", "Outline", { fill: "$background", stroke: { color: "$border", width: 1 }, shadow: SHADOW_XS }, "$foreground"),
        button("sh-button-ghost", "Ghost", "Ghost", {}, "$foreground"),
        button("sh-button-destructive", "Destructive", "Eliminar", { fill: "$destructive", shadow: SHADOW_XS }, "#FFFFFF"),
      ]),
    ]),
    section("sh-sec-badges", "Badge", [
      row("sh-row-badges", [
        badge("sh-badge", "Default", "Nuevo", { fill: "$primary" }, "$primary-foreground"),
        badge("sh-badge-secondary", "Secondary", "Jav", { fill: "$secondary" }, "$secondary-foreground"),
        badge("sh-badge-outline", "Outline", "Borrador", { stroke: { color: "$border", width: 1 } }, "$foreground"),
        badge("sh-badge-destructive", "Destructive", "Error", { fill: "$destructive" }, "#FFFFFF"),
      ]),
    ]),
    section("sh-sec-forms", "Formularios", [input, field, select, textarea]),
    section("sh-sec-controls", "Controles", [
      row("sh-row-controls", [checkbox("sh-checkbox", true), checkbox("sh-checkbox-off", false), switchControl("sh-switch", true), switchControl("sh-switch-off", false), avatar]),
      progress,
      separator,
      tabs,
    ]),
    section("sh-sec-feedback", "Feedback", [alert, card]),
    section("sh-sec-typography", "Tipografía", [sectionHeading]),
  ],
};

const demoField = (id: string, label: string, value: string, extra?: JavNode): JavNode => ({
  id,
  type: "frame",
  name: `Campo · ${label}`,
  width: "fill",
  layout: "vertical",
  gap: 8,
  children: [
    extra
      ? { id: `${id}-row`, type: "frame", width: "fill", layout: "horizontal", justify: "between", align: "center", children: [t(`${id}-label`, label, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }), extra] }
      : t(`${id}-label`, label, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none" }),
    { id: `${id}-input`, type: "instance", ref: "sh-input", width: "fill", overrides: { "sh-input-value": { text: value, color: "$foreground" } } },
  ],
});

/** Pantalla de ejemplo construida solo con instancias del kit. */
export const SHADCN_DEMO: JavNode = {
  id: "sh-demo",
  type: "frame",
  name: "shadcn · Login Jav",
  x: 640,
  y: 0,
  width: 1280,
  height: 800,
  layout: "vertical",
  align: "center",
  justify: "center",
  fill: "$muted",
  radius: 16,
  clip: true,
  children: [
    {
      id: "sh-demo-card",
      type: "frame",
      name: "Card · Login",
      width: 384,
      layout: "vertical",
      gap: 24,
      padding: [24, 0],
      radius: "$radius.xl",
      fill: "$card",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_SM,
      children: [
        {
          id: "sh-demo-header",
          type: "frame",
          name: "CardHeader",
          width: "fill",
          layout: "vertical",
          gap: 6,
          padding: [0, 24],
          children: [
            t("sh-demo-title", "Entra a Jav Studio", { fontSize: "$text.size.base", fontWeight: "$text.weight.semibold", lineHeight: "$text.leading.none" }),
            t("sh-demo-desc", "Usa tu correo para seguir diseñando con tus agentes.", { color: "$muted-foreground", width: "fill" }),
          ],
        },
        {
          id: "sh-demo-content",
          type: "frame",
          name: "CardContent",
          width: "fill",
          layout: "vertical",
          gap: 24,
          padding: [0, 24],
          children: [
            demoField("sh-demo-email", "Email", "jav@jav.studio"),
            demoField("sh-demo-pass", "Contraseña", "••••••••", t("sh-demo-forgot", "¿La olvidaste?", { color: "$foreground", fontSize: "$text.size.sm" })),
          ],
        },
        {
          id: "sh-demo-footer",
          type: "frame",
          name: "CardFooter",
          width: "fill",
          layout: "vertical",
          gap: 8,
          padding: [0, 24],
          children: [
            { id: "sh-demo-login", type: "instance", ref: "sh-button", width: "fill", overrides: { "sh-button-label": { text: "Entrar" } } },
            { id: "sh-demo-google", type: "instance", ref: "sh-button-outline", width: "fill", overrides: { "sh-button-outline-label": { text: "Entrar con Google" } } },
            t("sh-demo-signup", "¿No tienes cuenta? Regístrate", { color: "$muted-foreground", width: "fill", textAlign: "center" }),
          ],
        },
      ],
    },
  ],
};
