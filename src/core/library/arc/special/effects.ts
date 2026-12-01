import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, band, box, button, CARD, con, disc, display, lin, mono, monogram, oval, photo, rad, shadows, spacer, stage } from "./kit.ts";

/**
 * Efectos de Arc (Pro) en un fotograma: Black Hole, Ink Fluid, Gravity Well, Page Curl, Sticker Peel,
 * Dot Grid, Orbit Menu, Orbit Logos y Prize Wheel. Simulaciones y físicas se congelan en su instante más
 * expresivo: elementos absorbidos a media caída, ondas como anillos punteados, ruleta recién parada.
 */

const rnd = (n: number) => Math.round(n * 10) / 10;

// Black Hole: dos filas ya absorbidas (pequeñas, giradas y apagadas) hacia la singularidad.
const ITEMS = ["Factura marzo.pdf", "Notas reunión.md", "Captura 14-10.png", "Presupuesto v3.xlsx"];
const blackHole = stage("arc-black-hole", "Arc/BlackHole", 420, 380, [
  at(col("arc-black-hole-list", 6, ITEMS.map((x, i) => line(`arc-black-hole-row-${i}`, 10, [icon(`arc-black-hole-row-${i}-i`, "file", 16), t(`arc-black-hole-row-${i}-t`, x, { width: "fill" })], { width: "fill", height: 44, padding: [0, 14], radius: 14, ...CARD, ...(i === 1 ? { width: 260, opacity: 0.85, rotation: 3 } : {}) })).filter((_, i) => i !== 2), { width: 300 }), 30, 30),
  oval("arc-black-hole-glow", 286, 120, 110, 110, rad(["rgba(119,71,255,0.55)", "rgba(119,71,255,0)"])),
  oval("arc-black-hole-core", 326, 160, 30, 30, "#050507", { shadow: shadows({ x: 0, y: 0, blur: 0, spread: 3, color: "rgba(167,139,255,0.7)" }, { x: 0, y: 0, blur: 18, spread: 4, color: "rgba(119,71,255,0.6)" }) }),
  box("arc-black-hole-fall-1", 210, 120, 150, 30, { radius: 10, rotation: 28, opacity: 0.55, ...CARD, fill: "$arc.surface", layout: "horizontal", align: "center", padding: [0, 10], children: [small("arc-black-hole-fall-1-t", ITEMS[2], { color: "$arc.foreground" })] }),
  box("arc-black-hole-fall-2", 290, 178, 70, 16, { radius: 6, rotation: 62, opacity: 0.3, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
  at(line("arc-black-hole-toast", 10, [icon("arc-black-hole-toast-i", "trash-2", 15, "$arc.background"), small("arc-black-hole-toast-t", "2 elementos eliminados", { color: "$arc.background", width: "fill" }), small("arc-black-hole-toast-undo", "Deshacer", { color: "$arc.background", fontWeight: "$arc.text.weight.medium", textDecoration: "underline" })], { width: 300, height: 44, padding: [0, 14], radius: 14, fill: "$arc.foreground", shadow: SHADOW_FLOATING }), 60, 306),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Ink Fluid: manchas de tinta muy desenfocadas detrás del titular, removidas hacia el cursor.
const INK: [number, number, number, number, string][] = [[40, 160, 300, 200, "#7747FF"], [260, 60, 280, 220, "#ED4E9D"], [420, 200, 260, 180, "#0562EF"], [180, 250, 220, 140, "#F3AD20"]];
const inkFluid = stage("arc-ink-fluid", "Arc/InkFluid", 720, 420, [
  ...INK.map(([x, y, w, h, c], i) => oval(`arc-ink-fluid-ink-${i}`, x, y, w, h, c, { blur: 60, opacity: 0.75, rotation: i * 25 })),
  at(col("arc-ink-fluid-copy", 18, [
    display("arc-ink-fluid-title", "Ideas que se mezclan solas", 52, { color: "#FFFFFF", textAlign: "center", width: 560 }),
    t("arc-ink-fluid-sub", "Mueve el cursor y la tinta te sigue. Déjala y vuelve a calmarse.", { fontSize: "$arc.text.size.lg", color: "rgba(255,255,255,0.75)", textAlign: "center", width: 560 }),
  ], { align: "center" }), 80, 130),
  at(icon("arc-ink-fluid-cursor", "mouse-pointer-2", 22, "#FFFFFF"), 470, 300),
], { fill: "#0B0A12", radius: "$arc.radius.panel" });

// Gravity Well: rejilla de baldosas que se encogen y se desplazan hacia el cursor (el pozo).
const WELL = { x: 300, y: 170 };
const gravityTiles: JavNode[] = [];
for (let r = 0; r < 4; r++) for (let c = 0; c < 6; c++) {
  const cx = 60 + c * 96, cy = 50 + r * 90;
  const dx = WELL.x - cx, dy = WELL.y - cy, d = Math.hypot(dx, dy);
  const pull = Math.max(0, 1 - d / 320);
  const s = rnd(64 * (1 - pull * 0.45));
  gravityTiles.push(box(`arc-gravity-well-t${r}${c}`, rnd(cx + dx * pull * 0.35 - s / 2), rnd(cy + dy * pull * 0.35 - s / 2), s, s, { radius: 14, rotation: rnd(Math.atan2(dy, dx) * pull * 12), fill: pull > 0.5 ? "$arc.accent-tint" : "$arc.surface", opacity: rnd(0.5 + pull * 0.5), stroke: { color: pull > 0.5 ? "$arc.accent-tint-border" : "$arc.border", width: 1 } }));
}
const gravityWell = stage("arc-gravity-well", "Arc/GravityWell", 600, 380, [
  ...gravityTiles,
  oval("arc-gravity-well-pulse", WELL.x - 60, WELL.y - 60, 120, 120, "rgba(0,0,0,0)", { stroke: { color: "$arc.accent-tint-border", width: 2 } }),
  at(icon("arc-gravity-well-cursor", "mouse-pointer-2", 20, "$arc.foreground"), WELL.x - 2, WELL.y - 2),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Página doblada: la esquina como un cuadrado con degradado de corte duro (solapa | mesa).
const curl = (id: string, x: number, y: number, size: number, desk: string): JavNode =>
  box(id, x, y, size, size, { fill: lin([{ color: "#FFFFFF", position: 0 }, { color: "#D9D6CF", position: 0.48 }, { color: "#BDB8AE", position: 0.5 }, { color: desk, position: 0.5 }, { color: desk, position: 1 }], 135) });

const pageCurl = stage("arc-page-curl", "Arc/PageCurl", 600, 400, [
  box("arc-page-curl-left", 40, 40, 260, 320, {
    layout: "vertical", gap: 10, padding: 24, radius: [10, 0, 0, 10], fill: lin(["#FBFAF7", "#ECE9E2"], 90), shadow: SHADOW_RAISED,
    children: [box("arc-page-curl-photo", 0, 0, 0, 150, { width: "fill", radius: 6, fill: photo(3) }), display("arc-page-curl-title", "El verano en papel", 22, { color: "#1B1A17", width: "fill" }), small("arc-page-curl-p", "Un número dedicado a los viajes lentos y a las ciudades sin prisa.", { color: "#5B574F", width: "fill" })],
  }),
  box("arc-page-curl-right", 300, 40, 260, 320, {
    layout: "none", clip: true, radius: [0, 10, 10, 0], fill: lin(["#ECE9E2", "#FBFAF7"], 90), shadow: SHADOW_RAISED,
    children: [
      at(col("arc-page-curl-text", 8, [0, 1, 2, 3, 4, 5, 6].map((i) => box(`arc-page-curl-l${i}`, 0, 0, i === 6 ? 120 : 212, 6, { radius: 3, fill: "#D9D5CC" })), { width: 212 }), 24, 32),
      at(mono("arc-page-curl-no", "24", { color: "#8A857B" }), 220, 290),
      curl("arc-page-curl-corner", 170, 230, 90, "#E7E3DA"),
    ],
  }),
], { fill: "#E7E3DA", radius: "$arc.radius.panel" });

// Sticker Peel: pegatinas sobre una superficie; una levantada, girada y con la esquina despegada.
const sticker = (id: string, x: number, y: number, size: number, fill: string, glyph: string, rotation: number, lifted = false): JavNode =>
  box(id, x, y, size, size, {
    layout: "none", clip: true, radius: 28, rotation, fill, stroke: { color: "#FFFFFF", width: 5 },
    shadow: lifted ? shadows({ x: 6, y: 22, blur: 26, color: "rgba(0,0,0,0.28)" }) : shadows({ x: 0, y: 2, blur: 4, color: "rgba(0,0,0,0.18)" }),
    children: [at(icon(`${id}-icon`, glyph, Math.round(size * 0.42), "#FFFFFF"), Math.round(size * 0.29), Math.round(size * 0.29)), ...(lifted ? [curl(`${id}-peel`, size - 46, size - 46, 46, "rgba(0,0,0,0)")] : [])],
  });
const stickerPeel = stage("arc-sticker-peel", "Arc/StickerPeel", 520, 360, [
  sticker("arc-sticker-peel-star", 50, 60, 120, lin(["#FFCB62", "#F48120"], 150), "star", -8),
  sticker("arc-sticker-peel-heart", 330, 50, 130, lin(["#FF8BC5", "#E64494"], 150), "heart", 10),
  sticker("arc-sticker-peel-bolt", 70, 200, 110, lin(["#53DCA6", "#0DB879"], 150), "zap", 6),
  sticker("arc-sticker-peel-rocket", 200, 150, 150, lin(["#A78BFF", "#5528CE"], 150), "rocket", -14, true),
], { fill: lin(["#F4F1EA", "#E9E4DA"], 160), radius: "$arc.radius.panel" });

// Dot Grid: el campo de puntos como anillos punteados; más separados en el centro (la lente) y una onda de clic.
const DOTS = [36, 84, 144, 204, 256, 304, 350, 396, 442, 488, 534];
const dotGrid = stage("arc-dot-grid", "Arc/DotGrid", 560, 360, [
  ...DOTS.map((d, i) => oval(`arc-dot-grid-ring-${i}`, 280 - d / 2, 180 - d / 2, d, d, "rgba(0,0,0,0)", { stroke: { color: i < 3 ? "$arc.accent" : "$arc.border-strong", width: i < 3 ? 4 : 3, style: "dotted" } })),
  oval("arc-dot-grid-wave", 280 - 175, 180 - 175, 350, 350, "rgba(0,0,0,0)", { stroke: { color: "$arc.accent-tint-border", width: 1.5 } }),
  at(icon("arc-dot-grid-cursor", "mouse-pointer-2", 20, "$arc.foreground"), 280, 180),
], { fill: "$arc.surface", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } });

// Orbit Menu: al mantener pulsado, las acciones salen en órbita; la seleccionada lleva su etiqueta.
const ORBIT = ["camera", "image", "mic", "map-pin", "file"];
const orbitMenu = stage("arc-orbit-menu", "Arc/OrbitMenu", 360, 360, [
  oval("arc-orbit-menu-ring", 60, 60, 240, 240, "rgba(0,0,0,0)", { stroke: { color: "$arc.border", width: 1, style: "dashed" } }),
  ...ORBIT.map((g, i) => {
    const a = (-90 + i * 72) * (Math.PI / 180);
    const on = i === 1;
    return { ...disc(`arc-orbit-menu-${g}`, on ? 54 : 46, on ? "$arc.foreground" : "$arc.surface-raised", g, on ? "$arc.background" : "$arc.foreground", { shadow: SHADOW_RAISED, ...(on ? {} : { stroke: { color: "$arc.border", width: 1 } }) }), x: rnd(180 + Math.cos(a) * 120 - (on ? 27 : 23)), y: rnd(180 + Math.sin(a) * 120 - (on ? 27 : 23)) };
  }),
  at(line("arc-orbit-menu-label", 0, [small("arc-orbit-menu-label-t", "Galería", { color: "$arc.background", fontWeight: "$arc.text.weight.medium" })], { height: 24, padding: [0, 10], radius: 8, fill: "$arc.foreground" }), 222, 70),
  { ...disc("arc-orbit-menu-trigger", 64, "$arc.accent", "plus", "$arc.accent-foreground", { shadow: SHADOW_FLOATING, rotation: 45 }), x: 148, y: 148 },
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Orbit Logos: anillos inclinados (elipses giradas) con marcas en órbita y una conexión activa.
const LOGOS: [string, string, number, number][] = [["S", "#4A154B", 92, 120], ["G", "#0B0B0B", 470, 88], ["L", "#5E6AD2", 506, 236], ["N", "#2B2B2B", 140, 300], ["F", "#F24E1E", 286, 352], ["Z", "#FF4A00", 60, 220]];
const orbitLogos = stage("arc-orbit-logos", "Arc/OrbitLogos", 600, 420, [
  oval("arc-orbit-logos-ring-1", 60, 130, 480, 160, "rgba(0,0,0,0)", { rotation: -12, stroke: { color: "$arc.border-strong", width: 1 } }),
  oval("arc-orbit-logos-ring-2", 120, 90, 360, 240, "rgba(0,0,0,0)", { rotation: 18, stroke: { color: "$arc.border", width: 1 } }),
  box("arc-orbit-logos-link", 300, 209, 216, 2, { rotation: 7, fill: lin(["$arc.accent", "rgba(0,0,0,0)"], 270) }),
  ...LOGOS.map(([l, c, x, y], i) => ({ ...monogram(`arc-orbit-logos-${i}`, l, c, i === 2 ? 48 : 40, "#FFFFFF", 12), x, y, shadow: SHADOW_RAISED, ...(i === 2 ? { stroke: { color: "$arc.accent", width: 2, align: "outside" as const } } : { opacity: 0.9 }) })),
  { ...monogram("arc-orbit-logos-core", "A", "$arc.foreground", 72, "$arc.background", 22), x: 264, y: 174, shadow: SHADOW_FLOATING },
  at(col("arc-orbit-logos-card", 4, [line("arc-orbit-logos-card-h", 6, [medium("arc-orbit-logos-card-t", "Linear"), small("arc-orbit-logos-card-b", "Conectado", { color: "$arc.success" })]), small("arc-orbit-logos-card-p", "Crea issues desde cualquier comentario.", { width: "fill" })], { width: 200, padding: 12, ...CARD, radius: 14, shadow: SHADOW_RAISED }), 380, 300),
], { fill: rad(["$arc.surface", "$arc.surface-muted"], [0.5, 0.5], [0.6, 0.6]), radius: "$arc.radius.panel" });

// Prize Wheel: sectores con corte duro (degradado angular), etiquetas giradas, puntero y la tarjeta del premio.
const PRIZES: [string, string][] = [["5 %", "#7747FF"], ["Envío", "#F3AD20"], ["10 %", "#0DB879"], ["Sorpresa", "#ED4E9D"], ["15 %", "#0562EF"], ["2×1", "#F48120"], ["20 %", "#F15F55"], ["Regalo", "#353535"]];
const WHEEL = 280;
const prizeWheel = line("arc-prize-wheel", 28, [
  box("arc-prize-wheel-stage", 0, 0, 300, 320, {
    layout: "none",
    children: [
      oval("arc-prize-wheel-disc", 10, 30, WHEEL, WHEEL, con(PRIZES.flatMap(([, c], i) => band(c, i / 8, (i + 1) / 8))), { stroke: { color: "#FFFFFF", width: 6 }, shadow: SHADOW_FLOATING }),
      ...PRIZES.map(([label], i) => {
        const deg = i * 45 + 22.5;
        const a = (deg - 90) * (Math.PI / 180);
        return at(small(`arc-prize-wheel-l${i}`, label, { color: "#FFFFFF", fontWeight: "$arc.text.weight.medium", textAlign: "center", width: 70, rotation: deg }), rnd(150 + Math.cos(a) * 92 - 35), rnd(170 + Math.sin(a) * 92 - 9));
      }),
      { ...disc("arc-prize-wheel-hub", 52, "$arc.surface", "gift", "$arc.foreground", { shadow: SHADOW_RAISED }), x: 124, y: 144 },
      box("arc-prize-wheel-pointer", 138, 14, 24, 24, { radius: [4, 4, 4, 14], rotation: 45, fill: "$arc.foreground", shadow: SHADOW_RAISED }),
    ],
  }),
  col("arc-prize-wheel-reward", 10, [
    disc("arc-prize-wheel-reward-i", 40, "$arc.accent-subtle", "party-popper", "$arc.accent-strong"),
    display("arc-prize-wheel-reward-t", "¡Te ha tocado un 10\u00A0%!", 20, { width: "fill" }),
    small("arc-prize-wheel-reward-p", "Úsalo en tu próximo pedido antes del 30 de noviembre.", { width: "fill" }),
    line("arc-prize-wheel-code", 8, [mono("arc-prize-wheel-code-t", "ARC-10-KX7Q", { fontSize: 14, width: "fill" }), icon("arc-prize-wheel-code-copy", "copy", 15)], { width: "fill", padding: [10, 12], radius: 12, fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1, style: "dashed" } }),
    line("arc-prize-wheel-actions", 8, [spacer("arc-prize-wheel-s"), button("arc-prize-wheel-use", "arc-button-sm", "Usar ahora")], { width: "fill" }),
  ], { width: 240, padding: 18, ...CARD, shadow: SHADOW_RAISED }),
], { name: "Arc/PrizeWheel", reusable: true, padding: "$arc.space.5", ...CARD, radius: "$arc.radius.surface", fill: "$arc.surface-muted" });

export const ARC_SPECIAL_EFFECTS = { blackHole, inkFluid, gravityWell, pageCurl, stickerPeel, dotGrid, orbitMenu, orbitLogos, prizeWheel };
