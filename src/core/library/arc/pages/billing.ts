import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import {
  actions, badge, blockCard, box, brandMark, display, dot, face, ghost, head, input, kv, listRow, meter, muted, primary, rule, secondary, spacer, toggle, use,
} from "./kit.ts";

/**
 * Bloques de facturación y actividad de Arc: Usage Billing, Usage Pricing, Cancel Flow, Credit Top-up,
 * Invoice Studio y Activity Feed.
 */

/** Columnas de una gráfica de barras; las previstas, con borde discontinuo. */
const bars = (id: string, values: number[], height: number, projectedFrom = values.length, barWidth: number | "fill" = "fill"): JavNode =>
  line(id, 4, values.map((v, i) => box(`${id}-${i}`, i < projectedFrom ? "Real" : "Previsto", barWidth, Math.max(4, Math.round(height * v)), i < projectedFrom ? "$arc.accent" : "$arc.accent-subtle", { radius: [4, 4, 0, 0], ...(i < projectedFrom ? {} : { stroke: { color: "$arc.accent", width: 1, style: "dashed" } }) })), { name: "Barras", width: "fill", height, align: "end" });

// Usage Billing: gasto previsto, medidores contra límites, alertas y mejora de plan.
const usageMeter = (id: string, title: string, used: string, limit: string, ratio: number, warn = false): JavNode =>
  col(id, "$arc.space.2", [
    line(`${id}-top`, "$arc.space.2", [medium(`${id}-title`, title, { width: "fill" }), small(`${id}-value`, `${used} de ${limit}`, { fontSize: "$arc.text.size.sm", color: warn ? "$arc.warning" : "$arc.text-secondary" })], { width: "fill" }),
    meter(`${id}-bar`, 392, ratio, warn ? "$arc.warning" : "$arc.accent", 8),
  ], { name: title, width: "fill" });

