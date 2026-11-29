import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, box, button, CARD, con, disc, display, layers, lin, mono, monogram, oval, photo, rad, shadows, spacer, stage } from "./kit.ts";

/**
 * Especiales de Arc (Pro) que cambian de forma: Wallet Stack, Share Sheet, Holo Card, Now Playing,
 * Voice Recorder, Booking Pill, Action Morph y Morph Nav. Cada póster muestra el estado más rico
 * (abierto, desplegado) y deja un rastro del anterior cuando ayuda a leer el gesto.
 */

// Wallet Stack: tarjetas en abanico (rotadas) y una levantada con su actividad debajo.
const WALLET: [string[], string, string][] = [
  [["#2B2B2B", "#0B0B0B"], "Personal", "•••• 4242"],
  [["#7747FF", "#3B1F9E"], "Viajes", "•••• 0817"],
  [["#0DB879", "#076A47"], "Equipo", "•••• 5530"],
];
const walletCard = (id: string, i: number, x: number, y: number, rotation: number): JavNode => {
  const [stops, name, num] = WALLET[i];
  return box(id, x, y, 250, 156, { layout: "vertical", justify: "between", padding: 18, radius: "$arc.radius.control", rotation, fill: layers(rad(["rgba(255,255,255,0.22)", "rgba(255,255,255,0)"], [0.15, 0], [0.7, 0.8]), lin(stops, 135)), shadow: SHADOW_FLOATING, children: [line(`${id}-top`, 0, [medium(`${id}-name`, name, { color: "#FFFFFF", width: "fill" }), icon(`${id}-nfc`, "nfc", 18, "rgba(255,255,255,0.8)")], { width: "fill" }), mono(`${id}-num`, num, { fontSize: 14, color: "rgba(255,255,255,0.85)" })] });
};
const walletStack = stage("arc-wallet-stack", "Arc/WalletStack", 380, 420, [
  walletCard("arc-wallet-stack-c0", 0, 40, 40, -9),
  walletCard("arc-wallet-stack-c2", 2, 92, 34, 8),
  walletCard("arc-wallet-stack-c1", 1, 65, 22, 0),
  at(col("arc-wallet-stack-activity", 2, [
    small("arc-wallet-stack-activity-t", "Actividad · Viajes", { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }),
    ...[["plane", "Iberia", "−186,40 €"], ["bed", "Hotel Arts", "−312,00 €"], ["train-front", "Renfe", "−48,90 €"]].map(([g, who, amount], i) =>
      line(`arc-wallet-stack-tx-${i}`, 10, [disc(`arc-wallet-stack-tx-${i}-i`, 28, "$arc.surface-muted", g, "$arc.foreground"), t(`arc-wallet-stack-tx-${i}-who`, who, { width: "fill" }), t(`arc-wallet-stack-tx-${i}-amt`, amount, { fontFamily: "$arc.font.mono", letterSpacing: 0 })], { width: "fill", height: 40 })),
  ], { width: 300, padding: 14, ...CARD, radius: 20 }), 40, 236),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Share Sheet: el botón ya abierto en su panel.
const shareSheet = col("arc-share-sheet", 14, [
  line("arc-share-sheet-head", 8, [medium("arc-share-sheet-title", "Compartir «Plan Q3»", { width: "fill" }), icon("arc-share-sheet-x", "x", 16)], { width: "fill" }),
  line("arc-share-sheet-link", 8, [icon("arc-share-sheet-link-i", "link", 15), t("arc-share-sheet-link-url", "arc.app/d/plan-q3", { width: "fill", color: "$arc.text-secondary", maxLines: 1 }), button("arc-share-sheet-copy", "arc-button-sm", "Copiar")], { width: "fill", padding: [6, 6, 6, 12], radius: 14, fill: "$arc.surface-muted" }),
  line("arc-share-sheet-access", 8, [icon("arc-share-sheet-access-i", "globe", 15), t("arc-share-sheet-access-t", "Cualquiera con el enlace", { width: "fill" }), small("arc-share-sheet-access-v", "Puede ver"), icon("arc-share-sheet-access-c", "chevron-down", 14)], { width: "fill" }),
  line("arc-share-sheet-channels", 10, [["S", "#4A154B", "Slack"], ["M", "#0562EF", "Correo"], ["L", "#5E6AD2", "Linear"], ["N", "$arc.foreground", "Notion"]].map(([l, c, n], i) => col(`arc-share-sheet-ch-${i}`, 6, [monogram(`arc-share-sheet-ch-${i}-m`, l, c, 40, "#FFFFFF", 12), small(`arc-share-sheet-ch-${i}-t`, n)], { width: "fill", align: "center" })), { width: "fill" }),
  line("arc-share-sheet-people", 10, [{ id: "arc-share-sheet-avatars", type: "instance", ref: "arc-avatar-group" }, small("arc-share-sheet-people-t", "Lucía, Andrés y 3 más ya tienen acceso", { width: "fill" })], { width: "fill", padding: [12, 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
], { name: "Arc/ShareSheet", reusable: true, width: 380, padding: 18, ...CARD, shadow: SHADOW_FLOATING });

// Holo Card: ligeramente girada, con la lámina holográfica (degradado angular en modo «color-dodge»).
const holoCard = stage("arc-holo-card", "Arc/HoloCard", 360, 420, [
  box("arc-holo-card-card", 50, 50, 260, 330, {
    layout: "none", radius: 22, rotation: -6, clip: true, fill: lin(["#1C1B2E", "#2D2A4A"], 160), shadow: shadows({ x: 12, y: 26, blur: 40, color: "rgba(30,20,80,0.35)" }, { x: 0, y: 2, blur: 6, color: "rgba(0,0,0,0.2)" }),
    children: [
      box("arc-holo-card-foil", 0, 0, 260, 330, { fill: con(["#FF9AD5", "#9AE6FF", "#C2FFB0", "#FFE59A", "#C7A8FF", "#FF9AD5"], 30), opacity: 0.55, blendMode: "color-dodge" }),
      box("arc-holo-card-glare", 0, 0, 260, 330, { fill: rad(["rgba(255,255,255,0.55)", "rgba(255,255,255,0)"], [0.72, 0.22], [0.6, 0.45]) }),
      at(monogram("arc-holo-card-mark", "A", "rgba(255,255,255,0.18)", 40), 22, 22),
      at(small("arc-holo-card-tier", "MIEMBRO FUNDADOR", { color: "rgba(255,255,255,0.8)", letterSpacing: 1.2, fontWeight: "$arc.text.weight.medium" }), 22, 230),
      at(display("arc-holo-card-name", "Lucía Campos", 24, { color: "#FFFFFF" }), 22, 250),
      at(mono("arc-holo-card-no", "Nº 0042 · desde 2024", { color: "rgba(255,255,255,0.7)" }), 22, 288),
    ],
  }),
], { fill: rad(["$arc.accent-tint", "$arc.surface-muted"], [0.5, 0.45], [0.7, 0.7]), radius: "$arc.radius.panel" });

// Now Playing: el reproductor completo; el mini reproductor del que nace queda como sombra abajo.
const nowPlaying = col("arc-now-playing", 16, [
  box("arc-now-playing-cover", 0, 0, 0, 280, { width: "fill", radius: 20, fill: photo(6), shadow: SHADOW_RAISED }),
  line("arc-now-playing-meta", 8, [col("arc-now-playing-copy", 2, [medium("arc-now-playing-song", "Luz de agosto", { fontSize: "$arc.text.size.lg" }), t("arc-now-playing-artist", "Marea Baja", { color: "$arc.text-secondary" })], { width: "fill" }), disc("arc-now-playing-like", 32, "$arc.surface-muted", "heart", "$arc.foreground")], { width: "fill" }),
  col("arc-now-playing-scrub", 6, [line("arc-now-playing-track", 0, [box("arc-now-playing-done", 0, 0, 120, 4, { radius: 999, fill: "$arc.foreground" })], { width: "fill", height: 4, radius: 999, fill: "$arc.control-track" }), line("arc-now-playing-times", 0, [mono("arc-now-playing-at", "1:24", { color: "$arc.text-muted", width: "fill" }), mono("arc-now-playing-left", "−2:11", { color: "$arc.text-muted" })], { width: "fill" })], { width: "fill" }),
  line("arc-now-playing-controls", 28, [icon("arc-now-playing-prev", "skip-back", 24, "$arc.foreground"), disc("arc-now-playing-play", 56, "$arc.foreground", "pause", "$arc.background"), icon("arc-now-playing-next", "skip-forward", 24, "$arc.foreground")], { width: "fill", justify: "center" }),
], { name: "Arc/NowPlaying", reusable: true, width: 340, padding: "$arc.space.5", ...CARD, radius: "$arc.radius.surface", shadow: SHADOW_FLOATING });

// Voice Recorder: grabando, con la forma de onda en vivo (barras) y el botón de parar.
const WAVE = [6, 10, 18, 28, 16, 34, 22, 40, 26, 14, 30, 44, 24, 12, 20, 36, 18, 8, 14, 26, 10, 6];
const voiceRecorder = col("arc-voice-recorder", 14, [
  line("arc-voice-recorder-head", 8, [oval("arc-voice-recorder-rec", 0, 0, 8, 8, "$arc.danger"), small("arc-voice-recorder-state", "Grabando", { fontWeight: "$arc.text.weight.medium", color: "$arc.danger", width: "fill" }), mono("arc-voice-recorder-time", "0:17", { fontSize: 13 })], { width: "fill" }),
  line("arc-voice-recorder-wave", 3, WAVE.map((h, i) => box(`arc-voice-recorder-bar-${i}`, 0, 0, 4, h, { radius: 999, fill: i < 15 ? "$arc.foreground" : "$arc.border-strong" })), { width: "fill", height: 48, justify: "center" }),
  line("arc-voice-recorder-actions", 0, [disc("arc-voice-recorder-trash", 40, "$arc.surface-muted", "trash-2", "$arc.text-secondary"), spacer("arc-voice-recorder-s1"), disc("arc-voice-recorder-stop", 56, "$arc.danger", "square", "#FFFFFF"), spacer("arc-voice-recorder-s2"), disc("arc-voice-recorder-send", 40, "$arc.accent", "arrow-up", "$arc.accent-foreground")], { width: "fill" }),
], { name: "Arc/VoiceRecorder", reusable: true, width: 340, padding: 18, ...CARD });

// Booking Pill: la píldora en el paso de la hora, con lo ya elegido resumido a la izquierda.
const bookingPill = col("arc-booking-pill", 12, [
  line("arc-booking-pill-summary", 8, [line("arc-booking-pill-party", 4, [icon("arc-booking-pill-party-i", "users", 13), small("arc-booking-pill-party-t", "4 personas", { color: "$arc.foreground" })]), small("arc-booking-pill-dot", "·"), line("arc-booking-pill-date", 4, [icon("arc-booking-pill-date-i", "calendar", 13), small("arc-booking-pill-date-t", "Vie 14 nov", { color: "$arc.foreground" })]), spacer("arc-booking-pill-s"), small("arc-booking-pill-step", "3 de 4")], { width: "fill" }),
  line("arc-booking-pill-times", 6, ["20:00", "20:30", "21:00", "21:30"].map((h, i) => line(`arc-booking-pill-h-${i}`, 0, [t(`arc-booking-pill-h-${i}-t`, h, { fontFamily: "$arc.font.mono", letterSpacing: 0, color: i === 2 ? "$arc.background" : i === 3 ? "$arc.text-muted" : "$arc.foreground", ...(i === 3 ? { textDecoration: "line-through" as const } : {}) })], { width: "fill", height: 40, justify: "center", radius: 999, ...(i === 2 ? { fill: "$arc.foreground" } : { fill: "$arc.surface-muted" }) })), { width: "fill" }),
], { name: "Arc/BookingPill", reusable: true, width: 380, padding: [14, 14, 14, 18], radius: 30, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED });

// Action Morph: el botón flotante convertido en menú de acciones rápidas; el botón original queda debajo.
const actionMorph = stage("arc-action-morph", "Arc/ActionMorph", 340, 340, [
  at(col("arc-action-morph-menu", 2, [
    ...[["file-text", "Nota rápida"], ["calendar-plus", "Evento"], ["check-square", "Tarea"], ["link", "Guardar enlace"]].map(([g, text], i) =>
      line(`arc-action-morph-row-${i}`, 10, [disc(`arc-action-morph-row-${i}-i`, 30, i === 2 ? "$arc.accent-subtle" : "$arc.surface-muted", g, i === 2 ? "$arc.accent-strong" : "$arc.foreground"), t(`arc-action-morph-row-${i}-t`, text, { width: "fill" }), ...(i === 2 ? [icon(`arc-action-morph-row-${i}-go`, "arrow-right", 14)] : [])], { width: "fill", height: 44, padding: [0, 8], radius: 14, ...(i === 2 ? { fill: "$arc.surface-muted" } : {}) })),
  ], { width: 220, padding: 6, radius: 22, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }), 90, 40),
  { ...disc("arc-action-morph-fab", 52, "$arc.foreground", "x", "$arc.background", { shadow: SHADOW_RAISED }), x: 258, y: 262 },
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Morph Nav: la barra se ha convertido en un menú rico bajo «Producto».
const morphNav = col("arc-morph-nav", 0, [
  line("arc-morph-nav-bar", "$arc.space.5", [monogram("arc-morph-nav-logo", "A", "$arc.foreground", 26, "$arc.background", 8), ...["Producto", "Precios", "Docs"].map((x, i) => t(`arc-morph-nav-link-${i}`, x, { color: i === 0 ? "$arc.foreground" : "$arc.text-secondary", ...(i === 0 ? { fontWeight: "$arc.text.weight.medium" } : {}) })), spacer("arc-morph-nav-s"), icon("arc-morph-nav-search", "search", 16)], { width: "fill", height: 52, padding: [0, 16] }),
  line("arc-morph-nav-panel", 10, [
    ...[["layout-grid", "Lienzo", "Diseña con tu equipo"], ["sparkles", "Agentes", "Delega tareas a la IA"], ["git-branch", "Versiones", "Ramas para cada idea"]].map(([g, a, b], i) =>
      col(`arc-morph-nav-item-${i}`, 8, [disc(`arc-morph-nav-item-${i}-i`, 32, i === 0 ? "$arc.accent-subtle" : "$arc.surface-muted", g, i === 0 ? "$arc.accent-strong" : "$arc.foreground", { radius: 10 }), small(`arc-morph-nav-item-${i}-a`, a, { fontWeight: "$arc.text.weight.medium", color: "$arc.foreground" }), small(`arc-morph-nav-item-${i}-b`, b, { width: "fill" })], { width: "fill", padding: 12, radius: 16, ...(i === 0 ? { fill: "$arc.surface-muted" } : {}) })),
  ], { width: "fill", padding: [4, 8, 8, 8] }),
], { name: "Arc/MorphNav", reusable: true, width: 520, radius: 24, fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING });

export const ARC_SPECIAL_MORPHS = { walletStack, shareSheet, holoCard, nowPlaying, voiceRecorder, bookingPill, actionMorph, morphNav };
