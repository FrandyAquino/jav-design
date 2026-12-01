import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, band, box, CARD, con, disc, lin, monogram, oval, photo, rad, stage } from "./kit.ts";

/**
 * Cargas y mascotas de Arc (Pro) en un fotograma: Stretch Refresh, Morph Loader, Skeleton Morph,
 * Pixel Mascot, Ghost Mascot y Cube Mascot. Los estados animados se muestran uno al lado de otro o en
 * su punto álgido (línea estirada al máximo, esqueleto a medio convertirse, mascota pensando).
 */

// Stretch Refresh: el feed bajado; la línea estirada avisa de que ya se puede soltar.
const feedRow = (id: string, i: number): JavNode =>
  line(id, 12, [box(`${id}-img`, 0, 0, 44, 44, { radius: 12, fill: photo(i) }), col(`${id}-copy`, 6, [box(`${id}-l1`, 0, 0, 150, 8, { radius: 4, fill: "$arc.border" }), box(`${id}-l2`, 0, 0, 96, 8, { radius: 4, fill: "$arc.border-subtle" })], { width: "fill" })], { width: "fill", padding: 12, radius: 16, fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });
const stretchRefresh = stage("arc-stretch-refresh", "Arc/StretchRefresh", 320, 400, [
  box("arc-stretch-refresh-line", 157, 18, 6, 72, { radius: 999, fill: lin(["$arc.accent-subtle", "$arc.accent"], 180) }),
  at(small("arc-stretch-refresh-hint", "Suelta para actualizar", { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium", textAlign: "center", width: 320 }), 0, 98),
  at(col("arc-stretch-refresh-feed", 10, [0, 1, 2].map((i) => feedRow(`arc-stretch-refresh-row-${i}`, i + 4)), { width: 280 }), 20, 132),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Morph Loader: los cuatro estados en fila: girando, transformándose, hecho y fallo.
const loaderCell = (id: string, label: string, shape: JavNode): JavNode => col(id, 10, [line(`${id}-slot`, 0, [shape], { width: 56, height: 56, justify: "center" }), small(`${id}-t`, label)], { align: "center", width: 76 });
const morphLoader = line("arc-morph-loader", 8, [
  loaderCell("arc-morph-loader-spin", "Cargando", box("arc-morph-loader-ring", 0, 0, 36, 36, { layout: "horizontal", align: "center", justify: "center", radius: 999, rotation: 40, fill: con([{ color: "rgba(0,0,0,0)", position: 0 }, { color: "$arc.foreground", position: 0.75 }, ...band("$arc.track", 0.75, 1)]), children: [box("arc-morph-loader-ring-hole", 0, 0, 28, 28, { radius: 999, fill: "$arc.surface" })] })),
  loaderCell("arc-morph-loader-shape", "Cambiando", box("arc-morph-loader-squircle", 0, 0, 28, 28, { radius: 9, rotation: 45, fill: "$arc.foreground" })),
  loaderCell("arc-morph-loader-done", "Hecho", disc("arc-morph-loader-check", 36, "$arc.success", "check", "#FFFFFF")),
  loaderCell("arc-morph-loader-fail", "Error", disc("arc-morph-loader-x", 36, "$arc.danger", "x", "#FFFFFF")),
], { name: "Arc/MorphLoader", reusable: true, padding: ["$arc.space.5", 16], ...CARD });

// Skeleton Morph: arriba ya es contenido real; abajo los bloques siguen siendo esqueleto creciendo hacia él.
const skel = (id: string, w: number | "fill", h: number, extra: Partial<JavNode> = {}): JavNode => box(id, 0, 0, 0, h, { width: w, radius: 6, fill: "$arc.surface-muted", ...extra });
const skeletonMorph = col("arc-skeleton-morph", 14, [
  line("arc-skeleton-morph-head", 10, [monogram("arc-skeleton-morph-avatar", "LC", "$arc.accent", 36, "$arc.accent-foreground"), col("arc-skeleton-morph-who", 2, [medium("arc-skeleton-morph-name", "Lucía Campos"), small("arc-skeleton-morph-meta", "Hace 2 h · Diseño")], { width: "fill" })], { width: "fill" }),
  t("arc-skeleton-morph-text", "Primeras pruebas del dock nuevo: la etiqueta ya se desliza con la selección.", { width: "fill", color: "$arc.text-secondary" }),
  box("arc-skeleton-morph-media", 0, 0, 0, 150, { width: "fill", radius: 16, fill: lin([{ color: "$arc.surface-muted", position: 0 }, { color: "$arc.surface-muted", position: 0.4 }, { color: "$arc.border", position: 0.55 }, { color: "$arc.surface-muted", position: 0.7 }], 100) }),
  line("arc-skeleton-morph-actions", 10, [skel("arc-skeleton-morph-a1", 64, 24, { radius: 999 }), skel("arc-skeleton-morph-a2", 64, 24, { radius: 999 }), skel("arc-skeleton-morph-a3", "fill", 1, { fill: "rgba(0,0,0,0)" }), skel("arc-skeleton-morph-a4", 24, 24, { radius: 999 })], { width: "fill" }),
], { name: "Arc/SkeletonMorph", reusable: true, width: 380, padding: 18, ...CARD });

// Pixel Mascot: robot de píxeles (todo múltiplos de 8, sin redondeo) pensando, con sus tres puntos.
const px = (id: string, x: number, y: number, w: number, h: number, fill: string): JavNode => box(id, x, y, w, h, { fill });
const INK = "#1B1A2E";
const pixelMascot = stage("arc-pixel-mascot", "Arc/PixelMascot", 240, 240, [
  px("arc-pixel-mascot-antenna", 116, 32, 8, 16, INK),
  px("arc-pixel-mascot-bulb", 108, 24, 24, 8, "#F3AD20"),
  px("arc-pixel-mascot-head", 72, 48, 96, 72, INK),
  px("arc-pixel-mascot-screen", 80, 56, 80, 56, "#2F3B5C"),
  px("arc-pixel-mascot-eye-l", 96, 72, 16, 16, "#53DCA6"),
  px("arc-pixel-mascot-eye-r", 128, 72, 16, 8, "#53DCA6"),
  px("arc-pixel-mascot-mouth", 104, 96, 32, 8, "#53DCA6"),
  px("arc-pixel-mascot-body", 88, 128, 64, 48, INK),
  px("arc-pixel-mascot-chest", 104, 140, 32, 16, "#ED4E9D"),
  px("arc-pixel-mascot-arm-l", 64, 136, 16, 32, INK),
  px("arc-pixel-mascot-arm-r", 160, 128, 16, 24, INK),
  px("arc-pixel-mascot-feet-l", 88, 184, 24, 8, INK),
  px("arc-pixel-mascot-feet-r", 128, 184, 24, 8, INK),
  ...[0, 1, 2].map((i) => px(`arc-pixel-mascot-think-${i}`, 184 + i * 12, 40 - i * 4, 8, 8, i === 2 ? INK : "#7D7D9A")),
  at(small("arc-pixel-mascot-state", "Pensando", { fontFamily: "$arc.font.mono", letterSpacing: 0, color: INK, textAlign: "center", width: 240 }), 0, 208),
], { fill: "#EDEBF7", radius: "$arc.radius.panel" });

// Ghost Mascot: la sábana con el dobladillo ondulado (óvalos), los ojos, la sonrisa de «hecho» y un destello.
const SHEET = lin(["#FFFFFF", "#ECEAF6"], 180);
const ghostMascot = stage("arc-ghost-mascot", "Arc/GhostMascot", 240, 260, [
  oval("arc-ghost-mascot-shadow", 76, 214, 88, 16, rad(["rgba(40,30,80,0.22)", "rgba(40,30,80,0)"])),
  ...[0, 1, 2, 3].map((i) => oval(`arc-ghost-mascot-hem-${i}`, 66 + i * 27, 160 + (i % 2) * 5, 28, 28, SHEET)),
  box("arc-ghost-mascot-body", 66, 46, 108, 130, { radius: [54, 54, 4, 4], fill: SHEET, shadow: SHADOW_RAISED }),
  oval("arc-ghost-mascot-eye-l", 96, 96, 12, 16, "#1B1A2E"),
  oval("arc-ghost-mascot-eye-r", 132, 96, 12, 16, "#1B1A2E"),
  oval("arc-ghost-mascot-blush-l", 84, 118, 16, 8, "rgba(237,78,157,0.35)"),
  oval("arc-ghost-mascot-blush-r", 140, 118, 16, 8, "rgba(237,78,157,0.35)"),
  box("arc-ghost-mascot-smile", 110, 118, 20, 10, { radius: [0, 0, 10, 10], fill: "#1B1A2E" }),
  at(icon("arc-ghost-mascot-spark", "sparkles", 22, "#F3AD20"), 168, 36),
], { fill: lin(["#F5F3FF", "#E9E5FA"], 180), radius: "$arc.radius.panel" });

// Cube Mascot: hexágono isométrico por intersección de tres franjas giradas (0°, 60°, 120°) y un degradado
// angular de tres caras; la cara pintada encima y las líneas que «imprime» en el suelo al escribir.
const D = 150;
const H = 174;
const cubeFaces = box("arc-cube-mascot-faces", (D - H) / 2, 0, H, H, { rotation: -120, fill: con([...band("#C7B7FF", 0, 1 / 6), ...band("#5528CE", 1 / 6, 1 / 2), ...band("#8A66FF", 1 / 2, 5 / 6), ...band("#C7B7FF", 5 / 6, 1)]) });
const strip = (id: string, rotation: number, children: JavNode[]): JavNode => box(id, 0, 0, D, H, { layout: "none", clip: true, rotation, children });
const cubeMascot = stage("arc-cube-mascot", "Arc/CubeMascot", 260, 260, [
  oval("arc-cube-mascot-shadow", 60, 200, 140, 26, rad(["rgba(40,20,90,0.25)", "rgba(40,20,90,0)"])),
  box("arc-cube-mascot-print-1", 172, 224, 56, 5, { radius: 3, fill: "#A78BFF" }),
  box("arc-cube-mascot-print-2", 182, 236, 36, 5, { radius: 3, fill: "#C7B7FF" }),
  { ...strip("arc-cube-mascot-a", 0, [strip("arc-cube-mascot-b", 60, [strip("arc-cube-mascot-c", 60, [cubeFaces])])]), x: 55, y: 30 },
  oval("arc-cube-mascot-eye-l", 86, 128, 10, 14, "#FFFFFF"),
  oval("arc-cube-mascot-eye-r", 110, 136, 10, 14, "#FFFFFF"),
  box("arc-cube-mascot-mouth", 94, 158, 18, 8, { radius: [0, 0, 9, 9], rotation: 25, fill: "#FFFFFF" }),
  at(icon("arc-cube-mascot-spark", "sparkles", 20, "#F3AD20"), 196, 40),
], { fill: lin(["#F5F3FF", "#E9E5FA"], 180), radius: "$arc.radius.panel" });

export const ARC_SPECIAL_LOADERS = { stretchRefresh, morphLoader, skeletonMorph, pixelMascot, ghostMascot, cubeMascot };
