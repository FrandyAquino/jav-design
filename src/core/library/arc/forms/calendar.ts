import type { JavNode } from "../../../model/types.ts";
import { use, button } from "../blocks/shell.ts";
import { col, icon, label, line, medium, SHADOW_FLOATING, shell, small, t } from "../parts.ts";
import { box, card, floating, iconBtn, root, rule } from "./kit.ts";

/**
 * Fechas y horas de Arc: Calendar (mes compacto), Date Picker (abierto), Date Range Picker (dos meses con
 * atajos) y Time Picker. Los dos pickers reutilizan el calendario como instancia y cambian días por overrides.
 */

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const CELL = 36;

/** 35 casillas (5 semanas, lunes primero) del mes; las de fuera llevan `outside`. */
function weeks(year: number, month: number): { n: number; outside: boolean }[] {
  const lead = (new Date(year, month, 1).getDay() + 6) % 7;
  return Array.from({ length: 35 }, (_, i) => {
    const d = new Date(year, month, 1 - lead + i);
    return { n: d.getDate(), outside: d.getMonth() !== month };
  });
}

const title = (year: number, month: number) => `${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} ${year}`;

type DayStyle = "selected" | "range" | "today" | "outside" | "plain";

const DAY_INK: Record<DayStyle, string> = { selected: "$arc.accent-foreground", range: "$arc.foreground", today: "$arc.foreground", outside: "$arc.text-muted", plain: "$arc.foreground" };

const day = (id: string, n: number, style: DayStyle): JavNode =>
  line(id, 0, [t(`${id}-t`, String(n), { color: DAY_INK[style], letterSpacing: 0, textAlign: "center", ...(style === "selected" || style === "today" ? { fontWeight: "$arc.text.weight.medium" } : {}) })], {
    name: String(n),
    width: CELL,
    height: CELL,
    justify: "center",
    radius: "$arc.radius.pill",
    ...(style === "selected" ? { fill: "$arc.accent" } : style === "today" ? { stroke: { color: "$arc.border-strong", width: 1 } } : {}),
  });

/** Calendario base: octubre de 2026, hoy el 30 y el 14 elegido. */
function calendar(id: string): JavNode {
  const cells = weeks(2026, 9);
  const styleOf = (c: { n: number; outside: boolean }): DayStyle => (c.outside ? "outside" : c.n === 14 ? "selected" : c.n === 30 ? "today" : "plain");
  return col(
    id,
    0,
    [
      line(`${id}-header`, "$arc.space.3", [
        medium(`${id}-title`, title(2026, 9), { fontSize: "$arc.text.size.base", width: "fill" }),
        line(`${id}-nav`, 2, [
          line(`${id}-today`, 0, [medium(`${id}-today-t`, "Hoy")], { name: "Hoy", height: 32, padding: [0, 11], radius: 12 }),
          iconBtn(`${id}-prev`, "chevron-left"),
          iconBtn(`${id}-next`, "chevron-right"),
        ]),
      ], { width: "fill", height: 34, padding: [0, 0, 0, 2] }),
      line(`${id}-weekdays`, 4, ["L", "M", "X", "J", "V", "S", "D"].map((d, i) => small(`${id}-wd${i}`, d, { fontWeight: "$arc.text.weight.medium", width: CELL, textAlign: "center", lineHeight: 2 })), { padding: [14, 0, 6, 0] }),
      col(`${id}-grid`, 4, [0, 1, 2, 3, 4].map((w) => line(`${id}-w${w}`, 4, cells.slice(w * 7, w * 7 + 7).map((c, i) => day(`${id}-d${w * 7 + i}`, c.n, styleOf(c))))), { name: "Mes" }),
    ],
    root("Calendar", { padding: "$arc.space.4", ...card() }),
  );
}

const calendarBase = calendar("arc-calendar");

/** Overrides de la instancia de calendario para pintar otro mes con días elegidos o en rango. */
function monthOverrides(year: number, month: number, styleOf: (n: number, outside: boolean) => DayStyle): Record<string, Record<string, unknown>> {
  const o: Record<string, Record<string, unknown>> = { "arc-calendar-title": { text: title(year, month) } };
  weeks(year, month).forEach((c, i) => {
    const s = styleOf(c.n, c.outside);
    const cell = `arc-calendar-d${i}`;
    o[`${cell}-t`] = { text: String(c.n), color: DAY_INK[s], fontWeight: s === "selected" ? "$arc.text.weight.medium" : "$arc.text.weight.regular" };
    o[cell] = s === "selected" ? { fill: "$arc.accent", stroke: { color: "$arc.accent", width: 0 } } : s === "range" ? { fill: "$arc.accent-subtle", stroke: { color: "$arc.accent-subtle", width: 0 } } : { fill: "rgba(0,0,0,0)", stroke: { color: "$arc.border-strong", width: 0 } };
  });
  return o;
}

