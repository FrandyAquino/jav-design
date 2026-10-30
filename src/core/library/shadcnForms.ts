import type { JavNode } from "../model/types.ts";
import { SHADOW_MD, SHADOW_SM, SHADOW_XS, t } from "./shadcnParts.ts";

/**
 * Formularios de shadcn/ui: Label, Radio Group, Slider, Toggle, Toggle Group, Input OTP, Calendar, Date Picker (abierto),
 * Combobox (abierto), Button Group, Input Group, Form (descripción y error) y Resizable.
 */

const icon = (id: string, name: string, size = 16, color = "$foreground", extra: Partial<JavNode> = {}): JavNode => ({ id, type: "icon", icon: name, width: size, height: size, color, ...extra });

const label = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode => t(id, text, { fontWeight: "$text.weight.medium", lineHeight: "$text.leading.none", ...extra });

// ── Label ────────────────────────────────────────────────────────────────────

const labelControl: JavNode = {
  id: "sh-label",
  type: "frame",
  name: "shadcn/Label",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 8,
  children: [{ id: "sh-label-checkbox", type: "instance", ref: "sh-checkbox-off" }, label("sh-label-text", "Acepto los términos y condiciones")],
};

// ── Radio Group ──────────────────────────────────────────────────────────────

const radio = (id: string, text: string, on: boolean): JavNode => ({
  id,
  type: "frame",
  name: text,
  layout: "horizontal",
  align: "center",
  gap: 12,
  children: [
    {
      id: `${id}-control`,
      type: "frame",
      name: on ? "Radio · marcado" : "Radio",
      width: 16,
      height: 16,
      layout: "horizontal",
      align: "center",
      justify: "center",
      radius: 999,
      fill: "$background",
      stroke: { color: "$input", width: 1 },
      shadow: SHADOW_XS,
      children: on ? [{ id: `${id}-dot`, type: "ellipse", name: "Indicador", width: 8, height: 8, fill: "$primary" }] : [],
    },
    label(`${id}-label`, text),
  ],
});

const radioGroup: JavNode = {
  id: "sh-radio-group",
  type: "frame",
  name: "shadcn/RadioGroup",
  reusable: true,
  layout: "vertical",
  gap: 12,
  children: [radio("sh-radio-group-default", "Predeterminado", false), radio("sh-radio-group-comfortable", "Cómodo", true), radio("sh-radio-group-compact", "Compacto", false)],
};

// ── Slider ───────────────────────────────────────────────────────────────────

const slider: JavNode = {
  id: "sh-slider",
  type: "frame",
  name: "shadcn/Slider",
  reusable: true,
  width: 280,
  height: 16,
  layout: "none",
  children: [
    { id: "sh-slider-track", type: "frame", name: "Track", x: 0, y: 5, width: 280, height: 6, radius: 999, fill: "$muted" },
    { id: "sh-slider-range", type: "frame", name: "Range", x: 0, y: 5, width: 140, height: 6, radius: 999, fill: "$primary" },
    { id: "sh-slider-thumb", type: "ellipse", name: "Thumb", x: 132, y: 0, width: 16, height: 16, fill: "#FFFFFF", stroke: { color: "$primary", width: 1 }, shadow: SHADOW_SM },
  ],
};

// ── Toggle y Toggle Group ────────────────────────────────────────────────────

const toggle = (id: string, name: string, glyph: string, style: Partial<JavNode>, text?: string): JavNode => ({
  id,
  type: "frame",
  name: `shadcn/Toggle/${name}`,
  reusable: true,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "center",
  gap: 8,
  padding: [0, 10],
  radius: "$radius.md",
  ...style,
  children: [icon(`${id}-icon`, glyph, 16, style.fill === "$accent" ? "$accent-foreground" : "$foreground"), ...(text ? [t(`${id}-label`, text, { fontWeight: "$text.weight.medium" })] : [])],
});

const toggleOff = toggle("sh-toggle", "Default", "bold", {});
const toggleOn = toggle("sh-toggle-on", "On", "bold", { fill: "$accent" });
const toggleOutline = toggle("sh-toggle-outline", "Outline", "italic", { stroke: { color: "$input", width: 1 }, shadow: SHADOW_XS }, "Cursiva");

