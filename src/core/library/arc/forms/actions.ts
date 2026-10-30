import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, SHADOW_RESTING, SHADOW_THUMB, small, t } from "../parts.ts";
import { box, card, iconBtn, root } from "./kit.ts";

/**
 * Acciones de Arc: Action Button, Floating/Expanding Button Group, Action Swap, Icon Morph, Confirm Morph,
 * Hold to Confirm, Swipe Actions, Reactions y Theme Switch (interruptor y sus tres transiciones).
 * Las piezas animadas se dibujan en reposo o con sus estados uno al lado del otro.
 */

const soft = (id: string, glyph: string, text: string, extra: Partial<JavNode> = {}, ink = "$arc.foreground"): JavNode =>
  line(id, "$arc.space.2", [icon(`${id}-i`, glyph, 16, ink), medium(`${id}-t`, text, { color: ink })], { name: text, height: 36, padding: [0, "$arc.space.3"], radius: 14, ...extra });

const secondaryBox: Partial<JavNode> = { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING };

const actionButton = line(
  "arc-action-button",
  "$arc.space.2",
  [
    soft("arc-action-button-idle", "download", "Exportar CSV", secondaryBox),
    soft("arc-action-button-pending", "loader-circle", "Exportando…", { ...secondaryBox, opacity: 0.85 }, "$arc.text-secondary"),
    soft("arc-action-button-done", "check", "Exportado", secondaryBox),
  ],
  root("ActionButton"),
);

