import type { JavNode } from "../../../model/types.ts";
import { col, field, hint, icon, label, line, medium, shell, small, t } from "../parts.ts";
import { box, initials, kbd, listbox, mono, muted, option, root, rule } from "./kit.ts";

/**
 * Campos especiales de Arc: Password Strength, Expanding Search (abierto), Inline Edit, Money Input,
 * Phone Input, Scrub Input, Mention Input (con sugerencias) y Shortcut Recorder.
 */

const meterBar = (id: string, on: boolean): JavNode => box(id, "Tramo", "fill", 4, { radius: 2, fill: on ? "$arc.success" : "$arc.control-track" });
const rule3 = (id: string, text: string, ok: boolean): JavNode =>
  line(id, 6, [icon(`${id}-i`, ok ? "check" : "circle", 14, ok ? "$arc.success" : "$arc.text-muted"), small(`${id}-t`, text, { color: ok ? "$arc.text-secondary" : "$arc.text-muted" })]);

const passwordStrength = field("arc-password-strength", "Arc/PasswordStrength", 320, [
  label("arc-password-strength-label", "Contraseña nueva"),
  shell("arc-password-strength-control", [t("arc-password-strength-value", "••••••••••••", { width: "fill", letterSpacing: 1 }), icon("arc-password-strength-eye", "eye")]),
  line("arc-password-strength-meter", 4, [1, 2, 3, 4].map((n) => meterBar(`arc-password-strength-bar${n}`, n <= 3)), { width: "fill" }),
  line("arc-password-strength-verdict", 4, [small("arc-password-strength-level", "Buena", { color: "$arc.success", fontWeight: "$arc.text.weight.medium" }), small("arc-password-strength-tip", "· añade un símbolo para hacerla fuerte")], { width: "fill" }),
  col("arc-password-strength-rules", 4, [rule3("arc-password-strength-r1", "12 caracteres o más", true), rule3("arc-password-strength-r2", "Mayúsculas y minúsculas", true), rule3("arc-password-strength-r3", "Un número o un símbolo", false)]),
]);

const expandingSearch = col(
  "arc-expanding-search",
  "$arc.space.2",
  [
    shell("arc-expanding-search-control", [icon("arc-expanding-search-icon", "search", 16, "$arc.foreground"), t("arc-expanding-search-value", "fact", { width: "fill" }), line("arc-expanding-search-clear", 0, [icon("arc-expanding-search-clear-i", "x", 12, "$arc.surface")], { name: "Borrar", width: 18, height: 18, justify: "center", radius: 999, fill: "$arc.text-muted" })], { fill: "$arc.surface-muted" }),
    listbox("arc-expanding-search-results", [
      option("arc-expanding-search-r1", "Facturas de octubre", { active: true, glyph: "file-text", meta: "Finanzas" }),
      option("arc-expanding-search-r2", "Datos de facturación", { glyph: "credit-card", meta: "Ajustes" }),
      option("arc-expanding-search-r3", "Factura FAC-2026-118", { glyph: "receipt", meta: "Hace 2 días" }),
    ]),
  ],
  root("ExpandingSearch", { width: 340 }),
);