const groupCell = (id: string, glyph: string, on: boolean, last: boolean): JavNode => ({
  id,
  type: "frame",
  name: glyph,
  width: 36,
  height: "fill",
  layout: "horizontal",
  align: "center",
  justify: "center",
  ...(on ? { fill: "$accent" } : {}),
  ...(last ? {} : { stroke: { color: "$input", width: 1, sides: ["right"] } }),
  children: [icon(`${id}-icon`, glyph, 16, on ? "$accent-foreground" : "$foreground")],
});

const toggleGroup: JavNode = {
  id: "sh-toggle-group",
  type: "frame",
  name: "shadcn/ToggleGroup",
  reusable: true,
  height: 36,
  layout: "horizontal",
  radius: "$radius.md",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  clip: true,
  children: [groupCell("sh-toggle-group-bold", "bold", true, false), groupCell("sh-toggle-group-italic", "italic", false, false), groupCell("sh-toggle-group-underline", "underline", false, true)],
};

// ── Input OTP ────────────────────────────────────────────────────────────────

const slot = (id: string, value: string, opts: { last?: boolean; active?: boolean } = {}): JavNode => ({
  id,
  type: "frame",
  name: opts.active ? "Slot · activo" : "Slot",
  width: 36,
  height: "fill",
  layout: "horizontal",
  align: "center",
  justify: "center",
  ...(opts.last ? {} : { stroke: { color: "$input", width: 1, sides: ["right"] } }),
  ...(opts.active ? { stroke: { color: "$ring", width: 1 } } : {}),
  children: value
    ? [t(`${id}-value`, value)]
    : opts.active
      ? [{ id: `${id}-caret`, type: "frame", name: "Caret", width: 1, height: 16, fill: "$foreground" }]
      : [],
});

const otpGroup = (id: string, slots: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: "InputOTPGroup",
  height: 36,
  layout: "horizontal",
  radius: "$radius.md",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  clip: true,
  children: slots,
});

const inputOtp: JavNode = {
  id: "sh-input-otp",
  type: "frame",
  name: "shadcn/InputOTP",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 8,
  children: [
    otpGroup("sh-input-otp-a", [slot("sh-input-otp-1", "4"), slot("sh-input-otp-2", "2"), slot("sh-input-otp-3", "7", { last: true })]),
    icon("sh-input-otp-sep", "minus", 16),
    otpGroup("sh-input-otp-b", [slot("sh-input-otp-4", "", { active: true }), slot("sh-input-otp-5", ""), slot("sh-input-otp-6", "", { last: true })]),
  ],
};

// ── Calendar ─────────────────────────────────────────────────────────────────

const CELL = 32;
const WEEKDAYS = ["lu", "ma", "mi", "ju", "vi", "sá", "do"];
// Octubre de 2026 empieza en jueves; semanas de lunes a domingo con los días de fuera atenuados.
const WEEKS: number[][] = [
  [28, 29, 30, 1, 2, 3, 4],
  [5, 6, 7, 8, 9, 10, 11],
  [12, 13, 14, 15, 16, 17, 18],
  [19, 20, 21, 22, 23, 24, 25],
  [26, 27, 28, 29, 30, 31, 1],
];
const SELECTED = 14;
const TODAY = 30;

const dayCell = (week: number, day: number): JavNode => {
  const outside = (week === 0 && day > 7) || (week === WEEKS.length - 1 && day < 7);
  const id = outside ? `sh-calendar-out-${week}-${day}` : `sh-calendar-d${day}`;
  const selected = !outside && day === SELECTED;
  const today = !outside && day === TODAY;
  const color = selected ? "$primary-foreground" : today ? "$accent-foreground" : outside ? "$muted-foreground" : "$foreground";
  const text = t(`${id}-label`, String(day), { width: CELL, height: CELL, textAlign: "center", verticalAlign: "middle", color });
  if (!selected && !today) return { ...text, id, name: String(day) };
  return {
    id,
    type: "frame",
    name: selected ? `${day} · seleccionado` : `${day} · hoy`,
    width: CELL,
    height: CELL,
    radius: "$radius.md",
    fill: selected ? "$primary" : "$accent",
    layout: "horizontal",
    children: [text],
  };
};

