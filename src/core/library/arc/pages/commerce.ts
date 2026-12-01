import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import {
  badge, blockCard, BRAND, BRAND_SOFT, box, brandMark, display, face, gradient, head, iconBox, input, kv, listRow, muted, pageBlock, paint, photo, primary, rule,
  secondary, select, spacer, use,
} from "./kit.ts";

/**
 * Bloques de comercio de Arc: Product Listing, Product Detail, Wallet Card, Checkout Live, Delivery Tracker y
 * Pricing Calculator. Las fotos son degradados de marca (sin imágenes remotas).
 */

const swatch = (id: string, color: string, selected = false, size = 20): JavNode => ({ id, type: "ellipse", name: "Color", width: size, height: size, fill: color, stroke: selected ? { color: "$arc.foreground", width: 2, align: "outside" } : { color: "$arc.border", width: 1 } });
const sizeChip = (id: string, text: string, selected = false, disabled = false): JavNode =>
  line(id, 0, [t(`${id}-label`, text, { color: disabled ? "$arc.text-muted" : "$arc.foreground", ...(selected ? { fontWeight: "$arc.text.weight.medium" } : {}), ...(disabled ? { textDecoration: "line-through" } : {}) })], { name: text, width: 48, height: 40, justify: "center", radius: 12, fill: selected ? "$arc.surface-muted" : "$arc.surface", stroke: selected ? { color: "$arc.foreground", width: 1.5 } : { color: "$arc.border", width: 1 } });

// Product Listing: filtros de precio, color y talla, orden y rejilla con añadido rápido.
const PHOTOS = [BRAND, BRAND_SOFT, gradient("$arc.gradient-to", "$arc.gradient-from", 160), gradient("$arc.accent-tint", "$arc.gradient-soft-to", 135)];

