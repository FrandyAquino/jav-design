import type { JavNode } from "../../model/types.ts";
import { col, icon, label, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "./parts.ts";

/**
 * Overlays de Arc, abiertos y sin la capa oscura de fondo: Dialog, Drawer, Bottom Sheet, Popover,
 * Hover Card, Tooltip, Confirm Popover (Pro, en reposo y abierto) y Share Access (Pro).
 */

/** Superficie flotante de Arc: `surface-raised`, borde, `shadow-floating`. */
const floating = (radius: number | string = "$arc.radius.panel"): Partial<JavNode> => ({ radius, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING });

const close = (id: string): JavNode => ({
  id,
  type: "frame",
  name: "Cerrar",
  width: 32,
  height: 32,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$arc.radius.control",
  fill: "$arc.surface-muted",
  stroke: { color: "$arc.border", width: 1 },
  children: [icon(`${id}-icon`, "x", 16, "$arc.text-secondary")],
});

const header = (id: string, title: string, description: string, padding: number | string = "$arc.space.6"): JavNode =>
  line(
    id,
    "$arc.space.5",
    [col(`${id}-text`, "$arc.space.2", [t(`${id}-title`, title, { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium", width: "fill" }), t(`${id}-description`, description, { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }), close(`${id}-close`)],
    { name: "Header", width: "fill", align: "start", padding, stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } },
  );

const inputInstance = (id: string, value: string): JavNode => ({ id, type: "instance", ref: "arc-input", width: "fill", overrides: { "arc-input-value": { text: value }, "arc-input-hint": { visible: false } } });
const buttonInstance = (id: string, ref: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra, overrides: { [`${ref}-label`]: { text } } });

const dialog = col(
  "arc-dialog",
  0,
  [
    header("arc-dialog-header", "Renombrar proyecto", "El nombre nuevo se verá en los enlaces que ya compartiste."),
    col("arc-dialog-body", "$arc.space.6", [
      inputInstance("arc-dialog-field", "Atlas"),
      line("arc-dialog-actions", "$arc.space.2", [buttonInstance("arc-dialog-cancel", "arc-button-secondary", "Cancelar"), buttonInstance("arc-dialog-save", "arc-button", "Guardar")], { width: "fill", justify: "end" }),
    ], { width: "fill", padding: "$arc.space.6" }),
  ],
  { name: "Arc/Dialog", reusable: true, width: 440, ...floating("$arc.radius.surface") },
);

const drawer = col(
  "arc-drawer",
  0,
  [
    header("arc-drawer-header", "Filtros", "Acota la lista de pedidos.", "$arc.space.5"),
    col("arc-drawer-body", "$arc.space.5", [
      { id: "arc-drawer-status", type: "instance", ref: "arc-select", width: "fill", overrides: { "arc-select-label": { text: "Estado" }, "arc-select-value": { text: "Enviado" } } },
      { id: "arc-drawer-tags", type: "instance", ref: "arc-chip-group", width: "fill" },
      { id: "arc-drawer-express", type: "instance", ref: "arc-switch", overrides: { "arc-switch-label": { text: "Solo envíos urgentes" } } },
    ], { width: "fill", height: "fill", padding: "$arc.space.5" }),
    line("arc-drawer-footer", "$arc.space.2", [buttonInstance("arc-drawer-reset", "arc-button-ghost", "Restablecer"), buttonInstance("arc-drawer-apply", "arc-button", "Ver 24 pedidos")], { width: "fill", justify: "end", padding: "$arc.space.5", stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Drawer", reusable: true, width: 352, height: 560, ...floating(), radius: ["$arc.radius.panel", 0, 0, "$arc.radius.panel"] },
);

const sheetOption = (id: string, glyph: string, text: string, hint: string): JavNode =>
  line(id, "$arc.space.3", [
    { id: `${id}-icon-box`, type: "frame", name: "Icono", width: 40, height: 40, layout: "horizontal", align: "center", justify: "center", radius: 12, fill: "$arc.surface-muted", children: [icon(`${id}-icon`, glyph, 18, "$arc.foreground")] },
    col(`${id}-copy`, 2, [medium(`${id}-title`, text), small(`${id}-hint`, hint)], { width: "fill" }),
    icon(`${id}-chevron`, "chevron-right", 16),
  ], { name: text, width: "fill", padding: ["$arc.space.2", 0] });

const bottomSheet = col(
  "arc-bottom-sheet",
  0,
  [
    col("arc-bottom-sheet-header", "$arc.space.1", [
      { id: "arc-bottom-sheet-grabber", type: "frame", name: "Asa", width: "fill", height: 20, layout: "horizontal", align: "center", justify: "center", children: [{ id: "arc-bottom-sheet-grabber-bar", type: "frame", name: "Barra", width: 36, height: 5, radius: 999, fill: "$arc.border-strong" }] },
      t("arc-bottom-sheet-title", "Compartir foto", { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium" }),
      t("arc-bottom-sheet-description", "Elige cómo quieres enviarla.", { color: "$arc.text-secondary" }),
    ], { width: "fill", padding: ["$arc.space.2", "$arc.space.5", "$arc.space.4", "$arc.space.5"] }),
    col("arc-bottom-sheet-body", 0, [
      sheetOption("arc-bottom-sheet-link", "link", "Copiar enlace", "Cualquiera con el enlace podrá verla"),
      sheetOption("arc-bottom-sheet-mail", "mail", "Enviar por correo", "Se adjunta en tamaño original"),
      sheetOption("arc-bottom-sheet-save", "download", "Guardar en el dispositivo", "JPG · 4,2 MB"),
    ], { width: "fill", padding: [0, "$arc.space.5", "$arc.space.6", "$arc.space.5"] }),
  ],
  { name: "Arc/BottomSheet", reusable: true, width: 440, ...floating(), radius: ["$arc.radius.surface", "$arc.radius.surface", 0, 0] },
);

const popover = col(
  "arc-popover",
  "$arc.space.3",
  [
    col("arc-popover-head", 4, [medium("arc-popover-title", "Recordatorio"), t("arc-popover-description", "Te avisamos por correo antes de que venza.", { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
    { id: "arc-popover-when", type: "instance", ref: "arc-segmented", overrides: { "arc-segmented-day-label": { text: "1 día" }, "arc-segmented-week-label": { text: "3 días" }, "arc-segmented-month-label": { text: "1 semana" } } },
  ],
  { name: "Arc/Popover", reusable: true, width: 300, padding: "$arc.space.4", ...floating() },
);

const stat = (id: string, value: string, text: string): JavNode => line(id, 4, [medium(`${id}-value`, value), t(`${id}-label`, text, { color: "$arc.text-secondary" })]);

const hoverCard = col(
  "arc-hover-card",
  "$arc.space.3",
  [
    line("arc-hover-card-head", "$arc.space.3", [
      { id: "arc-hover-card-avatar", type: "instance", ref: "arc-avatar-lg" },
      col("arc-hover-card-identity", 0, [t("arc-hover-card-name", "Lucía Campos", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), t("arc-hover-card-role", "Diseño de producto", { color: "$arc.text-secondary" })], { width: "fill" }),
    ], { width: "fill" }),
    t("arc-hover-card-bio", "Hace interfaces tranquilas para equipos que van rápido.", { color: "$arc.text-secondary", width: "fill" }),
    line("arc-hover-card-stats", "$arc.space.6", [stat("arc-hover-card-followers", "1,2k", "seguidores"), stat("arc-hover-card-projects", "38", "proyectos")], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/HoverCard", reusable: true, width: 296, padding: "$arc.space.4", ...floating() },
);

const tooltip = line(
  "arc-tooltip",
  0,
  [t("arc-tooltip-text", "Copiar al portapapeles", { color: "$arc.background" })],
  { name: "Arc/Tooltip", reusable: true, padding: ["$arc.space.3", "$arc.space.4"], radius: "$arc.radius.control", fill: "$arc.foreground", stroke: { color: "$arc.inverse-border", width: 1 }, shadow: SHADOW_RAISED },
);

const confirmTrigger = line(
  "arc-confirm",
  8,
  [icon("arc-confirm-icon", "trash-2", 16, "$arc.danger"), medium("arc-confirm-label", "Eliminar proyecto", { color: "$arc.danger" })],
  { name: "Arc/ConfirmPopover", reusable: true, height: 40, padding: [0, 16], radius: 14, fill: "$arc.danger-subtle", stroke: { color: "$arc.danger-border", width: 1 } },
);

const confirmButton = (id: string, text: string, fill: string, ink: string): JavNode =>
  line(id, 0, [medium(`${id}-label`, text, { color: ink })], { name: text, width: "fill", height: 40, justify: "center", radius: 12, fill });

const confirmOpen = col(
  "arc-confirm-open",
  14,
  [
    col("arc-confirm-open-copy", 4, [t("arc-confirm-open-title", "¿Eliminar Atlas?", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }), t("arc-confirm-open-description", "Se borran 14 despliegues y todos sus registros. No se puede deshacer.", { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
    col("arc-confirm-open-field", 6, [
      line("arc-confirm-open-field-label", 4, [small("arc-confirm-open-field-text", "Escribe", { color: "$arc.text-secondary" }), small("arc-confirm-open-phrase", "atlas", { fontFamily: "$arc.font.mono", fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), small("arc-confirm-open-field-tail", "para confirmar", { color: "$arc.text-secondary" })]),
      line("arc-confirm-open-input", 0, [t("arc-confirm-open-input-value", "atl", { fontFamily: "$arc.font.mono", letterSpacing: 0 })], { width: "fill", height: 40, padding: [0, 12], radius: 12, fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
    ], { width: "fill" }),
    line("arc-confirm-open-actions", 8, [confirmButton("arc-confirm-open-cancel", "Cancelar", "$arc.surface-muted", "$arc.foreground"), confirmButton("arc-confirm-open-ok", "Eliminar", "$arc.danger-subtle", "$arc.danger")], { width: "fill" }),
  ],
  { name: "Arc/ConfirmPopover/Open", reusable: true, width: 320, padding: 16, ...floating(22) },
);

const person = (id: string, initials: string, name: string, email: string, role: string): JavNode =>
  line(id, "$arc.space.3", [
    { id: `${id}-avatar`, type: "frame", name: "Avatar", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 }, children: [small(`${id}-initials`, initials, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" })] },
    col(`${id}-copy`, 0, [medium(`${id}-name`, name), small(`${id}-email`, email)], { width: "fill" }),
    line(`${id}-role`, 4, [t(`${id}-role-label`, role, { color: "$arc.text-secondary" }), icon(`${id}-role-chevron`, "chevron-down", 14)], { height: 32, padding: [0, 8, 0, 10], radius: "$arc.radius.control" }),
  ], { name, width: "fill" });

const shareAccess = col(
  "arc-share",
  "$arc.space.4",
  [
    t("arc-share-title", "Compartir «Atlas»", { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }),
    line("arc-share-invite", "$arc.space.2", [
      line("arc-share-invite-input", 0, [t("arc-share-invite-placeholder", "Correos, separados por comas", { color: "$arc.text-muted", width: "fill" })], { width: "fill", height: 44, padding: [0, "$arc.space.3"], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
      buttonInstance("arc-share-invite-button", "arc-button", "Invitar"),
    ], { width: "fill" }),
    col("arc-share-people", "$arc.space.3", [
      label("arc-share-people-label", "Personas con acceso"),
      person("arc-share-owner", "JV", "Jav (tú)", "jav@jav.studio", "Propietario"),
      person("arc-share-lucia", "LC", "Lucía Campos", "lucia@jav.studio", "Puede editar"),
    ], { width: "fill" }),
    line("arc-share-general", "$arc.space.3", [
      { id: "arc-share-general-icon-box", type: "frame", name: "Icono", width: 32, height: 32, layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface-muted", children: [icon("arc-share-general-icon", "globe", 16, "$arc.foreground")] },
      col("arc-share-general-copy", 0, [medium("arc-share-general-title", "Cualquiera con el enlace"), small("arc-share-general-hint", "Puede ver")], { width: "fill" }),
    ], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
    line("arc-share-footer", "$arc.space.2", [{ id: "arc-share-copy", type: "instance", ref: "arc-copy-button", overrides: { "arc-copy-button-label": { text: "Copiar enlace" } } }, buttonInstance("arc-share-done", "arc-button-sm", "Listo")], { width: "fill", justify: "between" }),
  ],
  { name: "Arc/ShareAccess", reusable: true, width: 420, padding: "$arc.space.5", ...floating() },
);

export const ARC_OVERLAYS = { dialog, drawer, bottomSheet, popover, hoverCard, tooltip, confirmTrigger, confirmOpen, shareAccess };