const usageBilling = blockCard("arc-block-usage-billing", "UsageBilling", 960, [
  head("arc-block-usage-billing-head", "Uso y facturación", "Periodo del 1 al 31 de octubre · se factura el 1 de noviembre.", secondary("arc-block-usage-billing-alerts", "Alertas"), primary("arc-block-usage-billing-upgrade", "Mejorar plan")),
  line("arc-block-usage-billing-body", "$arc.space.5", [
    col("arc-block-usage-billing-spend", "$arc.space.4", [
      line("arc-block-usage-billing-spend-top", "$arc.space.3", [
        col("arc-block-usage-billing-spend-copy", 2, [small("arc-block-usage-billing-spend-label", "Gasto hasta hoy"), display("arc-block-usage-billing-spend-value", "248,60 €", "$arc.text.size.3xl")], { width: "fill" }),
        col("arc-block-usage-billing-proj", 2, [small("arc-block-usage-billing-proj-label", "Previsión a fin de mes"), medium("arc-block-usage-billing-proj-value", "312 €", { fontSize: "$arc.text.size.lg" })], { align: "end" }),
      ], { width: "fill", align: "end" }),
      bars("arc-block-usage-billing-chart", [0.2, 0.28, 0.32, 0.4, 0.46, 0.5, 0.58, 0.63, 0.7, 0.74, 0.8, 0.86, 0.92, 1], 140, 10),
      line("arc-block-usage-billing-axis", 0, [small("arc-block-usage-billing-axis-1", "1 oct", { width: "fill" }), small("arc-block-usage-billing-axis-2", "Hoy · 24 oct", { width: "fill", textAlign: "center" }), small("arc-block-usage-billing-axis-3", "31 oct", { width: "fill", textAlign: "right" })], { width: "fill" }),
    ], { width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
    col("arc-block-usage-billing-meters", "$arc.space.5", [
      usageMeter("arc-block-usage-billing-api", "Llamadas a la API", "8,1 M", "10 M", 0.81, true),
      usageMeter("arc-block-usage-billing-storage", "Almacenamiento", "42 GB", "100 GB", 0.42),
      usageMeter("arc-block-usage-billing-bandwidth", "Transferencia", "610 GB", "1 TB", 0.61),
      line("arc-block-usage-billing-alert", "$arc.space.2", [icon("arc-block-usage-billing-alert-icon", "triangle-alert", 16, "$arc.warning"), small("arc-block-usage-billing-alert-text", "Llegarás al límite de API el 28 oct. Los excesos se cobran a 4 € por millón.", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })], { width: "fill", align: "start", padding: "$arc.space.3", radius: "$arc.radius.control", fill: "$arc.warning-subtle" }),
    ], { width: 424, padding: "$arc.space.5", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", align: "start" }),
]);

// Usage Pricing: deslizadores de asientos y tráfico que eligen el plan.
const planCard = (id: string, name: string, price: string, note: string, recommended = false): JavNode =>
  col(id, "$arc.space.3", [
    line(`${id}-top`, "$arc.space.2", [medium(`${id}-name`, name, { width: "fill" }), ...(recommended ? [badge(`${id}-badge`, "info", "Recomendado")] : [])], { width: "fill" }),
    line(`${id}-price-row`, 4, [display(`${id}-price`, price, "$arc.text.size.2xl", -0.84), small(`${id}-period`, "/ mes")], { align: "end" }),
    small(`${id}-note`, note, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" }),
  ], { name, width: "fill", padding: "$arc.space.5", radius: "$arc.radius.panel", fill: recommended ? "$arc.accent-tint" : "$arc.surface", stroke: recommended ? { color: "$arc.accent", width: 2 } : { color: "$arc.border", width: 1 } });

const usagePricing = blockCard("arc-block-usage-pricing", "UsagePricing", 880, [
  head("arc-block-usage-pricing-head", "Calcula tu plan", "Mueve los deslizadores y te decimos qué plan te sale más a cuenta."),
  line("arc-block-usage-pricing-sliders", "$arc.space.6", [
    use("arc-block-usage-pricing-seats", "arc-slider", { "arc-slider-label": { text: "Asientos" }, "arc-slider-readout": { text: "14" } }, { width: "fill" }),
    use("arc-block-usage-pricing-traffic", "arc-slider", { "arc-slider-label": { text: "Visitas al mes" }, "arc-slider-readout": { text: "250.000" }, "arc-slider-fill": { width: 120 } }, { width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-usage-pricing-plans", "$arc.space.4", [
    planCard("arc-block-usage-pricing-starter", "Inicial", "49 €", "Hasta 5 asientos y 50.000 visitas."),
    planCard("arc-block-usage-pricing-growth", "Crecimiento", "189 €", "Tus 14 asientos y 250.000 visitas, sin excesos.", true),
    planCard("arc-block-usage-pricing-scale", "Escala", "490 €", "Asientos ilimitados y SLA del 99,99 %."),
  ], { width: "fill", align: "start" }),
  actions("arc-block-usage-pricing-actions", [secondary("arc-block-usage-pricing-sales", "Hablar con ventas"), primary("arc-block-usage-pricing-choose", "Elegir Crecimiento")], small("arc-block-usage-pricing-note", "Precios sin IVA. Pago anual: dos meses gratis.", { fontSize: "$arc.text.size.sm" })),
]);

// Cancel Flow: cada motivo trae una oferta y la cancelación se mantiene pulsada.
const cancelFlow = blockCard("arc-block-cancel-flow", "CancelFlow", 560, [
  head("arc-block-cancel-flow-head", "¿Por qué te vas?", "Tu respuesta nos ayuda a mejorar. Tu plan sigue activo hasta el 30 de noviembre."),
  use("arc-block-cancel-flow-reasons", "arc-radio-group", {
    "arc-radio-group-legend": { visible: false },
    "arc-radio-public-title": { text: "Es demasiado caro" }, "arc-radio-public-description": { text: "El precio no encaja con lo que usamos." },
    "arc-radio-team-title": { text: "Me falta una función" }, "arc-radio-team-description": { text: "Necesito algo que Arc aún no hace." },
    "arc-radio-private-title": { text: "Solo era un proyecto puntual" }, "arc-radio-private-description": { text: "Ya terminé lo que necesitaba." },
  }, { width: "fill" }),
  col("arc-block-cancel-flow-offer", "$arc.space.3", [
    line("arc-block-cancel-flow-offer-top", "$arc.space.2", [icon("arc-block-cancel-flow-offer-icon", "gift", 18, "$arc.accent-strong"), medium("arc-block-cancel-flow-offer-title", "Quédate 3 meses al 50 %", { width: "fill" })], { width: "fill" }),
    small("arc-block-cancel-flow-offer-text", "Pasarías de 72 € a 36 € al mes hasta febrero. Sin permanencia.", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" }),
    use("arc-block-cancel-flow-offer-accept", "arc-button-sm", { "arc-button-sm-label": { text: "Aplicar el descuento" } }),
  ], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.accent-tint", stroke: { color: "$arc.accent-tint-border", width: 1 } }),
  actions("arc-block-cancel-flow-actions", [
    secondary("arc-block-cancel-flow-keep", "Mantener mi plan"),
    line("arc-block-cancel-flow-hold", 0, [box("arc-block-cancel-flow-hold-progress", "Progreso", 40, "fill", "$arc.danger-border"), t("arc-block-cancel-flow-hold-label", "Mantén para cancelar", { color: "$arc.danger", fontWeight: "$arc.text.weight.medium" })], { name: "Mantener para cancelar", gap: 14, padding: [0, 16, 0, 0], height: 44, radius: "$arc.radius.control", fill: "$arc.danger-subtle", stroke: { color: "$arc.danger-border", width: 1 }, clip: true }),
  ]),
]);

// Credit Top-up: saldo, uso de 14 días, packs, importe propio y recarga automática.
const pack = (id: string, credits: string, price: string, bonus: string | undefined, selected = false): JavNode =>
  col(id, 4, [
    line(`${id}-top`, 4, [medium(`${id}-credits`, credits, { width: "fill" }), ...(bonus ? [badge(`${id}-bonus`, "success", bonus)] : [])], { width: "fill" }),
    small(`${id}-price`, price, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" }),
  ], { name: credits, width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: selected ? "$arc.accent-tint" : "$arc.surface", stroke: selected ? { color: "$arc.accent", width: 2 } : { color: "$arc.border", width: 1 } });

const creditTopup = blockCard("arc-block-credit-topup", "CreditTopup", 560, [
  line("arc-block-credit-topup-balance", "$arc.space.4", [
    col("arc-block-credit-topup-balance-copy", 2, [small("arc-block-credit-topup-balance-label", "Saldo de créditos IA"), display("arc-block-credit-topup-balance-value", "12.480", "$arc.text.size.4xl", -1.56), small("arc-block-credit-topup-balance-days", "Te duran unos 9 días al ritmo actual", { fontSize: "$arc.text.size.sm", color: "$arc.warning" })], { width: "fill" }),
    col("arc-block-credit-topup-chart", 6, [bars("arc-block-credit-topup-bars", [0.4, 0.55, 0.3, 0.7, 0.62, 0.45, 0.8, 0.5, 0.66, 0.9, 0.58, 0.72, 0.85, 1], 64, 14, 8), small("arc-block-credit-topup-chart-label", "Últimos 14 días")], { width: 200 }),
  ], { width: "fill", align: "end" }),
  line("arc-block-credit-topup-packs", "$arc.space.2", [pack("arc-block-credit-topup-p1", "10.000", "10 €", undefined), pack("arc-block-credit-topup-p2", "50.000", "45 €", "+10 %", true), pack("arc-block-credit-topup-p3", "120.000", "99 €", "+20 %")], { width: "fill" }),
  use("arc-block-credit-topup-custom", "arc-slider", { "arc-slider-label": { text: "Importe personalizado" }, "arc-slider-readout": { text: "30 € · 30.000 créditos" } }, { width: "fill" }),
  line("arc-block-credit-topup-auto", "$arc.space.3", [col("arc-block-credit-topup-auto-copy", 2, [medium("arc-block-credit-topup-auto-title", "Recarga automática"), small("arc-block-credit-topup-auto-text", "Añade 50.000 créditos cuando bajes de 2.000.", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { width: "fill" }), toggle("arc-block-credit-topup-auto-switch", true)], { width: "fill" }),
  line("arc-block-credit-topup-card", "$arc.space.3", [brandMark("arc-block-credit-topup-card-mark", "V", "$arc.series-1", 28), medium("arc-block-credit-topup-card-number", "Visa •••• 4242", { width: "fill" }), ghost("arc-block-credit-topup-card-change", "Cambiar")], { width: "fill", padding: [4, 4, 4, 12], radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 } }),
  primary("arc-block-credit-topup-buy", "Comprar 50.000 créditos · 45 €", { width: "fill" }),
]);

// Invoice Studio: factura editable con totales en vivo y guardado claro.
const item = (id: string, desc: string, qty: string, price: string, total: string, first = false): JavNode =>
  listRow(id, desc, [t(`${id}-desc`, desc, { width: "fill" }), t(`${id}-qty`, qty, { width: 64, textAlign: "right" }), t(`${id}-price`, price, { width: 96, textAlign: "right" }), medium(`${id}-total`, total, { width: 104, textAlign: "right" })], first);

const invoiceStudio = blockCard("arc-block-invoice-studio", "InvoiceStudio", 880, [
  line("arc-block-invoice-studio-top", "$arc.space.4", [
    col("arc-block-invoice-studio-title-col", 4, [line("arc-block-invoice-studio-title-row", "$arc.space.2", [display("arc-block-invoice-studio-title", "Factura F-2026-0142", "$arc.text.size.2xl", -0.84), badge("arc-block-invoice-studio-status", "warning", "Borrador")]), small("arc-block-invoice-studio-dates", "Emitida el 30 oct 2026 · vence el 29 nov 2026", { fontSize: "$arc.text.size.sm" })], { width: "fill" }),
    secondary("arc-block-invoice-studio-preview", "Vista previa"),
  ], { width: "fill" }),
  line("arc-block-invoice-studio-parties", "$arc.space.4", [
    col("arc-block-invoice-studio-from", 2, [small("arc-block-invoice-studio-from-label", "De"), medium("arc-block-invoice-studio-from-name", "Lumen Studio S.L."), small("arc-block-invoice-studio-from-meta", "B-12345678 · Calle Mayor 12, Madrid", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { width: "fill" }),
    col("arc-block-invoice-studio-to", 2, [small("arc-block-invoice-studio-to-label", "Para"), medium("arc-block-invoice-studio-to-name", "Norte Arquitectura"), small("arc-block-invoice-studio-to-meta", "B-87654321 · Avda. del Puerto 3, Valencia", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })], { width: "fill" }),
  ], { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.surface-muted" }),
  col("arc-block-invoice-studio-items", 0, [
    line("arc-block-invoice-studio-cols", 0, [small("arc-block-invoice-studio-col-desc", "Concepto", { width: "fill" }), small("arc-block-invoice-studio-col-qty", "Cant.", { width: 64, textAlign: "right" }), small("arc-block-invoice-studio-col-price", "Precio", { width: 96, textAlign: "right" }), small("arc-block-invoice-studio-col-total", "Total", { width: 104, textAlign: "right" })], { width: "fill", padding: [0, 0, 6, 0] }),
    item("arc-block-invoice-studio-i1", "Diseño de la web corporativa", "1", "2.400,00 €", "2.400,00 €", true),
    item("arc-block-invoice-studio-i2", "Sesiones de fotografía", "3", "350,00 €", "1.050,00 €"),
    line("arc-block-invoice-studio-i3", "$arc.space.3", [input("arc-block-invoice-studio-i3-desc", "Mantenimiento mensual"), input("arc-block-invoice-studio-i3-qty", "2", { width: 64 }), input("arc-block-invoice-studio-i3-price", "180,00", { width: 96 }), medium("arc-block-invoice-studio-i3-total", "360,00 €", { width: 104, textAlign: "right" })], { width: "fill", padding: ["$arc.space.3", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
    ghost("arc-block-invoice-studio-add", "+ Añadir concepto"),
  ], { width: "fill" }),
  line("arc-block-invoice-studio-bottom", "$arc.space.6", [
    use("arc-block-invoice-studio-notes", "arc-textarea", { "arc-textarea-label": { text: "Notas" }, "arc-textarea-value": { text: "Transferencia a ES12 3456 7890 1234 5678 9012." } }, { width: "fill" }),
    col("arc-block-invoice-studio-totals", "$arc.space.2", [kv("arc-block-invoice-studio-subtotal", "Base imponible", "3.810,00 €"), kv("arc-block-invoice-studio-vat", "IVA (21 %)", "800,10 €"), kv("arc-block-invoice-studio-irpf", "IRPF (−15 %)", "−571,50 €"), rule("arc-block-invoice-studio-totals-rule", "$arc.border"), kv("arc-block-invoice-studio-total", "Total", "4.038,60 €", true)], { width: 300 }),
  ], { width: "fill", align: "start" }),
  line("arc-block-invoice-studio-savebar", "$arc.space.3", [dot("arc-block-invoice-studio-savebar-dot", "$arc.warning"), t("arc-block-invoice-studio-savebar-text", "Cambios sin guardar", { width: "fill" }), ghost("arc-block-invoice-studio-discard", "Descartar"), primary("arc-block-invoice-studio-save", "Guardar y enviar")], { width: "fill", padding: [6, 6, 6, 18], radius: "$arc.radius.pill", fill: "$arc.surface-raised", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
]);

// Activity Feed: agrupada por día sobre una línea de avatares.
const event = (id: string, who: string, short: string, action: string, target: string, time: string, unread = false, detail?: string): JavNode =>
  line(id, "$arc.space.3", [
    col(`${id}-rail`, 0, [face(`${id}-avatar`, short, 32)], { height: "fill" }),
    col(`${id}-copy`, 6, [
      line(`${id}-text`, 4, [medium(`${id}-who`, who), muted(`${id}-action`, action), medium(`${id}-target`, target)], { width: "fill", wrap: true }),
      ...(detail ? [line(`${id}-detail`, 0, [t(`${id}-detail-text`, detail, { width: "fill", color: "$arc.text-secondary" })], { width: "fill", padding: "$arc.space.3", radius: 12, fill: "$arc.surface-muted" })] : []),
      small(`${id}-time`, time),
    ], { width: "fill" }),
    ...(unread ? [dot(`${id}-unread`, "$arc.accent")] : []),
  ], { name: `${who} ${action}`, width: "fill", align: "start", padding: ["$arc.space.3", 0] });

const activityFeed = blockCard("arc-block-activity-feed", "ActivityFeed", 640, [
  head("arc-block-activity-feed-head", "Actividad", "Lo que ha pasado en el espacio Atlas.", ghost("arc-block-activity-feed-read", "Marcar todo como leído")),
  line("arc-block-activity-feed-toolbar", "$arc.space.3", [
    use("arc-block-activity-feed-filter", "arc-segmented", { "arc-segmented-day-label": { text: "Todo" }, "arc-segmented-week-label": { text: "Comentarios" }, "arc-segmented-month-label": { text: "Despliegues" } }),
    spacer("arc-block-activity-feed-toolbar-gap"),
    line("arc-block-activity-feed-new", 6, [icon("arc-block-activity-feed-new-icon", "arrow-up", 14, "$arc.accent-foreground"), small("arc-block-activity-feed-new-text", "3 novedades", { color: "$arc.accent-foreground", fontWeight: "$arc.text.weight.medium" })], { height: 30, padding: [0, 12], radius: "$arc.radius.pill", fill: "$arc.accent" }),
  ], { width: "fill" }),
  col("arc-block-activity-feed-today", 0, [
    small("arc-block-activity-feed-today-label", "Hoy", { fontWeight: "$arc.text.weight.medium" }),
    event("arc-block-activity-feed-e1", "Lucía", "LC", "comentó en", "Rediseño web", "hace 12 min", true, "«Podemos subir el contraste del pie en oscuro.»"),
    event("arc-block-activity-feed-e2", "Andrés", "AM", "desplegó", "v2.4.1 a producción", "hace 1 h", true),
  ], { width: "fill" }),
  col("arc-block-activity-feed-yesterday", 0, [
    small("arc-block-activity-feed-yesterday-label", "Ayer", { fontWeight: "$arc.text.weight.medium" }),
    event("arc-block-activity-feed-e3", "Rosa", "RS", "cerró", "Bug del toast en móvil", "18:42"),
    event("arc-block-activity-feed-e4", "Jav", "JV", "invitó a", "marta@lumen.io", "11:05"),
  ], { width: "fill", padding: ["$arc.space.3", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
], { gap: "$arc.space.4" });

export const ARC_BILLING_PAGES = { usageBilling, usagePricing, cancelFlow, creditTopup, invoiceStudio, activityFeed };