const product = (id: string, i: number, name: string, price: string, colors: string[], tag?: string, quickAdd = false): JavNode =>
  col(id, "$arc.space.3", [
    col(`${id}-photo`, 0, [
      line(`${id}-photo-top`, 0, [...(tag ? [badge(`${id}-tag`, "neutral", tag)] : []), spacer(`${id}-photo-gap`), icon(`${id}-fav`, "heart", 18, "$arc.gradient-foreground")], { width: "fill" }),
      spacer(`${id}-photo-push`),
      ...(quickAdd ? [line(`${id}-quick`, 6, ["S", "M", "L", "XL"].map((s, j) => line(`${id}-quick-${j}`, 0, [small(`${id}-quick-${j}-t`, s, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { width: "fill", height: 32, justify: "center", radius: 10, fill: "$arc.surface" })), { width: "fill", padding: 6, radius: 14, fill: paint({ type: "solid", color: "$arc.surface", opacity: 0.6 }), backdropBlur: 12 })] : []),
    ], { width: "fill", height: 280, padding: 12, radius: "$arc.radius.panel", fill: PHOTOS[i % PHOTOS.length] }),
    line(`${id}-info`, "$arc.space.2", [col(`${id}-copy`, 2, [medium(`${id}-name`, name), muted(`${id}-price`, price)], { width: "fill" }), line(`${id}-colors`, 4, colors.map((c, j) => swatch(`${id}-color-${j}`, c, j === 0, 12)))], { width: "fill", align: "start" }),
  ], { name, width: "fill" });

const filterGroup = (id: string, title: string, children: JavNode[]): JavNode =>
  col(id, "$arc.space.3", [medium(`${id}-title`, title), ...children], { name: title, width: "fill", padding: ["$arc.space.4", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } });

const productListing = pageBlock("arc-block-product-listing", "ProductListing", [
  line("arc-block-product-listing-head", "$arc.space.4", [col("arc-block-product-listing-titles", 4, [display("arc-block-product-listing-title", "Abrigos y chaquetas"), muted("arc-block-product-listing-count", "48 productos")], { width: "fill" }), use("arc-block-product-listing-sort", "arc-dropdown-trigger", { "arc-dropdown-trigger-label": { text: "Destacados" } })], { width: "fill", align: "end" }),
  line("arc-block-product-listing-body", "$arc.space.8", [
    col("arc-block-product-listing-filters", 0, [
      filterGroup("arc-block-product-listing-price", "Precio", [use("arc-block-product-listing-price-slider", "arc-slider", { "arc-slider-label": { text: "Hasta" }, "arc-slider-readout": { text: "180 €" } }, { width: "fill" })]),
      filterGroup("arc-block-product-listing-color", "Color", [line("arc-block-product-listing-colors", 10, [swatch("arc-block-product-listing-c0", "$arc.foreground", true), swatch("arc-block-product-listing-c1", "$arc.gradient-to"), swatch("arc-block-product-listing-c2", "$arc.series-1"), swatch("arc-block-product-listing-c3", "$arc.series-4"), swatch("arc-block-product-listing-c4", "$arc.border")])]),
      filterGroup("arc-block-product-listing-size", "Talla", [line("arc-block-product-listing-sizes", 6, [sizeChip("arc-block-product-listing-s0", "S"), sizeChip("arc-block-product-listing-s1", "M", true), sizeChip("arc-block-product-listing-s2", "L"), sizeChip("arc-block-product-listing-s3", "XL", false, true)])]),
    ], { width: 232 }),
    col("arc-block-product-listing-grid", "$arc.space.8", [
      line("arc-block-product-listing-row-1", "$arc.space.5", [
        product("arc-block-product-listing-p1", 0, "Abrigo de lana Brisa", "189 €", ["$arc.foreground", "$arc.gradient-to"], "Nuevo"),
        product("arc-block-product-listing-p2", 1, "Chaqueta acolchada Norte", "149 €", ["$arc.series-1", "$arc.foreground"], undefined, true),
        product("arc-block-product-listing-p3", 2, "Gabardina Halo", "219 €", ["$arc.gradient-to"]),
      ], { width: "fill", align: "start" }),
      line("arc-block-product-listing-row-2", "$arc.space.5", [
        product("arc-block-product-listing-p4", 3, "Sobrecamisa de pana", "89 €", ["$arc.series-4", "$arc.border"]),
        product("arc-block-product-listing-p5", 0, "Parka impermeable Órbita", "199 €", ["$arc.foreground"], "−20 %"),
        product("arc-block-product-listing-p6", 1, "Chaleco Vértice", "79 €", ["$arc.gradient-to", "$arc.series-1"]),
      ], { width: "fill", align: "start" }),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
], { padding: [56, 64] });

// Product Detail: galería, acabados, tallas, añadir a la cesta, envío, reseñas y detalles.
const productDetail = pageBlock("arc-block-product-detail", "ProductDetail", [
  line("arc-block-product-detail-body", 56, [
    col("arc-block-product-detail-gallery", "$arc.space.3", [
      photo("arc-block-product-detail-main", "fill", 520, BRAND, ""),
      line("arc-block-product-detail-thumbs", "$arc.space.3", [0, 1, 2, 3].map((i) => box(`arc-block-product-detail-thumb-${i}`, "Miniatura", "fill", 96, PHOTOS[i], { radius: "$arc.radius.control", ...(i === 0 ? { stroke: { color: "$arc.foreground", width: 2 } } : {}) })), { width: "fill" }),
    ], { width: 600 }),
    col("arc-block-product-detail-info", "$arc.space.5", [
      col("arc-block-product-detail-titles", "$arc.space.2", [
        small("arc-block-product-detail-brand", "Lumen · Colección otoño", { fontSize: "$arc.text.size.sm" }),
        display("arc-block-product-detail-title", "Abrigo de lana Brisa"),
        line("arc-block-product-detail-price-row", "$arc.space.3", [display("arc-block-product-detail-price", "189 €", "$arc.text.size.xl", -0.44), line("arc-block-product-detail-rating", 4, [icon("arc-block-product-detail-star", "star", 14, "$arc.warning"), small("arc-block-product-detail-rating-text", "4,8 · 126 reseñas", { fontSize: "$arc.text.size.sm" })])]),
      ], { width: "fill" }),
      col("arc-block-product-detail-finish", "$arc.space.3", [line("arc-block-product-detail-finish-head", 4, [medium("arc-block-product-detail-finish-label", "Acabado:"), muted("arc-block-product-detail-finish-value", "Arena")]), line("arc-block-product-detail-finishes", 10, [swatch("arc-block-product-detail-f0", "$arc.gradient-to", true, 28), swatch("arc-block-product-detail-f1", "$arc.foreground", false, 28), swatch("arc-block-product-detail-f2", "$arc.series-1", false, 28)])], { width: "fill" }),
      col("arc-block-product-detail-size", "$arc.space.3", [line("arc-block-product-detail-size-head", 0, [medium("arc-block-product-detail-size-label", "Talla", { width: "fill" }), small("arc-block-product-detail-size-guide", "Guía de tallas", { textDecoration: "underline" })], { width: "fill" }), line("arc-block-product-detail-sizes", 8, [sizeChip("arc-block-product-detail-s0", "XS"), sizeChip("arc-block-product-detail-s1", "S"), sizeChip("arc-block-product-detail-s2", "M", true), sizeChip("arc-block-product-detail-s3", "L"), sizeChip("arc-block-product-detail-s4", "XL", false, true)])], { width: "fill" }),
      line("arc-block-product-detail-buy", "$arc.space.2", [use("arc-block-product-detail-add", "arc-button-lg", { "arc-button-lg-label": { text: "Añadir a la cesta" } }, { width: "fill" }), use("arc-block-product-detail-fav", "arc-icon-button", { "arc-icon-button-icon": { icon: "heart" } })], { width: "fill" }),
      line("arc-block-product-detail-shipping", "$arc.space.3", [icon("arc-block-product-detail-shipping-icon", "truck", 18, "$arc.foreground"), col("arc-block-product-detail-shipping-copy", 0, [medium("arc-block-product-detail-shipping-title", "Envío gratis · llega el jueves"), small("arc-block-product-detail-shipping-text", "Devoluciones gratis durante 30 días.")], { width: "fill" })], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted" }),
      use("arc-block-product-detail-details", "arc-accordion", {
        "arc-accordion-billing-title": { text: "Composición y cuidados" }, "arc-accordion-billing-panel": { text: "80 % lana virgen, 20 % poliamida. Limpieza en seco." },
        "arc-accordion-cancel-title": { text: "Medidas del modelo" }, "arc-accordion-data-title": { text: "Reseñas (126)" },
      }, { width: "fill" }),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
], { padding: [56, 64] });

// Wallet Card: saldo, tarjeta, acciones y actividad reciente.
const moneyAction = (id: string, glyph: string, text: string): JavNode =>
  col(id, 6, [iconBox(`${id}-icon`, glyph, 44, "$arc.surface-muted"), small(`${id}-label`, text, { color: "$arc.foreground" })], { name: text, width: "fill", align: "center" });

const txn = (id: string, glyph: string, title: string, when: string, amount: string, positive = false, first = false): JavNode =>
  listRow(id, title, [iconBox(`${id}-icon`, glyph, 36), col(`${id}-copy`, 0, [medium(`${id}-title`, title), small(`${id}-when`, when)], { width: "fill" }), medium(`${id}-amount`, amount, { color: positive ? "$arc.success" : "$arc.foreground" })], first);

const walletCard = blockCard("arc-block-wallet-card", "WalletCard", 400, [
  col("arc-block-wallet-card-balance", 4, [small("arc-block-wallet-card-balance-label", "Saldo disponible", { fontSize: "$arc.text.size.sm" }), display("arc-block-wallet-card-balance-value", "2.481,30 €", "$arc.text.size.4xl", -1.56), small("arc-block-wallet-card-balance-delta", "+312,00 € este mes", { color: "$arc.success" })], { width: "fill" }),
  col("arc-block-wallet-card-card", "$arc.space.6", [
    line("arc-block-wallet-card-card-top", 0, [medium("arc-block-wallet-card-card-bank", "Arc Wallet", { color: "$arc.gradient-foreground", width: "fill" }), icon("arc-block-wallet-card-card-nfc", "nfc", 20, "$arc.gradient-foreground")], { width: "fill" }),
    line("arc-block-wallet-card-card-bottom", 0, [t("arc-block-wallet-card-card-number", "•••• 4821", { fontFamily: "$arc.font.mono", color: "$arc.gradient-foreground", width: "fill" }), small("arc-block-wallet-card-card-exp", "09/29", { color: "$arc.gradient-foreground" })], { width: "fill" }),
  ], { width: "fill", height: 176, justify: "between", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: BRAND, shadow: SHADOW_RAISED }),
  line("arc-block-wallet-card-actions", "$arc.space.2", [moneyAction("arc-block-wallet-card-send", "arrow-up-right", "Enviar"), moneyAction("arc-block-wallet-card-request", "arrow-down-left", "Pedir"), moneyAction("arc-block-wallet-card-topup", "plus", "Añadir"), moneyAction("arc-block-wallet-card-more", "ellipsis", "Más")], { width: "fill" }),
  col("arc-block-wallet-card-activity", 0, [
    line("arc-block-wallet-card-activity-head", 0, [medium("arc-block-wallet-card-activity-title", "Actividad", { width: "fill" }), small("arc-block-wallet-card-activity-all", "Ver todo")], { width: "fill", padding: [0, 0, 4, 0] }),
    txn("arc-block-wallet-card-t1", "shopping-bag", "Mercado Central", "Hoy · 13:20", "−24,80 €", false, true),
    txn("arc-block-wallet-card-t2", "arrow-down-left", "Lucía Campos", "Ayer · Cena", "+35,00 €", true),
    txn("arc-block-wallet-card-t3", "train-front", "Renfe", "28 oct", "−42,10 €"),
  ], { width: "fill" }),
]);

// Checkout Live: el resumen se recalcula al editar.
const checkoutLive = blockCard("arc-block-checkout-live", "CheckoutLive", 960, [
  line("arc-block-checkout-live-body", "$arc.space.8", [
    col("arc-block-checkout-live-form", "$arc.space.5", [
      head("arc-block-checkout-live-head", "Completa tu suscripción", "Sin permanencia. Cancela cuando quieras."),
      input("arc-block-checkout-live-email", "lucia@lumen.studio", { label: "Correo de facturación" }),
      col("arc-block-checkout-live-card", "$arc.space.2", [medium("arc-block-checkout-live-card-label", "Tarjeta"), line("arc-block-checkout-live-card-box", "$arc.space.2", [icon("arc-block-checkout-live-card-icon", "credit-card", 16), t("arc-block-checkout-live-card-number", "4242 4242 4242 4242", { width: "fill", fontFamily: "$arc.font.mono", letterSpacing: 0 }), small("arc-block-checkout-live-card-exp", "08 / 28"), small("arc-block-checkout-live-card-cvc", "CVC")], { width: "fill", height: 44, padding: [0, 12], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } })], { width: "fill" }),
      line("arc-block-checkout-live-address", "$arc.space.4", [select("arc-block-checkout-live-country", "España", "País"), input("arc-block-checkout-live-vat", "B-12345678", { label: "NIF (opcional)" })], { width: "fill", align: "start" }),
    ], { width: "fill" }),
    col("arc-block-checkout-live-summary", "$arc.space.4", [
      line("arc-block-checkout-live-plan", "$arc.space.3", [brandMark("arc-block-checkout-live-plan-mark", "A", "$arc.accent", 36), col("arc-block-checkout-live-plan-copy", 0, [medium("arc-block-checkout-live-plan-name", "Arc Pro · anual"), small("arc-block-checkout-live-plan-note", "Facturado cada año")], { width: "fill" })], { width: "fill" }),
      use("arc-block-checkout-live-seats", "arc-number", { "arc-number-label": { text: "Asientos" }, "arc-number-value": { text: "6" } }, { width: "fill" }),
      line("arc-block-checkout-live-code", "$arc.space.2", [icon("arc-block-checkout-live-code-icon", "tag", 14, "$arc.success"), small("arc-block-checkout-live-code-text", "OTONO20 aplicado", { color: "$arc.success", width: "fill" }), small("arc-block-checkout-live-code-remove", "Quitar")], { width: "fill" }),
      rule("arc-block-checkout-live-rule"),
      kv("arc-block-checkout-live-subtotal", "6 × 120 €", "720,00 €"),
      kv("arc-block-checkout-live-discount", "Descuento (20 %)", "−144,00 €"),
      kv("arc-block-checkout-live-tax", "IVA (21 %)", "120,96 €"),
      rule("arc-block-checkout-live-rule-2"),
      kv("arc-block-checkout-live-total", "Total hoy", "696,96 €", true),
      primary("arc-block-checkout-live-pay", "Pagar 696,96 €", { width: "fill" }),
      line("arc-block-checkout-live-secure", 6, [icon("arc-block-checkout-live-secure-icon", "lock", 12), small("arc-block-checkout-live-secure-text", "Pago cifrado con Stripe")], { width: "fill", justify: "center" }),
    ], { width: 340, padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
  ], { width: "fill", align: "start" }),
]);

// Delivery Tracker: mapa con la ruta, hora de llegada y paradas.
const stop = (id: string, title: string, time: string, state: "done" | "current" | "next", last = false): JavNode =>
  line(id, "$arc.space.3", [
    col(`${id}-rail`, 0, [
      { id: `${id}-marker`, type: "ellipse", name: "Parada", width: 14, height: 14, fill: state === "next" ? "$arc.surface" : "$arc.accent", stroke: { color: state === "next" ? "$arc.border-strong" : "$arc.accent", width: state === "current" ? 4 : 2 } },
      ...(last ? [] : [box(`${id}-line`, "Tramo", 2, 28, state === "done" ? "$arc.accent" : "$arc.border")]),
    ], { align: "center" }),
    col(`${id}-copy`, 0, [t(`${id}-title`, title, { color: state === "next" ? "$arc.text-secondary" : "$arc.foreground", ...(state === "current" ? { fontWeight: "$arc.text.weight.medium" } : {}) }), small(`${id}-time`, time)], { width: "fill" }),
  ], { name: title, width: "fill", align: "start" });

const deliveryTracker = blockCard("arc-block-delivery-tracker", "DeliveryTracker", 440, [
  {
    id: "arc-block-delivery-tracker-map",
    type: "frame",
    name: "Mapa",
    width: "fill",
    height: 200,
    layout: "none",
    radius: "$arc.radius.panel",
    clip: true,
    fill: BRAND_SOFT,
    stroke: { color: "$arc.border", width: 1 },
    children: [
      box("arc-block-delivery-tracker-street-1", "Calle", 520, 10, "$arc.surface", { x: -40, y: 64, rotation: -8 }),
      box("arc-block-delivery-tracker-street-2", "Calle", 14, 260, "$arc.surface", { x: 250, y: -30, rotation: 12 }),
      box("arc-block-delivery-tracker-route", "Ruta", 230, 4, "$arc.accent", { x: 60, y: 130, rotation: -18, radius: 999 }),
      { id: "arc-block-delivery-tracker-from", type: "ellipse", name: "Origen", x: 52, y: 160, width: 14, height: 14, fill: "$arc.surface", stroke: { color: "$arc.accent", width: 3 } },
      { ...iconBox("arc-block-delivery-tracker-courier", "bike", 36, "$arc.accent", "$arc.accent-foreground"), x: 170, y: 88, radius: 999, shadow: SHADOW_RAISED },
      { ...iconBox("arc-block-delivery-tracker-home", "house", 32, "$arc.surface", "$arc.foreground"), x: 296, y: 40, radius: 999, stroke: { color: "$arc.border", width: 1 } },
    ],
  },
  line("arc-block-delivery-tracker-eta", "$arc.space.3", [col("arc-block-delivery-tracker-eta-copy", 2, [small("arc-block-delivery-tracker-eta-label", "Llega a las"), display("arc-block-delivery-tracker-eta-time", "14:32", "$arc.text.size.4xl", -1.56)], { width: "fill" }), badge("arc-block-delivery-tracker-eta-badge", "success", "En 8 min")], { width: "fill", align: "end" }),
  col("arc-block-delivery-tracker-stops", 0, [
    stop("arc-block-delivery-tracker-s1", "Pedido confirmado", "13:58", "done"),
    stop("arc-block-delivery-tracker-s2", "Recogido en Panadería Lumen", "14:16", "done"),
    stop("arc-block-delivery-tracker-s3", "De camino · a 1,2 km", "Ahora", "current"),
    stop("arc-block-delivery-tracker-s4", "Entregado en Calle Mayor 12", "14:32 aprox.", "next", true),
  ], { width: "fill" }),
  line("arc-block-delivery-tracker-courier-row", "$arc.space.3", [face("arc-block-delivery-tracker-courier-avatar", "DR", 36), col("arc-block-delivery-tracker-courier-copy", 0, [medium("arc-block-delivery-tracker-courier-name", "Diego Ruiz"), small("arc-block-delivery-tracker-courier-meta", "Bici eléctrica · 4,9 ★")], { width: "fill" }), use("arc-block-delivery-tracker-call", "arc-icon-button", { "arc-icon-button-icon": { icon: "phone" } }), use("arc-block-delivery-tracker-chat", "arc-icon-button", { "arc-icon-button-icon": { icon: "message-circle" } })], { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

// Pricing Calculator: asientos y facturación mueven los precios y la etiqueta de recomendado.
const tier = (id: string, name: string, price: string, perSeat: string, features: string[], recommended = false): JavNode =>
  col(id, "$arc.space.4", [
    line(`${id}-head`, "$arc.space.2", [medium(`${id}-name`, name, { fontSize: "$arc.text.size.base", width: "fill" }), ...(recommended ? [badge(`${id}-badge`, "info", "Recomendado")] : [])], { width: "fill" }),
    line(`${id}-price-row`, 6, [display(`${id}-price`, price, "$arc.text.size.4xl", -1.56), small(`${id}-period`, "/ mes")], { align: "end" }),
    small(`${id}-per`, perSeat, { fontSize: "$arc.text.size.sm" }),
    recommended ? primary(`${id}-cta`, `Elegir ${name}`, { width: "fill" }) : secondary(`${id}-cta`, `Elegir ${name}`, { width: "fill" }),
    col(`${id}-features`, "$arc.space.2", features.map((f, i) => line(`${id}-f${i}`, 8, [icon(`${id}-f${i}-icon`, "check", 14, "$arc.accent"), muted(`${id}-f${i}-text`, f)])), { width: "fill" }),
  ], { name, width: "fill", padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: recommended ? { color: "$arc.foreground", width: 1.5 } : { color: "$arc.border", width: 1 }, ...(recommended ? { shadow: SHADOW_RAISED } : {}) });

const pricingCalculator = pageBlock("arc-block-pricing-calculator", "PricingCalculator", [
  col("arc-block-pricing-calculator-top", "$arc.space.4", [display("arc-block-pricing-calculator-title", "Paga por lo que usa tu equipo", "$arc.text.size.3xl", -1.08, { textAlign: "center" }), muted("arc-block-pricing-calculator-sub", "Elige cuántas personas sois y cómo quieres pagar.", { width: "fill", textAlign: "center", fontSize: "$arc.text.size.lg" })], { width: "fill", align: "center" }),
  line("arc-block-pricing-calculator-controls", "$arc.space.8", [
    use("arc-block-pricing-calculator-seats", "arc-slider", { "arc-slider-label": { text: "Personas en el equipo" }, "arc-slider-readout": { text: "18" } }, { width: 480 }),
    use("arc-block-pricing-calculator-billing", "arc-segmented", { "arc-segmented-day-label": { text: "Mensual" }, "arc-segmented-week-label": { text: "Anual · −20 %" }, "arc-segmented-month": { visible: false } }),
  ], { width: "fill", justify: "center", align: "end", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
  line("arc-block-pricing-calculator-tiers", "$arc.space.4", [
    tier("arc-block-pricing-calculator-starter", "Inicial", "0 €", "Hasta 3 personas", ["Proyectos ilimitados", "Historial de 7 días"]),
    tier("arc-block-pricing-calculator-team", "Equipo", "173 €", "18 × 9,60 € con pago anual", ["Roles y permisos", "Historial ilimitado", "Soporte prioritario"], true),
    tier("arc-block-pricing-calculator-business", "Empresa", "342 €", "18 × 19 € · SSO y auditoría", ["SSO con SAML", "Registro de auditoría"]),
  ], { width: "fill", align: "start" }),
]);

export const ARC_COMMERCE_PAGES = { productListing, productDetail, walletCard, checkoutLive, deliveryTracker, pricingCalculator };