const trigger = (id: string, text: string, glyph: string, width: number | "fill" = "fill"): JavNode =>
  shell(id, [icon(`${id}-icon`, glyph), t(`${id}-value`, text, { width: "fill" }), icon(`${id}-chevron`, "chevron-up")], { width, stroke: { color: "$arc.border-strong", width: 1 }, fill: "$arc.surface-muted" });

const datePicker = col(
  "arc-date-picker",
  "$arc.space.2",
  [
    label("arc-date-picker-label", "Fecha de entrega"),
    trigger("arc-date-picker-trigger", "14 de octubre de 2026", "calendar"),
    use("arc-date-picker-calendar", "arc-calendar", undefined, { shadow: SHADOW_FLOATING, fill: "$arc.surface-raised" }),
  ],
  root("DatePicker", { width: 308 }),
);

const inRange = (year: number, month: number) => (n: number, outside: boolean): DayStyle => {
  if (outside) return "outside";
  const v = year * 1000 + month * 50 + n;
  const from = 2026 * 1000 + 8 * 50 + 21;
  const to = 2026 * 1000 + 9 * 50 + 9;
  return v === from || v === to ? "selected" : v > from && v < to ? "range" : "plain";
};

const preset = (id: string, text: string, active = false): JavNode =>
  line(id, 0, [t(`${id}-t`, text, { color: active ? "$arc.foreground" : "$arc.text-secondary", ...(active ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { name: text, width: "fill", height: 34, padding: [0, 10], radius: 12, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const monthNoChrome = (id: string, year: number, month: number, hide: string): JavNode =>
  use(id, "arc-calendar", { ...monthOverrides(year, month, inRange(year, month)), "arc-calendar-today": { visible: false }, [`arc-calendar-${hide}`]: { visible: false } }, { stroke: { color: "$arc.border", width: 0 }, padding: 0 });

const dateRangePicker = col(
  "arc-date-range-picker",
  "$arc.space.2",
  [
    trigger("arc-date-range-picker-trigger", "21 sept – 9 oct 2026", "calendar-range", 300),
    line("arc-date-range-picker-panel", 0, [
      col("arc-date-range-picker-presets", 2, [
        preset("arc-date-range-picker-p1", "Hoy"),
        preset("arc-date-range-picker-p2", "Últimos 7 días"),
        preset("arc-date-range-picker-p3", "Últimos 30 días"),
        preset("arc-date-range-picker-p4", "Este mes"),
        preset("arc-date-range-picker-p5", "Personalizado", true),
      ], { width: 168, height: "fill", padding: "$arc.space.3", stroke: { color: "$arc.border", width: 1, sides: ["right"] } }),
      col("arc-date-range-picker-main", 0, [
        line("arc-date-range-picker-months", "$arc.space.6", [monthNoChrome("arc-date-range-picker-m1", 2026, 8, "next"), monthNoChrome("arc-date-range-picker-m2", 2026, 9, "prev")], { padding: "$arc.space.4", align: "start" }),
        line("arc-date-range-picker-footer", "$arc.space.2", [
          small("arc-date-range-picker-summary", "19 días seleccionados", { width: "fill" }),
          button("arc-date-range-picker-cancel", "arc-button-ghost", "Cancelar", { height: 36 }),
          button("arc-date-range-picker-apply", "arc-button-sm", "Aplicar"),
        ], { width: "fill", padding: ["$arc.space.3", "$arc.space.4"], stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
      ]),
    ], { align: "stretch", ...floating() }),
  ],
  root("DateRangePicker"),
);

const timeCol = (id: string, values: string[], sel: number): JavNode =>
  col(id, 2, values.map((v, i) => line(`${id}-${i}`, 0, [t(`${id}-${i}-t`, v, { fontFamily: "$arc.font.mono", letterSpacing: 0, color: i === sel ? "$arc.accent-foreground" : "$arc.text-secondary" })], { name: v, width: "fill", height: 34, justify: "center", radius: 12, ...(i === sel ? { fill: "$arc.accent" } : {}) })), { width: "fill" });

const timePicker = col(
  "arc-time-picker",
  "$arc.space.2",
  [
    label("arc-time-picker-label", "Hora de inicio"),
    trigger("arc-time-picker-trigger", "09:30", "clock"),
    col("arc-time-picker-panel", "$arc.space.2", [
      line("arc-time-picker-cols", 6, [timeCol("arc-time-picker-h", ["08", "09", "10", "11", "12"], 1), rule("arc-time-picker-sep", true, "$arc.border-subtle"), timeCol("arc-time-picker-m", ["00", "15", "30", "45"], 2)], { width: "fill", align: "start" }),
      line("arc-time-picker-foot", "$arc.space.2", [icon("arc-time-picker-tz-i", "globe", 14), small("arc-time-picker-tz", "Hora de Madrid (CET)", { width: "fill" }), box("arc-time-picker-gap", "Hueco", 1, 1)], { width: "fill", padding: [8, 6, 2, 6], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
    ], { width: "fill", padding: 6, ...floating() }),
  ],
  root("TimePicker", { width: 240 }),
);

export const ARC_FORMS_DATES = { calendar: calendarBase, datePicker, dateRangePicker, timePicker };