const inlineEdit = col(
  "arc-inline-edit",
  "$arc.space.4",
  [
    line("arc-inline-edit-rest", "$arc.space.2", [medium("arc-inline-edit-rest-t", "Plan de lanzamiento", { fontSize: "$arc.text.size.lg" }), icon("arc-inline-edit-rest-i", "pencil", 14)], { name: "En reposo", height: 36, padding: [0, 8], radius: 12 }),
    col("arc-inline-edit-editing", 6, [
      line("arc-inline-edit-field", 0, [medium("arc-inline-edit-field-t", "Plan de lanzamiento Q4", { fontSize: "$arc.text.size.lg" }), box("arc-inline-edit-caret", "Cursor", 1.5, 20, { fill: "$arc.accent" })], { name: "Editando", height: 36, padding: [0, 7], radius: 12, fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
      line("arc-inline-edit-keys", 6, [kbd("arc-inline-edit-enter", "Intro"), small("arc-inline-edit-save", "guardar"), kbd("arc-inline-edit-esc", "Esc"), small("arc-inline-edit-cancel", "cancelar")], { padding: [0, 8] }),
    ]),
  ],
  root("InlineEdit"),
);

const moneyInput = field("arc-money-input", "Arc/MoneyInput", 300, [
  label("arc-money-input-label", "Importe"),
  shell("arc-money-input-control", [
    muted("arc-money-input-symbol", "€", { fontSize: "$arc.text.size.lg" }),
    t("arc-money-input-value", "12.480,50", { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium", width: "fill" }),
    small("arc-money-input-currency", "EUR", { fontWeight: "$arc.text.weight.medium" }),
  ], { height: 52 }),
  hint("arc-money-input-hint", "Se guarda como 1248050 céntimos."),
]);

const phoneInput = field("arc-phone-input", "Arc/PhoneInput", 320, [
  label("arc-phone-input-label", "Teléfono"),
  shell("arc-phone-input-control", [
    line("arc-phone-input-country", 6, [t("arc-phone-input-flag", "🇪🇸", { letterSpacing: 0 }), t("arc-phone-input-code", "+34", { color: "$arc.text-secondary" }), icon("arc-phone-input-chevron", "chevron-down", 14)], { name: "País", height: 32, padding: [0, 8], radius: 12, fill: "$arc.surface-muted" }),
    t("arc-phone-input-value", "612 34 56 78", { width: "fill" }),
  ], { padding: [0, "$arc.space.3", 0, 6] }),
  line("arc-phone-input-hint", 4, [small("arc-phone-input-hint-t", "Se envía como"), mono("arc-phone-input-e164", "+34612345678", { fontSize: "$arc.text.size.xs", color: "$arc.text-secondary" })]),
]);

const scrub = (id: string, letter: string, value: string, unit: string, active = false): JavNode =>
  line(id, 6, [mono(`${id}-k`, letter, { fontSize: "$arc.text.size.xs", color: active ? "$arc.accent-strong" : "$arc.text-muted", width: 12 }), t(`${id}-v`, value, { width: "fill", letterSpacing: 0 }), small(`${id}-u`, unit)], {
    name: letter,
    width: 108,
    height: 34,
    padding: [0, 10],
    radius: 12,
    fill: "$arc.surface-muted",
    ...(active ? { stroke: { color: "$arc.accent-tint-border", width: 1 } } : {}),
  });

const scrubInput = col(
  "arc-scrub-input",
  "$arc.space.2",
  [
    small("arc-scrub-input-label", "Arrastra la letra para ajustar"),
    line("arc-scrub-input-row", 6, [scrub("arc-scrub-input-w", "W", "1280", "px", true), scrub("arc-scrub-input-h", "H", "720", "px"), scrub("arc-scrub-input-r", "R", "12", "°")]),
  ],
  root("ScrubInput"),
);

const token = (id: string, text: string): JavNode => line(id, 0, [t(`${id}-t`, text, { color: "$arc.accent-strong", fontWeight: "$arc.text.weight.medium" })], { name: text, padding: [0, 4], radius: 6, fill: "$arc.accent-subtle" });

const suggestion = (id: string, ini: string, name: string, handle: string, active = false): JavNode =>
  option(id, name, { active, meta: handle, lead: initials(`${id}-av`, ini, 24) });

const mentionInput = field("arc-mention-input", "Arc/MentionInput", 360, [
  label("arc-mention-input-label", "Comentario"),
  line("arc-mention-input-control", 0, [
    t("arc-mention-input-a", "Gracias,"),
    token("arc-mention-input-who", "@Lucía Campos"),
    t("arc-mention-input-b", ", ¿lo vemos en"),
    token("arc-mention-input-ch", "#lanzamiento"),
    t("arc-mention-input-c", "con"),
    t("arc-mention-input-d", "@ma", { color: "$arc.accent-strong" }),
    box("arc-mention-input-caret", "Cursor", 1.5, 18, { fill: "$arc.accent" }),
  ], { width: "fill", height: 96, wrap: true, align: "start", padding: "$arc.space.3", gap: 4, radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
  listbox("arc-mention-input-suggestions", [
    suggestion("arc-mention-input-p1", "MR", "Marco Ruiz", "@marco", true),
    suggestion("arc-mention-input-p2", "MS", "María Sanz", "@maria"),
    suggestion("arc-mention-input-p3", "MV", "Manuel Vidal", "@manu"),
  ], { width: 260 }),
]);

const cap = (id: string, text: string): JavNode =>
  line(id, 0, [t(`${id}-t`, text, { fontFamily: "$arc.font.mono", fontWeight: "$arc.text.weight.medium", letterSpacing: 0 })], { name: text, width: 32, height: 32, justify: "center", radius: 9, fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 }, shadow: { x: 0, y: 1, blur: 0, color: "$arc.border" } });

const shortcutRecorder = field("arc-shortcut-recorder", "Arc/ShortcutRecorder", 340, [
  label("arc-shortcut-recorder-label", "Atajo para buscar"),
  line("arc-shortcut-recorder-control", 6, [
    cap("arc-shortcut-recorder-cmd", "⌘"),
    cap("arc-shortcut-recorder-shift", "⇧"),
    cap("arc-shortcut-recorder-k", "K"),
    box("arc-shortcut-recorder-fill", "Hueco", "fill", 1),
    line("arc-shortcut-recorder-rec", 6, [box("arc-shortcut-recorder-dot", "Grabando", 8, 8, { radius: 999, fill: "$arc.danger" }), small("arc-shortcut-recorder-rec-t", "Grabando")]),
  ], { width: "fill", height: 52, padding: [0, 10], radius: "$arc.radius.control", fill: "$arc.surface-muted", stroke: { color: "$arc.warning-border", width: 1 } }),
  line("arc-shortcut-recorder-warn", 6, [icon("arc-shortcut-recorder-warn-i", "triangle-alert", 14, "$arc.warning"), small("arc-shortcut-recorder-warn-t", "Ya lo usa «Abrir paleta de comandos».", { color: "$arc.warning", width: "fill" })], { width: "fill" }),
  rule("arc-shortcut-recorder-rule", false, "$arc.border-subtle"),
  line("arc-shortcut-recorder-more", 6, [icon("arc-shortcut-recorder-more-i", "keyboard", 14), small("arc-shortcut-recorder-more-t", "Ver todos los atajos", { width: "fill" }), kbd("arc-shortcut-recorder-help", "?")], { width: "fill" }),
]);

export const ARC_FORMS_INPUTS = { passwordStrength, expandingSearch, inlineEdit, moneyInput, phoneInput, scrubInput, mentionInput, shortcutRecorder };
