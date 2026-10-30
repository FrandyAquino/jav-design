import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, small, t } from "../parts.ts";
import { at, band, box, CARD, con, disc, display, lin, mono, oval, rad, shadows, spacer, stage } from "./kit.ts";

/**
 * Diales, ruedas y texto animado de Arc en reposo: Activity Rings, Time Dial, Date Reel, Keycap Keyboard,
 * Slot Text (libre), Sand Text y Typewriter Terminal. Cada uno se ve en el instante que mejor explica su
 * movimiento: anillos dando la segunda vuelta, carretes a medio girar, arena cayendo, texto a medio escribir.
 */

const rnd = (n: number) => Math.round(n * 10) / 10;

// Activity Rings: tres anillos (degradado angular + agujero); el de «De pie» pasa del 100 % y traza otra vuelta.
const RINGS: [string, string, string, string, number][] = [
  ["Moverse", "412/500 kcal", "#F15F55", "#B92C27", 0.82],
  ["Ejercicio", "28/30 min", "#0DB879", "#087C54", 0.93],
  ["De pie", "12/10 h", "#0562EF", "#074DB7", 1.2],
];
const ringFill = (c: string, dark: string, p: number) => (p <= 1 ? con([...band(c, 0, p), ...band("$arc.track", p, 1)]) : con([...band(dark, 0, p - 1), { color: c, position: p - 1 }, { color: c, position: 1 }]));
const nestRings = (i: number): JavNode => {
  const [, , c, dark, p] = RINGS[i];
  const size = 188 - i * 52;
  const hole = size - 32;
  const inner = i < 2 ? [nestRings(i + 1)] : [col("arc-activity-rings-center", 0, [display("arc-activity-rings-pct", "92 %", 20), small("arc-activity-rings-day", "Hoy")], { align: "center" })];
  return box(`arc-activity-rings-r${i}`, 0, 0, size, size, { layout: "horizontal", align: "center", justify: "center", radius: 999, fill: ringFill(c, dark, p), children: [box(`arc-activity-rings-h${i}`, 0, 0, hole, hole, { layout: "horizontal", align: "center", justify: "center", radius: 999, fill: "$arc.surface", children: inner })] });
};
const activityRings = line("arc-activity-rings", 24, [
  nestRings(0),
  col("arc-activity-rings-legend", 14, RINGS.map(([name, value, c], i) => line(`arc-activity-rings-l${i}`, 10, [oval(`arc-activity-rings-l${i}-dot`, 0, 0, 10, 10, c), col(`arc-activity-rings-l${i}-copy`, 0, [small(`arc-activity-rings-l${i}-n`, name), medium(`arc-activity-rings-l${i}-v`, value, { fontFamily: "$arc.font.mono", letterSpacing: 0 })])])), { width: 150 }),
], { name: "Arc/ActivityRings", reusable: true, padding: 24, ...CARD });

// Time Dial: esfera de 24 h con marcas cada 2 h, la aguja en las 16:00 y qué ciudades están trabajando.
const DIAL = 200;
const ticks: JavNode[] = Array.from({ length: 12 }, (_, i) => {
  const a = (i * 30 - 90) * (Math.PI / 180);
  const r = DIAL / 2 - 14;
  return box(`arc-time-dial-tick-${i}`, rnd(DIAL / 2 + Math.cos(a) * r - 1.5), rnd(DIAL / 2 + Math.sin(a) * r - 6), 3, 12, { radius: 2, rotation: i * 30, fill: i % 3 === 0 ? "$arc.foreground" : "$arc.border-strong" });
});
const CITIES: [string, string, boolean][] = [["Madrid", "16:00", true], ["Nueva York", "10:00", true], ["São Paulo", "12:00", true], ["Tokio", "00:00", false]];
const timeDial = line("arc-time-dial", 24, [
  box("arc-time-dial-face", 0, 0, DIAL, DIAL, {
    layout: "none", radius: 999, fill: con([...band("$arc.accent-subtle", 0, 0.375), ...band("$arc.surface-muted", 0.375, 1)], 135), stroke: { color: "$arc.border", width: 1 },
    children: [
      ...ticks,
      box("arc-time-dial-hand", 98, 30, 4, 140, { radius: 2, rotation: 240, fill: lin([...band("$arc.accent", 0, 0.5), ...band("rgba(0,0,0,0)", 0.5, 1)], 180) }),
      oval("arc-time-dial-hub", 90, 90, 20, 20, "$arc.surface", { stroke: { color: "$arc.accent", width: 3 } }),
      at(display("arc-time-dial-time", "16:00", 22, { textAlign: "center", width: 80 }), 60, 48),
    ],
  }),
  col("arc-time-dial-cities", 10, [
    small("arc-time-dial-cities-t", "Tu equipo a esta hora", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }),
    ...CITIES.map(([city, hour, on], i) => line(`arc-time-dial-c${i}`, 8, [icon(`arc-time-dial-c${i}-i`, on ? "sun" : "moon", 14, on ? "$arc.warning" : "$arc.text-muted"), t(`arc-time-dial-c${i}-n`, city, { width: "fill", color: on ? "$arc.foreground" : "$arc.text-muted" }), mono(`arc-time-dial-c${i}-h`, hour, { color: on ? "$arc.foreground" : "$arc.text-muted" })], { width: "fill" })),
  ], { width: 190 }),
], { name: "Arc/TimeDial", reusable: true, padding: 24, ...CARD });

