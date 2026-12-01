import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { button, mark, use } from "./shell.ts";

/**
 * Bloques de marketing de Arc (1200 de ancho): Site Header, Hero, Logo Cloud, Feature Bento, Stats Band,
 * Pricing, Testimonial, FAQ, CTA y Site Footer. Composiciones con instancias del kit.
 */

const WIDTH = 1200;
const GUTTER = 64;

// `fill` aún tiene el tipo heredado de un color; en ejecución acepta capas de degradado (spec 012).
const gradient = (from: string, to: string, angle = 100): string => ({ type: "linear", angle, stops: [from, to] }) as unknown as string;
const BRAND = gradient("$arc.gradient-from", "$arc.gradient-to");
const BRAND_SOFT = gradient("$arc.gradient-soft-from", "$arc.gradient-soft-to", 135);

const display = (id: string, text: string, size: string, tracking: number, extra: Partial<JavNode> = {}) =>
  t(id, text, { fontFamily: "$arc.font.display", fontSize: size, fontWeight: "$arc.text.weight.medium", letterSpacing: tracking, lineHeight: "$arc.text.leading.display", ...extra });

const lead = (id: string, text: string, width: number | "fill", center = false) =>
  t(id, text, { fontSize: "$arc.text.size.lg", color: "$arc.text-secondary", width, ...(center ? { textAlign: "center" } : {}) });

const block = (id: string, name: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode =>
  col(id, "$arc.space.10", children, { name, reusable: true, width: WIDTH, padding: [96, GUTTER], fill: "$arc.background", ...extra });

const sectionTitle = (id: string, title: string, sub: string, center = true): JavNode =>
  col(id, "$arc.space.3", [display(`${id}-title`, title, "$arc.text.size.3xl", -1.08, center ? { textAlign: "center", width: 720 } : { width: "fill" }), lead(`${id}-sub`, sub, center ? 600 : "fill", center)], { width: "fill", align: center ? "center" : "start" });

const logo = (id: string): JavNode => line(id, 10, [mark(`${id}-mark`, "A"), medium(`${id}-name`, "Arc", { fontSize: "$arc.text.size.base" })], { name: "Logo" });

const siteHeader = line(
  "arc-block-site-header",
  "$arc.space.8",
  [
    logo("arc-block-site-header-logo"),
    line("arc-block-site-header-nav", "$arc.space.6", ["Producto", "Precios", "Docs", "Blog"].map((text, i) => t(`arc-block-site-header-link-${i}`, text, { color: "$arc.text-secondary" })), { width: "fill", justify: "center" }),
    button("arc-block-site-header-login", "arc-button-ghost", "Entrar"),
    button("arc-block-site-header-start", "arc-button-sm", "Empezar"),
  ],
  { name: "Arc/Block/SiteHeader", reusable: true, width: WIDTH, height: 72, padding: [0, 32], fill: "$arc.background", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } },
);

const hero = block(
  "arc-block-hero",
  "Arc/Block/Hero",
  [
    col("arc-block-hero-copy", "$arc.space.6", [
      line("arc-block-hero-pill", 6, [small("arc-block-hero-pill-new", "Nuevo", { fontWeight: "$arc.text.weight.medium", color: "$arc.gradient-foreground" }), small("arc-block-hero-pill-text", "Arc 2.0 ya está aquí", { color: "$arc.gradient-foreground" }), icon("arc-block-hero-pill-icon", "arrow-right", 14, "$arc.gradient-foreground")], { height: 30, padding: [0, 12], radius: "$arc.radius.pill", fill: BRAND }),
      display("arc-block-hero-title", "Interfaces que se sienten vivas", "$arc.text.size.5xl", -2.16, { width: 880, textAlign: "center" }),
      lead("arc-block-hero-sub", "Componentes y bloques con movimiento, accesibles y listos para copiar. Maqueta tu app en una tarde.", 600, true),
      line("arc-block-hero-actions", "$arc.space.3", [button("arc-block-hero-start", "arc-button-lg", "Empezar gratis"), button("arc-block-hero-docs", "arc-button-secondary", "Ver componentes")]),
    ], { width: "fill", align: "center" }),
    line("arc-block-hero-shot", "$arc.space.4", [
      use("arc-block-hero-metric-1", "arc-metric-card", undefined, { width: "fill" }),
      use("arc-block-hero-metric-2", "arc-metric-card", { "arc-metric-card-label": { text: "Usuarios activos" }, "arc-metric-card-value": { text: "12.840" }, "arc-metric-card-trend-text": { text: "+8,1 %" }, "arc-metric-card-note": { text: "Frente a 11.880 la semana pasada." } }, { width: "fill" }),
      use("arc-block-hero-metric-3", "arc-metric-card", { "arc-metric-card-label": { text: "Conversión" }, "arc-metric-card-value": { text: "4,6 %" }, "arc-metric-card-trend-text": { text: "+0,4 pts" }, "arc-metric-card-note": { text: "Mejor semana del trimestre." } }, { width: "fill" }),
    ], { name: "Captura", width: "fill", align: "start", padding: "$arc.space.6", radius: "$arc.radius.surface", fill: BRAND_SOFT, stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_FLOATING }),
  ],
  { align: "center", padding: [96, GUTTER, 80, GUTTER] },
);