const floatingButtonGroup = line(
  "arc-floating-button-group",
  4,
  [
    iconBtn("arc-floating-button-group-reply", "reply", 40),
    iconBtn("arc-floating-button-group-forward", "forward", 40, "$arc.foreground", { fill: "$arc.surface", shadow: SHADOW_RAISED }),
    iconBtn("arc-floating-button-group-archive", "archive", 40),
    iconBtn("arc-floating-button-group-delete", "trash-2", 40),
  ],
  root("FloatingButtonGroup", { padding: 4, radius: "$arc.radius.pill", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
);

const expandingButtonGroup = line(
  "arc-expanding-button-group",
  2,
  [
    iconBtn("arc-expanding-button-group-edit", "pencil", 36),
    soft("arc-expanding-button-group-copy", "copy", "Duplicar", { fill: "$arc.surface-muted", radius: 12 }),
    iconBtn("arc-expanding-button-group-share", "share", 36),
    iconBtn("arc-expanding-button-group-delete", "trash-2", 36),
  ],
  root("ExpandingButtonGroup", { padding: 4, radius: "$arc.radius.control", ...card("$arc.radius.control"), shadow: SHADOW_RESTING }),
);

const actionSwap = line(
  "arc-action-swap",
  "$arc.space.3",
  [
    line("arc-action-swap-follow", "$arc.space.2", [icon("arc-action-swap-follow-i", "plus", 16, "$arc.background"), medium("arc-action-swap-follow-t", "Seguir", { color: "$arc.background" })], { name: "Seguir", width: 124, height: 40, justify: "center", radius: "$arc.radius.control", fill: "$arc.foreground" }),
    icon("arc-action-swap-arrow", "arrow-right", 16),
    line("arc-action-swap-following", "$arc.space.2", [icon("arc-action-swap-following-i", "check", 16, "$arc.foreground"), medium("arc-action-swap-following-t", "Siguiendo")], { name: "Siguiendo", width: 124, height: 40, justify: "center", radius: "$arc.radius.control", ...secondaryBox }),
  ],
  root("ActionSwap"),
);

const morphPair = (id: string, from: string, to: string): JavNode =>
  line(id, 6, [iconBtn(`${id}-a`, from, 36, "$arc.foreground", card(12)), icon(`${id}-arrow`, "arrow-right", 12), iconBtn(`${id}-b`, to, 36, "$arc.foreground", { ...card(12), fill: "$arc.surface-muted" })], { name: `${from} → ${to}` });

const iconMorph = line(
  "arc-icon-morph",
  "$arc.space.5",
  [morphPair("arc-icon-morph-menu", "menu", "x"), morphPair("arc-icon-morph-play", "play", "pause"), morphPair("arc-icon-morph-copy", "copy", "check"), morphPair("arc-icon-morph-theme", "sun", "moon")],
  root("IconMorph", { wrap: true, width: 480 }),
);

const confirmMorph = col(
  "arc-confirm-morph",
  "$arc.space.3",
  [
    line("arc-confirm-morph-ask", 4, [
      small("arc-confirm-morph-q", "¿Eliminar 3 archivos?", { color: "$arc.foreground", fontSize: "$arc.text.size.sm" }),
      box("arc-confirm-morph-gap", "Hueco", 8, 1),
      line("arc-confirm-morph-cancel", 0, [medium("arc-confirm-morph-cancel-t", "Cancelar")], { name: "Cancelar", height: 32, padding: [0, 12], radius: 12 }),
      line("arc-confirm-morph-ok", 0, [medium("arc-confirm-morph-ok-t", "Eliminar", { color: "$arc.background" })], { name: "Eliminar", height: 32, padding: [0, 12], radius: 12, fill: "$arc.danger" }),
    ], { name: "Confirmación", height: 44, padding: [0, 6, 0, 16], radius: "$arc.radius.control", fill: "$arc.danger-subtle", stroke: { color: "$arc.danger-border", width: 1 } }),
    line("arc-confirm-morph-done", "$arc.space.2", [icon("arc-confirm-morph-done-i", "check", 16, "$arc.success"), t("arc-confirm-morph-done-t", "3 archivos eliminados"), medium("arc-confirm-morph-undo", "Deshacer", { textDecoration: "underline" })], { name: "Resultado", height: 44, padding: [0, 16], radius: "$arc.radius.control", ...secondaryBox }),
  ],
  root("ConfirmMorph"),
);

const holdToConfirm = col(
  "arc-hold-to-confirm",
  "$arc.space.2",
  [
    {
      id: "arc-hold-to-confirm-button",
      type: "frame",
      name: "Botón",
      width: 220,
      height: 44,
      layout: "none",
      clip: true,
      radius: "$arc.radius.control",
      fill: "$arc.danger-subtle",
      stroke: { color: "$arc.danger-border", width: 1 },
      children: [
        box("arc-hold-to-confirm-progress", "Progreso", 136, 44, { x: 0, y: 0, fill: "$arc.danger-border" }),
        line("arc-hold-to-confirm-content", "$arc.space.2", [icon("arc-hold-to-confirm-i", "trash-2", 16, "$arc.danger"), medium("arc-hold-to-confirm-t", "Mantén para eliminar", { color: "$arc.danger" })], { x: 0, y: 0, width: 220, height: 44, justify: "center" }),
      ],
    },
    small("arc-hold-to-confirm-hint", "Suelta antes de llenarse para cancelar."),
  ],
  root("HoldToConfirm"),
);

const mailRow = (id: string, from: string, subject: string, extra: Partial<JavNode> = {}): JavNode =>
  line(id, "$arc.space.3", [
    { id: `${id}-av`, type: "instance", ref: "arc-avatar", overrides: { "arc-avatar-initials": { text: from.split(" ").map((w) => w[0]).join("") } } },
    col(`${id}-copy`, 0, [medium(`${id}-from`, from), small(`${id}-subject`, subject, { maxLines: 1, width: "fill" })], { width: "fill" }),
    small(`${id}-time`, "09:41"),
  ], { name: from, width: 360, height: 64, padding: [0, 16], fill: "$arc.surface", ...extra });

const swipeAction = (id: string, glyph: string, text: string, fill: string, ink: string): JavNode =>
  col(id, 2, [icon(`${id}-i`, glyph, 18, ink), small(`${id}-t`, text, { color: ink, fontWeight: "$arc.text.weight.medium" })], { name: text, width: 68, height: 64, align: "center", justify: "center", fill });

const swipeActions = col(
  "arc-swipe-actions",
  0,
  [
    {
      id: "arc-swipe-actions-open",
      type: "frame",
      name: "Fila deslizada",
      width: 360,
      height: 64,
      layout: "none",
      clip: true,
      children: [
        line("arc-swipe-actions-tray", 0, [swipeAction("arc-swipe-actions-archive", "archive", "Archivar", "$arc.accent", "$arc.accent-foreground"), swipeAction("arc-swipe-actions-delete", "trash-2", "Eliminar", "$arc.danger", "$arc.background")], { x: 224, y: 0 }),
        mailRow("arc-swipe-actions-row", "Lucía Campos", "Revisión del lanzamiento de noviembre", { x: -136, y: 0, stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
      ],
    },
    mailRow("arc-swipe-actions-rest", "Marco Ruiz", "Factura de octubre lista para aprobar", { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  ],
  root("SwipeActions", { clip: true, ...card() }),
);

const reaction = (id: string, emoji: string, count: string, mine = false): JavNode =>
  line(id, 6, [t(`${id}-e`, emoji, { letterSpacing: 0 }), t(`${id}-n`, count, { fontWeight: "$arc.text.weight.medium", letterSpacing: 0, color: mine ? "$arc.accent-strong" : "$arc.text-secondary" })], {
    name: `${emoji} ${count}`,
    height: 32,
    padding: [0, 10],
    radius: "$arc.radius.pill",
    ...(mine ? { fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } } : { fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
  });

const reactions = line(
  "arc-reactions",
  6,
  [
    reaction("arc-reactions-like", "👍", "12", true),
    reaction("arc-reactions-love", "❤️", "4"),
    reaction("arc-reactions-party", "🎉", "2"),
    iconBtn("arc-reactions-add", "smile-plus", 32, "$arc.text-secondary", { radius: "$arc.radius.pill", stroke: { color: "$arc.border", width: 1 } }),
  ],
  root("Reactions"),
);

const themeSwitch = line(
  "arc-theme-switch",
  0,
  [
    line("arc-theme-switch-light", 0, [icon("arc-theme-switch-light-i", "sun", 16, "$arc.text-muted")], { name: "Claro", width: 32, height: 32, justify: "center" }),
    line("arc-theme-switch-dark", 0, [icon("arc-theme-switch-dark-i", "moon", 16, "$arc.foreground")], { name: "Oscuro", width: 32, height: 32, justify: "center", radius: "$arc.radius.pill", fill: "$arc.control-thumb", shadow: SHADOW_THUMB }),
    line("arc-theme-switch-system", 0, [icon("arc-theme-switch-system-i", "monitor", 16, "$arc.text-muted")], { name: "Sistema", width: 32, height: 32, justify: "center" }),
  ],
  root("ThemeSwitch", { padding: 3, radius: "$arc.radius.pill", fill: "$arc.control-track" }),
);

/** Vista previa de una transición de tema: página clara con la oscura entrando con la forma de `shape`. */
function themePreview(id: string, name: string, caption: string, shape: Partial<JavNode>): JavNode {
  const page = (pid: string, extra: Partial<JavNode>): JavNode =>
    col(pid, 6, [box(`${pid}-l1`, "Línea", 72, 8, { radius: 4, fill: "$arc.foreground" }), box(`${pid}-l2`, "Línea", 112, 6, { radius: 3, fill: "$arc.border-strong" })], { x: 0, y: 0, width: 200, height: 120, padding: 18, fill: "$arc.background", ...extra });
  return col(
    id,
    "$arc.space.2",
    [
      { id: `${id}-stage`, type: "frame", name: "Escena", width: 200, height: 120, layout: "none", clip: true, radius: 16, stroke: { color: "$arc.border", width: 1 }, children: [page(`${id}-light`, { theme: { modo: "claro" } }), { id: `${id}-dark`, type: "frame", name: "Oscuro", layout: "none", clip: true, theme: { modo: "oscuro" }, fill: "$arc.background", ...shape }] },
      small(`${id}-caption`, caption),
    ],
    root(`ThemeSwitch/${name}`),
  );
}

const themeEclipse = themePreview("arc-theme-switch-eclipse", "Eclipse", "Eclipse: entra como un círculo que cruza", { x: 92, y: -30, width: 180, height: 180, radius: 999 });
const themeSplit = themePreview("arc-theme-switch-split", "Split", "Split: se abre desde una costura central", { x: 64, y: 0, width: 72, height: 120 });
const themeRise = themePreview("arc-theme-switch-rise", "Rise", "Rise: sube desde abajo", { x: 0, y: 66, width: 200, height: 54 });

export const ARC_FORMS_ACTIONS = { actionButton, floatingButtonGroup, expandingButtonGroup, actionSwap, iconMorph, confirmMorph, holdToConfirm, swipeActions, reactions, themeSwitch, themeEclipse, themeSplit, themeRise };