const navButton = (id: string, glyph: string): JavNode => ({
  id,
  type: "frame",
  name: glyph === "chevron-left" ? "Mes anterior" : "Mes siguiente",
  width: CELL,
  height: CELL,
  layout: "horizontal",
  align: "center",
  justify: "center",
  radius: "$radius.md",
  children: [icon(`${id}-icon`, glyph, 16)],
});

const calendar: JavNode = {
  id: "sh-calendar",
  type: "frame",
  name: "shadcn/Calendar",
  reusable: true,
  layout: "vertical",
  gap: 16,
  padding: 12,
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_SM,
  children: [
    {
      id: "sh-calendar-nav",
      type: "frame",
      name: "Navegación",
      width: "fill",
      height: CELL,
      layout: "horizontal",
      align: "center",
      justify: "between",
      children: [navButton("sh-calendar-prev", "chevron-left"), label("sh-calendar-caption", "octubre 2026"), navButton("sh-calendar-next", "chevron-right")],
    },
    {
      id: "sh-calendar-grid",
      type: "frame",
      name: "Mes",
      layout: "vertical",
      gap: 8,
      children: [
        {
          id: "sh-calendar-weekdays",
          type: "frame",
          name: "Días de la semana",
          layout: "horizontal",
          children: WEEKDAYS.map((d, i) => t(`sh-calendar-wd-${i}`, d, { width: CELL, textAlign: "center", fontSize: 12.8, color: "$muted-foreground" })),
        },
        ...WEEKS.map((days, w): JavNode => ({ id: `sh-calendar-week-${w}`, type: "frame", name: `Semana ${w + 1}`, layout: "horizontal", children: days.map((d) => dayCell(w, d)) })),
      ],
    },
  ],
};

// ── Date Picker ──────────────────────────────────────────────────────────────

const datePicker: JavNode = {
  id: "sh-date-picker",
  type: "frame",
  name: "shadcn/DatePicker",
  reusable: true,
  layout: "vertical",
  gap: 4,
  children: [
    {
      id: "sh-date-picker-trigger",
      type: "frame",
      name: "Trigger",
      width: 240,
      height: 36,
      layout: "horizontal",
      align: "center",
      gap: 8,
      padding: [8, 12],
      radius: "$radius.md",
      fill: "$background",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_XS,
      children: [icon("sh-date-picker-icon", "calendar", 16), t("sh-date-picker-value", "14 de octubre de 2026", { width: "fill" })],
    },
    { id: "sh-date-picker-calendar", type: "instance", ref: "sh-calendar", fill: "$popover", shadow: SHADOW_MD },
  ],
};

// ── Combobox ─────────────────────────────────────────────────────────────────

const FRAMEWORKS = ["Next.js", "SvelteKit", "Nuxt.js", "Remix", "Astro"];

const combobox: JavNode = {
  id: "sh-combobox",
  type: "frame",
  name: "shadcn/Combobox",
  reusable: true,
  width: 200,
  layout: "vertical",
  gap: 4,
  children: [
    {
      id: "sh-combobox-trigger",
      type: "frame",
      name: "Trigger",
      width: "fill",
      height: 36,
      layout: "horizontal",
      align: "center",
      justify: "between",
      gap: 8,
      padding: [8, 12],
      radius: "$radius.md",
      fill: "$background",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_XS,
      children: [t("sh-combobox-value", "Next.js", { fontWeight: "$text.weight.medium" }), icon("sh-combobox-chevrons", "chevrons-up-down", 16, "$foreground", { opacity: 0.5 })],
    },
    {
      id: "sh-combobox-content",
      type: "frame",
      name: "Popover",
      width: "fill",
      layout: "vertical",
      radius: "$radius.md",
      fill: "$popover",
      stroke: { color: "$border", width: 1 },
      shadow: SHADOW_MD,
      clip: true,
      children: [
        {
          id: "sh-combobox-search",
          type: "frame",
          name: "Input",
          width: "fill",
          height: 36,
          layout: "horizontal",
          align: "center",
          gap: 8,
          padding: [0, 12],
          stroke: { color: "$border", width: 1, sides: ["bottom"] },
          children: [icon("sh-combobox-search-icon", "search", 16, "$foreground", { opacity: 0.5 }), t("sh-combobox-search-text", "Busca framework…", { color: "$muted-foreground", width: "fill" })],
        },
        {
          id: "sh-combobox-list",
          type: "frame",
          name: "List",
          width: "fill",
          layout: "vertical",
          padding: 4,
          children: FRAMEWORKS.map((f, i): JavNode => {
            const id = `sh-combobox-opt-${i}`;
            return {
              id,
              type: "frame",
              name: f,
              width: "fill",
              layout: "horizontal",
              align: "center",
              gap: 8,
              padding: [6, 8],
              radius: "$radius.sm",
              ...(i === 0 ? { fill: "$accent" } : {}),
              children: [t(`${id}-label`, f, { width: "fill", color: i === 0 ? "$accent-foreground" : "$popover-foreground" }), ...(i === 0 ? [icon(`${id}-check`, "check", 16)] : [])],
            };
          }),
        },
      ],
    },
  ],
};