const LOGOS: [string, string][] = [["Lumen", "sun"], ["Norte", "compass"], ["Brisa", "wind"], ["Vértice", "triangle"], ["Halo", "circle-dashed"], ["Órbita", "orbit"]];

const logoCloud = col(
  "arc-block-logos",
  "$arc.space.6",
  [
    small("arc-block-logos-title", "Equipos que ya construyen con Arc", { fontSize: "$arc.text.size.sm" }),
    line("arc-block-logos-row", "$arc.space.12", LOGOS.map(([name, glyph], i) => line(`arc-block-logos-${i}`, 8, [icon(`arc-block-logos-${i}-icon`, glyph, 20), display(`arc-block-logos-${i}-name`, name, "$arc.text.size.lg", -0.36, { color: "$arc.text-muted" })], { name })), { justify: "center" }),
  ],
  { name: "Arc/Block/LogoCloud", reusable: true, width: WIDTH, align: "center", padding: [48, GUTTER], fill: "$arc.background" },
);

const feature = (id: string, glyph: string, title: string, text: string, width: number, extra: JavNode[] = []): JavNode =>
  col(id, "$arc.space.3", [
    { id: `${id}-icon-box`, type: "frame", name: "Icono", width: 40, height: 40, layout: "horizontal", align: "center", justify: "center", radius: 12, fill: BRAND_SOFT, stroke: { color: "$arc.border", width: 1 }, children: [icon(`${id}-icon`, glyph, 18, "$arc.foreground")] },
    t(`${id}-title`, title, { fontSize: "$arc.text.size.base", fontWeight: "$arc.text.weight.medium" }),
    t(`${id}-text`, text, { color: "$arc.text-secondary", width: "fill" }),
    ...extra,
  ], { name: title, width, height: 240, padding: "$arc.space.6", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } });

// Contenido de 1072 (1200 − 2×64): fila de 704 + 352 y fila de 3 × 352, con 16 de separación.
const featureBento = block("arc-block-features", "Arc/Block/FeatureBento", [
  sectionTitle("arc-block-features-head", "Todo lo que necesita una app", "Desde el primer botón hasta el panel de facturación, con el mismo lenguaje."),
  col("arc-block-features-grid", 16, [
    line("arc-block-features-row-1", 16, [
      feature("arc-block-features-motion", "sparkles", "Movimiento con intención", "Cada transición explica qué pasó: los botones se aprietan, los paneles se deslizan y los textos cambian sin saltos.", 704, [
        line("arc-block-features-motion-demo", "$arc.space.3", [use("arc-block-features-motion-chips", "arc-chip-group")], { width: "fill", padding: ["$arc.space.2", 0, 0, 0] }),
      ]),
      feature("arc-block-features-a11y", "accessibility", "Accesible de serie", "Teclado, foco y lectores de pantalla en cada componente.", 352),
    ], { align: "start" }),
    line("arc-block-features-row-2", 16, [
      feature("arc-block-features-themes", "palette", "Temas y acentos", "Claro, oscuro y ocho acentos con un atributo.", 352),
      feature("arc-block-features-copy", "clipboard-copy", "Copia y pega", "Instala con la CLI de shadcn: el código es tuyo.", 352),
      feature("arc-block-features-ai", "bot", "Pensado para agentes", "Metadatos y skills para que tu agente elija bien.", 352),
    ], { align: "start" }),
  ], { width: "fill" }),
]);

const stat = (id: string, value: string, text: string, first = false): JavNode =>
  col(id, "$arc.space.2", [display(`${id}-value`, value, "$arc.text.size.4xl", -1.56), t(`${id}-label`, text, { color: "$arc.text-secondary" })], { name: text, width: "fill", padding: [0, "$arc.space.6"], ...(first ? {} : { stroke: { color: "$arc.border", width: 1, sides: ["left"] } }) });

