import type { JavNode } from "../../model/types.ts";
import { field, hint, icon, label, shell, t } from "./parts.ts";

/** Campos de texto de Arc: Input (y con error), Textarea, Password, Search, Number, Select y Tag Input. */

const muted = (id: string, text: string, extra: Partial<JavNode> = {}) => t(id, text, { color: "$arc.text-muted", width: "fill", ...extra });

const input = field("arc-input", "Arc/Input", 320, [
  label("arc-input-label", "Nombre del proyecto"),
  shell("arc-input-control", [t("arc-input-value", "Jav Studio", { width: "fill" })]),
  hint("arc-input-hint", "Lo verán tus invitados."),
]);

const inputError = field("arc-input-error", "Arc/Input/Error", 320, [
  label("arc-input-error-label", "Correo"),
  shell("arc-input-error-control", [t("arc-input-error-value", "jav@", { width: "fill" })], { stroke: { color: "$arc.danger", width: 1 } }),
  hint("arc-input-error-hint", "Escribe un correo válido.", true),
]);

const textarea = field("arc-textarea", "Arc/Textarea", 320, [
  label("arc-textarea-label", "Descripción"),
  shell("arc-textarea-control", [muted("arc-textarea-value", "Cuenta en qué estás trabajando…")], {
    height: 110,
    layout: "vertical",
    align: "start",
    padding: "$arc.space.3",
  }),
]);

const passwordField = field("arc-password", "Arc/PasswordField", 320, [
  label("arc-password-label", "Contraseña"),
  shell(
    "arc-password-control",
    [
      t("arc-password-value", "••••••••••", { width: "fill", letterSpacing: 1 }),
      { id: "arc-password-toggle", type: "frame", name: "Mostrar", width: 30, height: 30, layout: "horizontal", align: "center", justify: "center", radius: "$arc.radius.control", children: [icon("arc-password-toggle-icon", "eye")] },
    ],
    { padding: [0, 6, 0, "$arc.space.3"] },
  ),
]);

const searchField = field("arc-search", "Arc/SearchField", 320, [
  shell("arc-search-control", [
    icon("arc-search-icon", "search"),
    muted("arc-search-value", "Buscar componentes"),
    { id: "arc-search-kbd", type: "frame", name: "Atajo", height: 22, layout: "horizontal", align: "center", padding: [0, 6], radius: 6, stroke: { color: "$arc.border", width: 1 }, children: [t("arc-search-kbd-text", "⌘K", { fontSize: 11, letterSpacing: 0, color: "$arc.text-muted" })] },
  ]),
]);

const step = (id: string, glyph: string): JavNode => ({
  id,
  type: "frame",
  name: glyph === "minus" ? "Restar" : "Sumar",
  width: 34,
  height: 34,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: 14,
  children: [icon(`${id}-icon`, glyph, 16, "$arc.text-secondary")],
});

const numberField = field("arc-number", "Arc/NumberField", 196, [
  label("arc-number-label", "Asientos"),
  shell(
    "arc-number-control",
    [step("arc-number-minus", "minus"), t("arc-number-value", "12", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium", width: "fill", textAlign: "center" }), step("arc-number-plus", "plus")],
    { gap: 2, padding: 3, stroke: { color: "$arc.border", width: 1 } },
  ),
]);

const select = field("arc-select", "Arc/Select", 320, [
  label("arc-select-label", "Zona horaria"),
  shell("arc-select-control", [t("arc-select-value", "Madrid (GMT+1)", { width: "fill" }), icon("arc-select-chevron", "chevron-down")], { gap: "$arc.space.3", stroke: { color: "$arc.border", width: 1 } }),
]);

const tag = (id: string, text: string): JavNode => ({
  id,
  type: "frame",
  name: `Etiqueta · ${text}`,
  height: 28,
  layout: "horizontal",
  align: "center",
  gap: 3,
  padding: [0, 4, 0, 9],
  radius: "$arc.radius.pill",
  fill: "$arc.surface-muted",
  stroke: { color: "$arc.border", width: 1 },
  children: [
    t(`${id}-label`, text),
    { id: `${id}-remove`, type: "frame", name: "Quitar", width: 22, height: 22, layout: "horizontal", align: "center", justify: "center", radius: 999, children: [icon(`${id}-remove-icon`, "x", 14, "$arc.text-secondary")] },
  ],
});

const tagInput = field("arc-tag-input", "Arc/TagInput", 320, [
  label("arc-tag-input-label", "Etiquetas"),
  {
    id: "arc-tag-input-control",
    type: "frame",
    name: "Control",
    width: "fill",
    layout: "horizontal",
    align: "center",
    wrap: true,
    gap: 6,
    padding: 7,
    radius: "$arc.radius.control",
    fill: "$arc.surface",
    stroke: { color: "$arc.border", width: 1 },
    children: [tag("arc-tag-design", "Diseño"), tag("arc-tag-react", "React"), muted("arc-tag-input-placeholder", "Añadir…", { width: "hug" })],
  },
]);

export const ARC_TEXT_FIELDS = { input, inputError, textarea, passwordField, searchField, numberField, select, tagInput };