// ── Button Group ─────────────────────────────────────────────────────────────

const groupButton = (id: string, content: string, last: boolean, isIcon = false): JavNode => ({
  id,
  type: "frame",
  name: content,
  height: "fill",
  layout: "horizontal",
  align: "center",
  justify: "center",
  ...(isIcon ? { width: 36 } : { padding: [8, 16] }),
  ...(last ? {} : { stroke: { color: "$border", width: 1, sides: ["right"] } }),
  children: [isIcon ? icon(`${id}-icon`, content) : t(`${id}-label`, content, { fontWeight: "$text.weight.medium" })],
});

const joined = (id: string, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: "ButtonGroup",
  height: 36,
  layout: "horizontal",
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$border", width: 1 },
  shadow: SHADOW_XS,
  clip: true,
  children,
});

const buttonGroup: JavNode = {
  id: "sh-button-group",
  type: "frame",
  name: "shadcn/ButtonGroup",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: 8,
  children: [
    joined("sh-button-group-back", [groupButton("sh-button-group-back-btn", "arrow-left", true, true)]),
    joined("sh-button-group-main", [groupButton("sh-button-group-archive", "Archivar", false), groupButton("sh-button-group-report", "Informar", true)]),
    joined("sh-button-group-more", [groupButton("sh-button-group-snooze", "Posponer", false), groupButton("sh-button-group-menu", "ellipsis", true, true)]),
  ],
};

// ── Input Group ──────────────────────────────────────────────────────────────

const inputGroup = (id: string, name: string, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name: `shadcn/InputGroup/${name}`,
  reusable: true,
  width: 320,
  height: 36,
  layout: "horizontal",
  align: "center",
  gap: 8,
  padding: [0, 12],
  radius: "$radius.md",
  fill: "$background",
  stroke: { color: "$input", width: 1 },
  shadow: SHADOW_XS,
  children,
});

const muted = (id: string, text: string): JavNode => t(id, text, { color: "$muted-foreground" });

const inputGroupSearch = inputGroup("sh-input-group", "Icono", [
  icon("sh-input-group-icon", "search", 16, "$muted-foreground"),
  t("sh-input-group-value", "Buscar…", { color: "$muted-foreground", width: "fill" }),
  muted("sh-input-group-count", "12 resultados"),
]);

const inputGroupUrl = inputGroup("sh-input-group-url", "Texto", [
  muted("sh-input-group-url-prefix", "https://"),
  t("sh-input-group-url-value", "jav.studio", { width: "fill" }),
  icon("sh-input-group-url-info", "info", 16, "$muted-foreground"),
]);

const inputGroupButton: JavNode = {
  ...inputGroup("sh-input-group-button", "Botón", [
    t("sh-input-group-button-value", "Pregunta, busca o charla…", { color: "$muted-foreground", width: "fill" }),
    {
      id: "sh-input-group-button-action",
      type: "frame",
      name: "InputGroupButton",
      height: 24,
      layout: "horizontal",
      align: "center",
      gap: 4,
      padding: [0, 8],
      radius: 5,
      fill: "$secondary",
      children: [t("sh-input-group-button-label", "Buscar", { fontWeight: "$text.weight.medium", color: "$secondary-foreground" })],
    },
  ]),
  padding: [0, 6, 0, 12],
};