const statsBand = line(
  "arc-block-stats",
  0,
  [stat("arc-block-stats-components", "240+", "componentes y bloques", true), stat("arc-block-stats-teams", "18k", "equipos lo usan"), stat("arc-block-stats-time", "3×", "más rápido al maquetar"), stat("arc-block-stats-a11y", "100 %", "navegable con teclado")],
  { name: "Arc/Block/StatsBand", reusable: true, width: WIDTH, padding: [56, GUTTER], fill: "$arc.background", stroke: { color: "$arc.border", width: 1, sides: ["top", "bottom"] } },
);

const check = (id: string, text: string): JavNode => line(id, 10, [icon(`${id}-icon`, "check", 16, "$arc.accent"), t(`${id}-text`, text, { color: "$arc.text-secondary" })], { name: text });

function tier(id: string, name: string, price: string, description: string, cta: [string, string], features: string[], featured = false): JavNode {
  return col(
    id,
    "$arc.space.5",
    [
      line(`${id}-head`, "$arc.space.2", [medium(`${id}-name`, name, { fontSize: "$arc.text.size.base", width: "fill" }), ...(featured ? [use(`${id}-badge`, "arc-badge-info", { "arc-badge-info-label": { text: "Más elegido" } })] : [])], { width: "fill" }),
      line(`${id}-price-row`, 6, [display(`${id}-price`, price, "$arc.text.size.4xl", -1.56), t(`${id}-period`, "/ mes", { color: "$arc.text-muted" })], { align: "end" }),
      t(`${id}-description`, description, { color: "$arc.text-secondary", width: "fill" }),
      button(`${id}-cta`, cta[0], cta[1], { width: "fill" }),
      col(`${id}-features`, "$arc.space.3", features.map((f, i) => check(`${id}-feature-${i}`, f)), { width: "fill", padding: ["$arc.space.5", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
    ],
    {
      name,
      width: "fill",
      padding: "$arc.space.6",
      radius: "$arc.radius.surface",
      fill: "$arc.surface",
      stroke: featured ? { color: "$arc.foreground", width: 1.5 } : { color: "$arc.border", width: 1 },
      ...(featured ? { shadow: SHADOW_RAISED } : {}),
    },
  );
}

const pricing = block("arc-block-pricing", "Arc/Block/Pricing", [
  col("arc-block-pricing-top", "$arc.space.6", [
    sectionTitle("arc-block-pricing-head", "Precios sencillos", "Empieza gratis. Paga cuando tu equipo crezca."),
    use("arc-block-pricing-period", "arc-segmented", { "arc-segmented-day-label": { text: "Mensual" }, "arc-segmented-week-label": { text: "Anual · −20 %" }, "arc-segmented-month": { visible: false } }),
  ], { width: "fill", align: "center" }),
  line("arc-block-pricing-tiers", "$arc.space.4", [
    tier("arc-block-pricing-free", "Gratis", "0 €", "Para probar Arc en un proyecto personal.", ["arc-button-secondary", "Empezar"], ["120 componentes gratuitos", "Temas claro y oscuro", "Actualizaciones de la comunidad"]),
    tier("arc-block-pricing-pro", "Pro", "12 €", "Para quien diseña y construye a diario.", ["arc-button", "Pasar a Pro"], ["Todos los componentes y bloques", "8 acentos y skills para agentes", "Soporte por correo"], true),
    tier("arc-block-pricing-team", "Equipo", "39 €", "Para equipos con un sistema compartido.", ["arc-button-secondary", "Hablar con ventas"], ["Todo lo de Pro", "Hasta 10 asientos", "Facturación centralizada"]),
  ], { width: "fill", align: "start" }),
]);

const testimonial = block(
  "arc-block-testimonial",
  "Arc/Block/Testimonial",
  [
    icon("arc-block-testimonial-quote", "quote", 32, "$arc.text-muted"),
    display("arc-block-testimonial-text", "«Pasamos de una semana a una tarde para maquetar el panel de facturación. Y se siente mejor que lo que teníamos.»", "$arc.text.size.2xl", -0.84, { width: 820, textAlign: "center" }),
    line("arc-block-testimonial-author", "$arc.space.3", [use("arc-block-testimonial-avatar", "arc-avatar-lg"), col("arc-block-testimonial-who", 0, [medium("arc-block-testimonial-name", "Lucía Campos"), t("arc-block-testimonial-role", "Diseño de producto en Lumen", { color: "$arc.text-secondary" })])]),
    line("arc-block-testimonial-dots", 6, [0, 1, 2, 3].map((i) => ({ id: `arc-block-testimonial-dot-${i}`, type: "frame" as const, name: "Punto", width: i === 0 ? 20 : 6, height: 6, radius: 999, fill: i === 0 ? "$arc.foreground" : "$arc.border-strong" }))),
  ],
  { align: "center", gap: "$arc.space.8" },
);

const faq = line(
  "arc-block-faq",
  GUTTER,
  [
    col("arc-block-faq-intro", "$arc.space.4", [
      display("arc-block-faq-title", "Preguntas frecuentes", "$arc.text.size.3xl", -1.08, { width: "fill" }),
      lead("arc-block-faq-sub", "Si no está aquí, escríbenos y te respondemos en un día.", "fill"),
      line("arc-block-faq-contact", 6, [medium("arc-block-faq-contact-label", "Contactar"), icon("arc-block-faq-contact-icon", "arrow-right", 14, "$arc.foreground")]),
    ], { width: 360 }),
    use("arc-block-faq-list", "arc-accordion", undefined, { width: "fill" }),
  ],
  { name: "Arc/Block/Faq", reusable: true, width: WIDTH, align: "start", padding: [96, GUTTER], fill: "$arc.background" },
);

const cta = col(
  "arc-block-cta",
  0,
  [
    col("arc-block-cta-card", "$arc.space.6", [
      display("arc-block-cta-title", "Diseña tu próxima app hoy", "$arc.text.size.4xl", -1.56, { color: "$arc.gradient-foreground", textAlign: "center", width: 720 }),
      lead("arc-block-cta-sub", "Instala el primer componente en menos de un minuto.", 520, true),
      line("arc-block-cta-actions", "$arc.space.3", [button("arc-block-cta-start", "arc-button-lg", "Empezar gratis"), button("arc-block-cta-docs", "arc-button-secondary", "Leer la guía")]),
    ], { width: "fill", align: "center", padding: [72, GUTTER], radius: "$arc.radius.surface", fill: BRAND }),
  ],
  { name: "Arc/Block/Cta", reusable: true, width: WIDTH, padding: [64, GUTTER], fill: "$arc.background" },
);

const FOOTER_LINKS: [string, string[]][] = [
  ["Producto", ["Componentes", "Bloques", "Precios", "Novedades"]],
  ["Recursos", ["Documentación", "Guías", "Skills", "Estado"]],
  ["Empresa", ["Sobre Arc", "Blog", "Empleo", "Contacto"]],
  ["Legal", ["Privacidad", "Términos", "Licencia", "Cookies"]],
];

const siteFooter = col(
  "arc-block-site-footer",
  "$arc.space.12",
  [
    line("arc-block-site-footer-top", GUTTER, [
      col("arc-block-site-footer-brand", "$arc.space.4", [
        logo("arc-block-site-footer-logo"),
        t("arc-block-site-footer-tagline", "Componentes con movimiento para gente que cuida los detalles.", { color: "$arc.text-secondary", width: "fill" }),
        line("arc-block-site-footer-newsletter", "$arc.space.2", [
          line("arc-block-site-footer-email", 0, [t("arc-block-site-footer-email-text", "tu@correo.com", { color: "$arc.text-muted", width: "fill" })], { width: "fill", height: 44, padding: [0, "$arc.space.3"], radius: "$arc.radius.control", fill: "$arc.surface", stroke: { color: "$arc.border-strong", width: 1 } }),
          button("arc-block-site-footer-subscribe", "arc-button", "Suscribirme"),
        ], { width: "fill" }),
      ], { width: 360 }),
      line(
        "arc-block-site-footer-columns",
        "$arc.space.8",
        FOOTER_LINKS.map(([title, links], i) => col(`arc-block-site-footer-col-${i}`, "$arc.space.3", [medium(`arc-block-site-footer-col-${i}-title`, title), ...links.map((l, j) => t(`arc-block-site-footer-col-${i}-link-${j}`, l, { color: "$arc.text-secondary" }))], { name: title, width: "fill" })),
        { width: "fill", align: "start" },
      ),
    ], { width: "fill", align: "start" }),
    line("arc-block-site-footer-bottom", "$arc.space.4", [
      small("arc-block-site-footer-copy", "© 2026 Arc. Hecho con cuidado.", { fontSize: "$arc.text.size.sm", width: "fill" }),
      ...["globe", "mail", "rss"].map((g) => icon(`arc-block-site-footer-social-${g}`, g, 18, "$arc.text-secondary")),
    ], { width: "fill", padding: ["$arc.space.6", 0, 0, 0], stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/Block/SiteFooter", reusable: true, width: WIDTH, padding: [64, GUTTER, "$arc.space.10", GUTTER], fill: "$arc.background", stroke: { color: "$arc.border", width: 1, sides: ["top"] } },
);

export const ARC_MARKETING_BLOCKS = { siteHeader, hero, logoCloud, featureBento, statsBand, pricing, testimonial, faq, cta, siteFooter };