// Date Reel: tres ruedas; las filas se encogen y se apagan lejos de la banda central (la curvatura).
const REELS: [string, string[], number][] = [["dia", ["Lun 10 nov", "Mar 11 nov", "Hoy", "Jue 13 nov", "Vie 14 nov"], 150], ["hora", ["7", "8", "9", "10", "11"], 60], ["min", ["15", "30", "45", "00", "15"], 60]];
const CURVE: [number, number][] = [[12, 0.3], [15, 0.6], [18, 1], [15, 0.6], [12, 0.3]];
const dateReel = stage("arc-date-reel", "Arc/DateReel", 340, 240, [
  box("arc-date-reel-band", 16, 100, 308, 40, { radius: 12, fill: "$arc.surface-muted" }),
  at(line("arc-date-reel-cols", 8, REELS.map(([id, rows, w]) => col(`arc-date-reel-${id}`, 0, rows.map((x, i) => line(`arc-date-reel-${id}-${i}`, 0, [t(`arc-date-reel-${id}-${i}-t`, x, { fontSize: CURVE[i][0], color: "$arc.foreground", opacity: CURVE[i][1], ...(i === 2 ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { width: "fill", height: i === 2 ? 40 : i === 1 || i === 3 ? 38 : 32, justify: id === "dia" ? "end" : "center" })), { width: w }))), 30, 24),
  box("arc-date-reel-fade-top", 0, 0, 340, 56, { fill: lin(["$arc.surface", "rgba(0,0,0,0)"], 180) }),
  box("arc-date-reel-fade-bottom", 0, 184, 340, 56, { fill: lin(["rgba(0,0,0,0)", "$arc.surface"], 180) }),
], { ...CARD, fill: "$arc.surface" });

// Keycap Keyboard: teclas con cara en degradado y canto (sombra dura); la que se pulsa está hundida y encendida.
const keycap = (id: string, ch: string, on = false, w = 44): JavNode =>
  box(id, 0, 0, w, 44, {
    layout: "horizontal", align: "center", justify: "center", radius: 10,
    fill: on ? lin(["$arc.accent", "$arc.accent-strong"], 180) : lin(["$arc.surface", "$arc.surface-muted"], 180),
    stroke: { color: on ? "$arc.accent-strong" : "$arc.border", width: 1 },
    shadow: on ? shadows({ x: 0, y: 1, blur: 0, color: "$arc.accent-strong" }, { x: 0, y: 0, blur: 14, color: "$arc.accent-subtle" }) : shadows({ x: 0, y: 4, blur: 0, color: "$arc.border-strong" }, { x: 0, y: 6, blur: 8, color: "rgba(0,0,0,0.08)" }),
    children: [t(`${id}-t`, ch, { fontFamily: "$arc.font.mono", letterSpacing: 0, fontWeight: "$arc.text.weight.medium", color: on ? "$arc.accent-foreground" : "$arc.foreground" })],
  });
const KEYS = ["QWERTYU", "ASDFGHJ", "ZXCVBNM"];
const keycapKeyboard = col("arc-keycap-keyboard", 18, [
  line("arc-keycap-keyboard-out", 2, [display("arc-keycap-keyboard-typed", "Hola, mun", 28), box("arc-keycap-keyboard-caret", 0, 0, 2, 30, { fill: "$arc.accent" })], { width: "fill", justify: "center" }),
  col("arc-keycap-keyboard-board", 10, KEYS.map((row, r) => line(`arc-keycap-keyboard-r${r}`, 8, [...row].map((ch) => keycap(`arc-keycap-keyboard-k-${ch.toLowerCase()}`, ch, ch === "N")), { padding: [0, 0, 0, r * 14] })), { padding: 16, radius: 20, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
], { name: "Arc/KeycapKeyboard", reusable: true, align: "center", padding: 24, ...CARD });

// Slot Text: cada carácter es un carrete; los últimos aún giran (dos dígitos a medias y algo de desenfoque).
const reel = (id: string, now: string, prev: string, phase: number, w = now === "." ? 16 : 34): JavNode =>
  box(id, 0, 0, w, 64, {
    layout: "none", clip: true,
    children: [col(`${id}-strip`, 0, [prev, now].map((d, i) => line(`${id}-${i}`, 0, [display(`${id}-${i}-t`, d, 52, { lineHeight: 1 })], { width: w, height: 64, justify: "center" })), { x: 0, y: Math.round(-64 * phase), ...(phase < 1 ? { blur: 1.5 } : {}) })],
  });
const SLOT: [string, string, number][] = [["1", "1", 1], ["2", "1", 1], [".", ".", 1], ["4", "3", 1], ["8", "7", 1], ["0", "9", 0.45]];
const slotText = col("arc-slot-text", 6, [
  small("arc-slot-text-label", "Ingresos este mes"),
  line("arc-slot-text-value", 0, [...SLOT.map(([n, p, ph], i) => reel(`arc-slot-text-reel-${i}`, n, p, ph)), display("arc-slot-text-unit", " €", 52, { lineHeight: 1, color: "$arc.text-muted" })]),
  line("arc-slot-text-delta", 4, [icon("arc-slot-text-delta-i", "trending-up", 14, "$arc.success"), small("arc-slot-text-delta-t", "+8,2 % frente a octubre", { color: "$arc.success" })]),
], { name: "Arc/SlotText", reusable: true, padding: 24, ...CARD });

// Sand Text: el titular de arena con granos cayendo, un montón a los pies y el hueco que deja el cursor.
const GRAINS: [number, number, number][] = [[96, 20, 4], [120, 34, 3], [150, 14, 3], [178, 40, 4], [206, 22, 3], [236, 8, 2], [262, 30, 3], [290, 18, 4], [318, 44, 3], [344, 12, 2], [372, 32, 3], [398, 24, 4], [140, 56, 2], [330, 60, 2]];
const sandText = stage("arc-sand-text", "Arc/SandText", 520, 260, [
  ...GRAINS.map(([x, y, s], i) => oval(`arc-sand-text-g${i}`, x, y, s, s, i % 3 ? "#D9A45B" : "#B98236")),
  at(display("arc-sand-text-word", "Arena", 112, { color: "#D19A4E", letterSpacing: -4, textAlign: "center", width: 520 }), 0, 64),
  oval("arc-sand-text-dig", 300, 110, 60, 44, "#F6EBDD", { blur: 4 }),
  oval("arc-sand-text-pile", 60, 214, 400, 60, rad(["#E3B877", "rgba(227,184,119,0)"], [0.5, 0.5], [0.5, 0.5])),
  at(icon("arc-sand-text-cursor", "mouse-pointer-2", 20, "#6B4A1E"), 340, 140),
], { fill: lin(["#FBF4EA", "#F3E5D1"], 180), radius: "$arc.radius.panel" });

// Typewriter Terminal: sesión a medio escribir, con colores de shell, barra de progreso, spinner y controles.
const TERM: [string, string][] = [
  ["❯ npx arc add dock glass-menu", "#F2F2F2"],
  ["✔ Registro resuelto · 2 componentes", "#4CD676"],
  ["  components/arc/dock.tsx", "#8C8C8C"],
  ["  components/arc/glass-menu.tsx", "#8C8C8C"],
  ["████████████████░░░░  80 %", "#4FC9FE"],
  ["⠹ Instalando dependencias…", "#FFB90E"],
];
const typewriterTerminal = col("arc-typewriter-terminal", 0, [
  line("arc-typewriter-terminal-bar", 6, [...["#FF5F57", "#FEBC2E", "#28C840"].map((c, i) => oval(`arc-typewriter-terminal-dot-${i}`, 0, 0, 11, 11, c)), spacer("arc-typewriter-terminal-s"), mono("arc-typewriter-terminal-title", "zsh · ~/lumen", { color: "#8C8C8C" }), spacer("arc-typewriter-terminal-s2")], { width: "fill", height: 38, padding: [0, 14] }),
  col("arc-typewriter-terminal-body", 6, [
    ...TERM.map(([text, c], i) => mono(`arc-typewriter-terminal-l${i}`, text, { fontSize: 13, color: c })),
    line("arc-typewriter-terminal-typing", 2, [mono("arc-typewriter-terminal-typed", "❯ npm run d", { fontSize: 13, color: "#F2F2F2" }), box("arc-typewriter-terminal-caret", 0, 0, 8, 16, { fill: "#F2F2F2" })]),
  ], { width: "fill", padding: [6, 18, 16, 18] }),
  line("arc-typewriter-terminal-controls", 12, [
    icon("arc-typewriter-terminal-pause", "pause", 15, "#F2F2F2"),
    line("arc-typewriter-terminal-scrub", 0, [box("arc-typewriter-terminal-scrub-fill", 0, 0, 230, 4, { radius: 999, fill: "#F2F2F2" })], { width: "fill", height: 4, radius: 999, fill: "#353535" }),
    mono("arc-typewriter-terminal-time", "0:07", { color: "#8C8C8C" }),
    icon("arc-typewriter-terminal-replay", "rotate-ccw", 15, "#8C8C8C"),
  ], { width: "fill", height: 44, padding: [0, 16], stroke: { color: "#2B2B2B", width: 1, sides: ["top"] } }),
], { name: "Arc/TypewriterTerminal", reusable: true, width: 480, radius: 20, clip: true, fill: "#141414", stroke: { color: "#2B2B2B", width: 1 }, shadow: SHADOW_FLOATING });

export const ARC_SPECIAL_DIALS = { activityRings, timeDial, dateReel, keycapKeyboard, slotText, sandText, typewriterTerminal };