// ── Form ─────────────────────────────────────────────────────────────────────

const form: JavNode = {
  id: "sh-form",
  type: "frame",
  name: "shadcn/Form",
  reusable: true,
  width: 320,
  layout: "vertical",
  gap: 32,
  children: [
    {
      id: "sh-form-username",
      type: "frame",
      name: "FormItem · Usuario",
      width: "fill",
      layout: "vertical",
      gap: 8,
      children: [
        label("sh-form-username-label", "Usuario"),
        { id: "sh-form-username-input", type: "instance", ref: "sh-input", width: "fill", overrides: { "sh-input-value": { text: "jav", color: "$foreground" } } },
        t("sh-form-username-description", "Es tu nombre público.", { color: "$muted-foreground", width: "fill" }),
      ],
    },
    {
      id: "sh-form-email",
      type: "frame",
      name: "FormItem · Email (error)",
      width: "fill",
      layout: "vertical",
      gap: 8,
      children: [
        label("sh-form-email-label", "Email", { color: "$destructive" }),
        {
          id: "sh-form-email-input",
          type: "instance",
          ref: "sh-input",
          width: "fill",
          stroke: { color: "$destructive", width: 1 },
          shadow: { x: 0, y: 0, blur: 0, spread: 3, color: "rgba(231,0,11,0.2)" },
          overrides: { "sh-input-value": { text: "jav@", color: "$foreground" } },
        },
        t("sh-form-email-message", "Introduce un email válido.", { color: "$destructive", width: "fill" }),
      ],
    },
    { id: "sh-form-submit", type: "instance", ref: "sh-button", overrides: { "sh-button-label": { text: "Enviar" } } },
  ],
};

// ── Resizable ────────────────────────────────────────────────────────────────

const panel = (id: string, text: string, extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name: `Panel · ${text}`,
  width: "fill",
  height: "fill",
  layout: "horizontal",
  align: "center",
  justify: "center",
  padding: 24,
  ...extra,
  children: [t(`${id}-label`, text, { fontWeight: "$text.weight.semibold" })],
});

const resizable: JavNode = {
  id: "sh-resizable",
  type: "frame",
  name: "shadcn/Resizable",
  reusable: true,
  width: 448,
  height: 200,
  layout: "horizontal",
  radius: "$radius.lg",
  stroke: { color: "$border", width: 1 },
  clip: true,
  children: [
    panel("sh-resizable-one", "Uno"),
    {
      id: "sh-resizable-handle",
      type: "frame",
      name: "ResizableHandle",
      width: 1,
      height: "fill",
      layout: "vertical",
      align: "center",
      justify: "center",
      fill: "$border",
      children: [
        {
          id: "sh-resizable-grip",
          type: "frame",
          name: "Grip",
          width: 12,
          height: 16,
          layout: "horizontal",
          align: "center",
          justify: "center",
          radius: 2,
          fill: "$border",
          stroke: { color: "$border", width: 1 },
          children: [icon("sh-resizable-grip-icon", "grip-vertical", 10)],
        },
      ],
    },
    {
      id: "sh-resizable-right",
      type: "frame",
      name: "PanelGroup vertical",
      width: "fill",
      height: "fill",
      layout: "vertical",
      children: [
        panel("sh-resizable-two", "Dos", { height: 50 }),
        { id: "sh-resizable-handle-2", type: "frame", name: "ResizableHandle", width: "fill", height: 1, fill: "$border" },
        panel("sh-resizable-three", "Tres"),
      ],
    },
  ],
};

/** Componentes de formularios, en el orden en que aparecen en el kit. */
export const SHADCN_FORMS = {
  label: labelControl,
  radioGroup,
  slider,
  toggle: toggleOff,
  toggleOn,
  toggleOutline,
  toggleGroup,
  inputOtp,
  calendar,
  datePicker,
  combobox,
  buttonGroup,
  inputGroup: inputGroupSearch,
  inputGroupUrl,
  inputGroupButton,
  form,
  resizable,
};
