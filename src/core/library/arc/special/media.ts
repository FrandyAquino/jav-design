import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { at, box, button, CARD, disc, display, layers, lin, mono, monogram, oval, photo, rad, shadows, spacer, stage } from "./kit.ts";

/**
 * Especiales de Arc (Pro) de medios y galerías: Cover Flow, Lightbox Gallery, Photo Grid, Product Gallery,
 * Image Trail, Image Reveal, Card to Article y Link Unfurl. Las fotos son degradados de paisaje (`photo`),
 * sin imágenes remotas; los gestos se ven como profundidad, rotación y estados a medio camino.
 */

// Cover Flow: carril con profundidad; las laterales giradas, más pequeñas y con reflejo apagado.
const flow = (id: string, i: number, x: number, w: number, h: number, rot: number, opacity: number): JavNode[] => [
  box(id, x, 150 - h / 2, w, h, { radius: 14, rotation: rot, opacity, fill: photo(i), shadow: shadows({ x: 0, y: 18, blur: 24, color: "rgba(0,0,0,0.22)" }) }),
  box(`${id}-reflection`, x, 150 + h / 2 + 6, w, h * 0.35, { radius: 14, rotation: -rot, opacity: opacity * 0.22, fill: photo(i), flipY: true, blur: 2 }),
];
const coverFlow = stage("arc-cover-flow", "Arc/CoverFlow", 640, 320, [
  ...flow("arc-cover-flow-0", 4, 40, 110, 140, 0, 0.55),
  ...flow("arc-cover-flow-4", 2, 490, 110, 140, 0, 0.55),
  ...flow("arc-cover-flow-1", 1, 120, 140, 170, 0, 0.85),
  ...flow("arc-cover-flow-3", 5, 380, 140, 170, 0, 0.85),
  ...flow("arc-cover-flow-2", 0, 225, 190, 200, 0, 1),
  at(small("arc-cover-flow-caption", "Atardecer en Tarifa · 3 de 24", { color: "$arc.text-secondary", textAlign: "center", width: 640 }), 0, 292),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Lightbox Gallery: rejilla en mampostería al fondo y una foto ya ampliada en el visor.
const lightboxGallery = stage("arc-lightbox-gallery", "Arc/LightboxGallery", 560, 400, [
  ...[[20, 20, 120, 160], [150, 20, 120, 100], [280, 20, 120, 140], [410, 20, 130, 110], [20, 190, 120, 110], [150, 130, 120, 170], [280, 170, 120, 130], [410, 140, 130, 160]].map(([x, y, w, h], i) => box(`arc-lightbox-gallery-cell-${i}`, x, y, w, h, { radius: 12, fill: photo(i) })),
  box("arc-lightbox-gallery-scrim", 0, 0, 560, 400, { fill: "rgba(10,10,12,0.72)", backdropBlur: 6 }),
  box("arc-lightbox-gallery-photo", 110, 40, 340, 270, { radius: 16, fill: photo(3), shadow: SHADOW_FLOATING }),
  { ...disc("arc-lightbox-gallery-close", 34, "rgba(255,255,255,0.14)", "x", "#FFFFFF"), x: 510, y: 16 },
  { ...disc("arc-lightbox-gallery-prev", 36, "rgba(255,255,255,0.14)", "chevron-left", "#FFFFFF"), x: 54, y: 157 },
  { ...disc("arc-lightbox-gallery-next", 36, "rgba(255,255,255,0.14)", "chevron-right", "#FFFFFF"), x: 470, y: 157 },
  at(line("arc-lightbox-gallery-dots", 6, [0, 1, 2, 3, 4].map((i) => oval(`arc-lightbox-gallery-dot-${i}`, 0, 0, i === 2 ? 18 : 6, 6, i === 2 ? "#FFFFFF" : "rgba(255,255,255,0.4)"))), 238, 336),
  at(small("arc-lightbox-gallery-count", "3 / 12 · Dunas de Maspalomas", { color: "rgba(255,255,255,0.75)", textAlign: "center", width: 560 }), 0, 360),
], { fill: "#0E0E10", radius: "$arc.radius.panel" });

// Photo Grid: a mitad del pellizco; una celda abriéndose (más grande y elevada) sobre la rejilla.
const photoGrid = stage("arc-photo-grid", "Arc/PhotoGrid", 420, 380, [
  at(col("arc-photo-grid-rows", 3, [0, 1, 2, 3].map((r) => line(`arc-photo-grid-r${r}`, 3, [0, 1, 2, 3].map((c) => box(`arc-photo-grid-c${r}${c}`, 0, 0, 92, 82, { fill: photo(r * 3 + c) })))), { width: 377 }), 20, 40),
  box("arc-photo-grid-open", 118, 108, 190, 170, { radius: 14, fill: photo(4), shadow: SHADOW_FLOATING, stroke: { color: "#FFFFFF", width: 3 } }),
  at(line("arc-photo-grid-zoom", 6, [icon("arc-photo-grid-zoom-i", "zoom-in", 14), small("arc-photo-grid-zoom-t", "Meses · Días · Todas", { color: "$arc.foreground" })]), 20, 14),
], { fill: "$arc.surface", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } });

// Product Gallery: foto grande con la lupa sobre ella, miniaturas y variantes de color y talla.
const productGallery = line("arc-product-gallery", "$arc.space.5", [
  col("arc-product-gallery-media", 10, [
    box("arc-product-gallery-main", 0, 0, 280, 300, {
      layout: "none", radius: "$arc.radius.control", fill: layers(rad(["rgba(255,255,255,0.7)", "rgba(255,255,255,0)"], [0.5, 0.4], [0.35, 0.3]), lin(["#E9E4DA", "#C8BBA4"], 160)),
      children: [
        oval("arc-product-gallery-shoe", 50, 120, 180, 90, lin(["#F15F55", "#B92C27"], 120), { rotation: -12, shadow: shadows({ x: 0, y: 22, blur: 18, color: "rgba(80,40,20,0.3)" }) }),
        oval("arc-product-gallery-sole", 56, 182, 176, 22, "#FFFFFF", { rotation: -12 }),
        oval("arc-product-gallery-loupe", 150, 50, 96, 96, rad(["rgba(255,255,255,0.35)", "rgba(255,255,255,0.05)"]), { stroke: { color: "#FFFFFF", width: 3 }, shadow: SHADOW_RAISED }),
      ],
    }),
    line("arc-product-gallery-thumbs", 8, [0, 1, 2, 3].map((i) => box(`arc-product-gallery-th-${i}`, 0, 0, 64, 64, { radius: 12, fill: lin(i === 0 ? ["#F2A39C", "#C24A44"] : ["#ECE7DE", "#CFC3AE"], 150), ...(i === 0 ? { stroke: { color: "$arc.foreground", width: 2 } } : {}) }))),
  ]),
  col("arc-product-gallery-info", 14, [
    col("arc-product-gallery-title", 4, [medium("arc-product-gallery-name", "Zapatilla Ola", { fontSize: "$arc.text.size.lg" }), t("arc-product-gallery-price", "129 €", { color: "$arc.text-secondary" })]),
    col("arc-product-gallery-colors", 8, [small("arc-product-gallery-colors-t", "Color · Coral"), line("arc-product-gallery-colors-row", 8, ["#F15F55", "#0562EF", "#0DB879", "#2B2B2B"].map((c, i) => oval(`arc-product-gallery-color-${i}`, 0, 0, 26, 26, c, i === 0 ? { stroke: { color: "$arc.foreground", width: 2, align: "outside" } } : {})))]),
    col("arc-product-gallery-sizes", 8, [small("arc-product-gallery-sizes-t", "Talla"), line("arc-product-gallery-sizes-row", 6, ["40", "41", "42", "43"].map((s, i) => line(`arc-product-gallery-size-${i}`, 0, [t(`arc-product-gallery-size-${i}-t`, s, { color: i === 2 ? "$arc.background" : "$arc.foreground" })], { width: 40, height: 36, justify: "center", radius: 10, ...(i === 2 ? { fill: "$arc.foreground" } : { stroke: { color: "$arc.border-strong", width: 1 } }) })))]),
    button("arc-product-gallery-add", "arc-button", "Añadir a la cesta"),
  ], { width: 220 }),
], { name: "Arc/ProductGallery", reusable: true, padding: "$arc.space.5", align: "start", ...CARD });

// Image Trail: el rastro de fotos detrás del cursor, cada una más pequeña, inclinada y apagada.
const TRAIL: [number, number, number, number, number][] = [[70, 190, 80, -14, 0.35], [140, 160, 92, -6, 0.55], [222, 132, 104, 4, 0.75], [318, 112, 118, 10, 1]];
const imageTrail = stage("arc-image-trail", "Arc/ImageTrail", 560, 320, [
  at(display("arc-image-trail-title", "Estudio Marea", 40, { color: "$arc.foreground", textAlign: "center", width: 560 }), 0, 40),
  ...TRAIL.map(([x, y, s, rot, o], i) => box(`arc-image-trail-${i}`, x, y, s, s * 1.25, { radius: 10, rotation: rot, opacity: o, fill: photo(i + 2), shadow: SHADOW_RAISED })),
  at(icon("arc-image-trail-cursor", "mouse-pointer-2", 22, "$arc.foreground"), 432, 236),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Image Reveal: la imagen nítida arriba, la banda de borde suave y la vista previa desenfocada debajo.
const imageReveal = stage("arc-image-reveal", "Arc/ImageReveal", 400, 400, [
  box("arc-image-reveal-sharp", 0, 0, 400, 400, { fill: photo(0) }),
  oval("arc-image-reveal-sun", 230, 60, 80, 80, "rgba(255,244,214,0.95)"),
  box("arc-image-reveal-hills", -40, 190, 480, 260, { radius: 240, fill: lin(["#7E5BB5", "#3B2560"], 180) }),
  oval("arc-image-reveal-glow", 210, 250, 120, 40, "rgba(255,226,190,0.8)"),
  box("arc-image-reveal-shore", 0, 320, 400, 80, { fill: lin(["#4A3470", "#22163A"], 180) }),
  box("arc-image-reveal-blur", 0, 210, 400, 190, { backdropBlur: 28, fill: lin(["rgba(255,255,255,0)", "rgba(240,190,170,0.35)"], 180) }),
  box("arc-image-reveal-band", 0, 196, 400, 28, { fill: lin(["rgba(255,255,255,0)", "rgba(255,255,255,0.35)", "rgba(255,255,255,0)"], 180), blur: 6 }),
  at(line("arc-image-reveal-pill", 8, [box("arc-image-reveal-pill-track", 0, 0, 64, 4, { layout: "horizontal", radius: 999, fill: "rgba(255,255,255,0.3)", children: [box("arc-image-reveal-pill-fill", 0, 0, 34, 4, { radius: 999, fill: "#FFFFFF" })] }), small("arc-image-reveal-pill-t", "Generando · 54 %", { color: "#FFFFFF", fontWeight: "$arc.text.weight.medium" })], { height: 32, padding: [0, 14], radius: 999, fill: "rgba(20,14,30,0.4)", backdropBlur: 16 }), 110, 350),
], { radius: "$arc.radius.panel", fill: "#2B1F3D" });

// Card to Article: la tarjeta a mitad del morph, ya con el ancho del artículo y el texto apareciendo.
const cardToArticle = stage("arc-card-to-article", "Arc/CardToArticle", 480, 440, [
  ...[0, 1].map((i) => box(`arc-card-to-article-slot-${i}`, 20 + i * 230, 340, 210, 90, { radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, opacity: 0.6 })),
  at(col("arc-card-to-article-article", 0, [
    box("arc-card-to-article-hero", 0, 0, 0, 170, { width: "fill", fill: photo(2) }),
    col("arc-card-to-article-body", 8, [
      small("arc-card-to-article-kicker", "Viajes · 6 min de lectura"),
      display("arc-card-to-article-title", "Tres días por los lagos de Covadonga", 24, { width: "fill" }),
      t("arc-card-to-article-p", "Salimos con niebla y volvimos con el sol en la cara. Esta es la ruta, con cada parada y dónde dormir.", { width: "fill", color: "$arc.text-secondary", lineHeight: 1.6 }),
    ], { width: "fill", padding: 18 }),
  ], { width: 400, radius: 24, clip: true, fill: "$arc.surface", shadow: SHADOW_FLOATING }), 40, 20),
  at(box("arc-card-to-article-handle", 0, 0, 40, 5, { radius: 999, fill: "rgba(255,255,255,0.85)" }), 220, 30),
], { fill: "$arc.surface-muted", radius: "$arc.radius.panel" });

// Link Unfurl: el enlace pegado ya convertido en tarjeta de vista previa dentro del compositor.
const linkUnfurl = col("arc-link-unfurl", 12, [
  line("arc-link-unfurl-text", 0, [t("arc-link-unfurl-msg", "Mirad lo que han publicado hoy:", { width: "fill" })], { width: "fill" }),
  line("arc-link-unfurl-card", 12, [
    box("arc-link-unfurl-thumb", 0, 0, 96, 96, { radius: 12, fill: photo(4) }),
    col("arc-link-unfurl-copy", 4, [
      line("arc-link-unfurl-site", 6, [monogram("arc-link-unfurl-fav", "V", "$arc.foreground", 16, "$arc.background", 4), small("arc-link-unfurl-domain", "vercel.com/blog")]),
      medium("arc-link-unfurl-title", "Ship 26: lo nuevo para equipos", { width: "fill", maxLines: 2 }),
      small("arc-link-unfurl-desc", "Despliegues por rama, analíticas en tiempo real y un panel nuevo.", { width: "fill", maxLines: 2 }),
    ], { width: "fill" }),
    icon("arc-link-unfurl-x", "x", 14),
  ], { width: "fill", padding: 10, radius: 16, align: "start", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } }),
  line("arc-link-unfurl-foot", 8, [icon("arc-link-unfurl-at", "paperclip", 16), icon("arc-link-unfurl-smile", "smile", 16), spacer("arc-link-unfurl-s"), disc("arc-link-unfurl-send", 32, "$arc.foreground", "arrow-up", "$arc.background")], { width: "fill" }),
], { name: "Arc/LinkUnfurl", reusable: true, width: 440, padding: 14, ...CARD, radius: 22 });

export const ARC_SPECIAL_MEDIA = { coverFlow, lightboxGallery, photoGrid, productGallery, imageTrail, imageReveal, cardToArticle, linkUnfurl };
