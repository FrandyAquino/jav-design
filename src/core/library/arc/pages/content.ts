import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_FLOATING, SHADOW_RAISED, small, t } from "../parts.ts";
import { mark } from "../blocks/shell.ts";
import { badge, BRAND, BRAND_SOFT, chip, display, face, gradient, iconBox, input, muted, pageBlock, paint, photo, primary, select, spacer, use } from "./kit.ts";

/**
 * Bloques de contenido y marketing de Arc: Blog Grid, Changelog Feed, Comparison Table, Contact Section,
 * Newsletter Signup y Hero Signup (1200 de ancho).
 */

const PHOTOS = [BRAND, BRAND_SOFT, gradient("$arc.gradient-to", "$arc.gradient-from", 160)];
const title = (id: string, text: string, sub: string, center = false): JavNode =>
  col(id, "$arc.space.3", [display(`${id}-title`, text, "$arc.text.size.3xl", -1.08, center ? { textAlign: "center" } : {}), muted(`${id}-sub`, sub, { fontSize: "$arc.text.size.lg", ...(center ? { textAlign: "center", width: 640 } : { width: "fill" }) })], { width: "fill", ...(center ? { align: "center" } : {}) });

const byline = (id: string, short: string, who: string, meta: string): JavNode =>
  line(id, "$arc.space.2", [face(`${id}-avatar`, short, 24), small(`${id}-who`, who, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" }), small(`${id}-meta`, meta)]);

// Blog Grid: destacado, filtro por categoría, tarjetas y paginación.
const post = (id: string, i: number, cat: string, heading: string, excerpt: string, short: string, who: string, meta: string): JavNode =>
  col(id, "$arc.space.3", [
    photo(`${id}-photo`, "fill", 200, PHOTOS[i % PHOTOS.length], ""),
    small(`${id}-cat`, cat, { fontWeight: "$arc.text.weight.medium", color: "$arc.accent-strong" }),
    t(`${id}-title`, heading, { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium", width: "fill" }),
    muted(`${id}-excerpt`, excerpt, { width: "fill", maxLines: 2 }),
    byline(`${id}-by`, short, who, meta),
  ], { name: heading, width: "fill" });

const blogGrid = pageBlock("arc-block-blog-grid", "BlogGrid", [
  line("arc-block-blog-grid-head", "$arc.space.4", [title("arc-block-blog-grid-intro", "Blog", "Notas del equipo sobre diseño, ingeniería y cómo trabajamos."), use("arc-block-blog-grid-search", "arc-search", { "arc-search-value": { text: "Buscar artículos" }, "arc-search-kbd": { visible: false } }, { width: 280 })], { width: "fill", align: "end" }),
  line("arc-block-blog-grid-filters", "$arc.space.2", [chip("arc-block-blog-grid-f0", "Todo", true), chip("arc-block-blog-grid-f1", "Diseño"), chip("arc-block-blog-grid-f2", "Ingeniería"), chip("arc-block-blog-grid-f3", "Producto"), chip("arc-block-blog-grid-f4", "Empresa")], { width: "fill" }),
  line("arc-block-blog-grid-featured", "$arc.space.8", [
    photo("arc-block-blog-grid-featured-photo", 600, 340, BRAND, ""),
    col("arc-block-blog-grid-featured-copy", "$arc.space.4", [
      badge("arc-block-blog-grid-featured-badge", "info", "Destacado"),
      display("arc-block-blog-grid-featured-title", "Cómo diseñamos el movimiento de Arc", "$arc.text.size.2xl", -0.84, { width: "fill" }),
      muted("arc-block-blog-grid-featured-excerpt", "Cada transición tiene que explicar qué ha pasado. Repasamos los principios, los tiempos y los errores que cometimos por el camino.", { width: "fill", fontSize: "$arc.text.size.base" }),
      byline("arc-block-blog-grid-featured-by", "LC", "Lucía Campos", "· 28 oct · 8 min"),
    ], { width: "fill" }),
  ], { width: "fill" }),
  line("arc-block-blog-grid-posts", "$arc.space.6", [
    post("arc-block-blog-grid-p1", 1, "Ingeniería", "Tablas rápidas con 100.000 filas", "Virtualización, memoria y lo que de verdad importa al medir.", "AM", "Andrés Mora", "· 21 oct"),
    post("arc-block-blog-grid-p2", 2, "Producto", "Por qué quitamos los ajustes avanzados", "Menos opciones, más claras: lo que aprendimos de 40 entrevistas.", "RS", "Rosa Sanz", "· 14 oct"),
    post("arc-block-blog-grid-p3", 0, "Diseño", "Tokens que sobreviven al modo oscuro", "Una paleta que no se rompe al cambiar de tema ni de acento.", "JV", "Jav", "· 7 oct"),
  ], { width: "fill", align: "start" }),
  line("arc-block-blog-grid-pages", 0, [use("arc-block-blog-grid-pagination", "arc-pagination")], { width: "fill", justify: "center" }),
]);

// Changelog Feed: notas de versión por mes, filtrables.
const entry = (id: string, date: string, version: string, tone: "info" | "success" | "warning", kind: string, heading: string, text: string, tags: string[]): JavNode =>
  line(id, "$arc.space.8", [
    col(`${id}-meta`, 4, [medium(`${id}-date`, date), small(`${id}-version`, version, { fontFamily: "$arc.font.mono" })], { width: 140 }),
    col(`${id}-body`, "$arc.space.3", [
      badge(`${id}-kind`, tone, kind),
      t(`${id}-title`, heading, { fontSize: "$arc.text.size.lg", fontWeight: "$arc.text.weight.medium", width: "fill" }),
      muted(`${id}-text`, text, { width: "fill" }),
      line(`${id}-tags`, "$arc.space.2", tags.map((tag, i) => small(`${id}-tag-${i}`, `#${tag}`))),
    ], { width: "fill", padding: [0, 0, "$arc.space.8", "$arc.space.6"], stroke: { color: "$arc.border", width: 1, sides: ["left"] } }),
  ], { name: heading, width: "fill", align: "start" });

const changelogFeed = pageBlock("arc-block-changelog-feed", "ChangelogFeed", [
  line("arc-block-changelog-feed-head", "$arc.space.4", [title("arc-block-changelog-feed-intro", "Novedades", "Todo lo que hemos lanzado, mes a mes."), primary("arc-block-changelog-feed-subscribe", "Suscribirme por RSS")], { width: "fill", align: "end" }),
  line("arc-block-changelog-feed-filters", "$arc.space.2", [chip("arc-block-changelog-feed-f0", "Todo", true, "24"), chip("arc-block-changelog-feed-f1", "Nuevo", false, "9"), chip("arc-block-changelog-feed-f2", "Mejoras", false, "11"), chip("arc-block-changelog-feed-f3", "Correcciones", false, "4")], { width: "fill" }),
  col("arc-block-changelog-feed-month", "$arc.space.6", [
    display("arc-block-changelog-feed-month-title", "Octubre de 2026", "$arc.text.size.xl", -0.44),
    col("arc-block-changelog-feed-entries", 0, [
      entry("arc-block-changelog-feed-e1", "28 oct", "v2.4.0", "info", "Nuevo", "Paleta de comandos en los ajustes", "Busca cualquier ajuste desde ⌘K y salta directo a él. Funciona con teclado de principio a fin.", ["ajustes", "teclado"]),
      entry("arc-block-changelog-feed-e2", "16 oct", "v2.3.2", "success", "Mejora", "Tablas un 40 % más rápidas", "Virtualizamos las filas y medimos el texto una sola vez. Las tablas grandes ya no se atascan al ordenar.", ["rendimiento"]),
      entry("arc-block-changelog-feed-e3", "3 oct", "v2.3.1", "warning", "Corrección", "El toast ya no tapa el botón en móvil", "Los avisos respetan el área segura y se apilan sobre la barra inferior.", ["móvil", "accesibilidad"]),
    ], { width: "fill" }),
  ], { width: "fill" }),
], { width: 960 });

// Comparison Table: nosotros frente a ellos, con la columna destacada.
const ROWS: [string, string, string][] = [
  ["Componentes con movimiento", "yes", "no"],
  ["Temas claro, oscuro y 8 acentos", "yes", "Solo claro"],
  ["Accesible con teclado", "yes", "Parcial"],
  ["Código en tu repositorio", "yes", "no"],
  ["Skills para agentes de IA", "yes", "no"],
  ["Precio", "12 € / mes", "29 € / mes"],
];
const cell = (id: string, value: string, highlight: boolean): JavNode =>
  line(id, 0, [value === "yes" ? icon(`${id}-icon`, "check", 18, "$arc.accent") : value === "no" ? icon(`${id}-icon`, "minus", 18, "$arc.text-muted") : t(`${id}-text`, value, { color: highlight ? "$arc.foreground" : "$arc.text-secondary", ...(highlight ? { fontWeight: "$arc.text.weight.medium" } : {}) })], { width: 240, height: "fill", justify: "center", ...(highlight ? { fill: "$arc.accent-tint" } : {}) });

const comparisonTable = pageBlock("arc-block-comparison-table", "ComparisonTable", [
  title("arc-block-comparison-table-intro", "Arc frente a los kits de siempre", "Lo mismo que ya usas, pero con el detalle que se nota.", true),
  col("arc-block-comparison-table-table", 0, [
    line("arc-block-comparison-table-header", 0, [
      line("arc-block-comparison-table-h-feature", 0, [t("arc-block-comparison-table-h-feature-text", "Función", { color: "$arc.text-muted" })], { width: "fill", padding: [0, 24] }),
      line("arc-block-comparison-table-h-arc", "$arc.space.2", [mark("arc-block-comparison-table-h-arc-mark", "A", 24), medium("arc-block-comparison-table-h-arc-name", "Arc")], { width: 240, height: 64, justify: "center", fill: "$arc.accent-tint", radius: ["$arc.radius.panel", "$arc.radius.panel", 0, 0] }),
      line("arc-block-comparison-table-h-other", 0, [medium("arc-block-comparison-table-h-other-name", "Otros kits", { color: "$arc.text-secondary" })], { width: 240, height: 64, justify: "center" }),
    ], { width: "fill", stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } }),
    ...ROWS.map(([feature, ours, theirs], i) =>
      line(`arc-block-comparison-table-r${i}`, 0, [line(`arc-block-comparison-table-r${i}-feature`, 0, [t(`arc-block-comparison-table-r${i}-feature-text`, feature)], { width: "fill", padding: [0, 24] }), cell(`arc-block-comparison-table-r${i}-arc`, ours, true), cell(`arc-block-comparison-table-r${i}-other`, theirs, false)], { name: feature, width: "fill", height: 56, ...(i < ROWS.length - 1 ? { stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } } : {}) })),
  ], { width: 960, radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, clip: true }),
  line("arc-block-comparison-table-cta", "$arc.space.3", [primary("arc-block-comparison-table-start", "Probar Arc gratis"), use("arc-block-comparison-table-docs", "arc-button-ghost", { "arc-button-ghost-label": { text: "Ver la comparativa completa" } })]),
], { align: "center" });

// Contact Section: formulario validado, canales de soporte y oficinas con hora local.
const channel = (id: string, glyph: string, heading: string, text: string, action: string): JavNode =>
  line(id, "$arc.space.4", [iconBox(`${id}-icon`, glyph, 40), col(`${id}-copy`, 2, [medium(`${id}-title`, heading), small(`${id}-text`, text, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" })], { width: "fill" }), small(`${id}-action`, action, { color: "$arc.foreground", fontWeight: "$arc.text.weight.medium" })], { name: heading, width: "fill", padding: ["$arc.space.4", 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["bottom"] } });

const office = (id: string, city: string, address: string, time: string, open: boolean): JavNode =>
  col(id, "$arc.space.2", [line(`${id}-top`, "$arc.space.2", [medium(`${id}-city`, city, { width: "fill" }), badge(`${id}-state`, open ? "success" : "neutral", open ? "Abierta" : "Cerrada")], { width: "fill" }), small(`${id}-address`, address, { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" }), small(`${id}-time`, time, { fontFamily: "$arc.font.mono" })], { name: city, width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: "$arc.surface-muted" });

const contactSection = pageBlock("arc-block-contact-section", "ContactSection", [
  line("arc-block-contact-section-body", 64, [
    col("arc-block-contact-section-form", "$arc.space.5", [
      title("arc-block-contact-section-intro", "Hablemos", "Te respondemos en menos de un día laborable."),
      line("arc-block-contact-section-names", "$arc.space.4", [input("arc-block-contact-section-name", "Lucía Campos", { label: "Nombre" }), input("arc-block-contact-section-email", "lucia@lumen.studio", { label: "Correo" })], { width: "fill", align: "start" }),
      select("arc-block-contact-section-topic", "Ventas y planes de empresa", "Tema"),
      use("arc-block-contact-section-message", "arc-textarea", { "arc-textarea-label": { text: "Mensaje" }, "arc-textarea-value": { text: "Somos 40 personas y queremos SSO y facturación anual. ¿Podemos ver una demo?" } }, { width: "fill" }),
      primary("arc-block-contact-section-send", "Enviar mensaje"),
    ], { width: 560 }),
    col("arc-block-contact-section-side", "$arc.space.6", [
      col("arc-block-contact-section-channels", 0, [
        channel("arc-block-contact-section-chat", "message-circle", "Chat en vivo", "De 9:00 a 19:00, respuesta en minutos.", "Abrir chat"),
        channel("arc-block-contact-section-docs", "book-open", "Centro de ayuda", "Guías y respuestas a lo más habitual.", "Ir a la ayuda"),
        channel("arc-block-contact-section-status", "activity", "Estado del servicio", "Todo funciona con normalidad.", "Ver estado"),
      ], { width: "fill" }),
      line("arc-block-contact-section-offices", "$arc.space.3", [office("arc-block-contact-section-madrid", "Madrid", "Calle Mayor 12", "10:42 · GMT+1", true), office("arc-block-contact-section-mexico", "CDMX", "Av. Reforma 222", "03:42 · GMT−6", false)], { width: "fill" }),
    ], { width: "fill" }),
  ], { width: "fill", align: "start" }),
]);

// Newsletter Signup: correo junto a una pila de números anteriores.
const issue = (id: string, n: string, heading: string, x: number, y: number, rotation: number, fill: string, front = false): JavNode => ({
  ...col(id, "$arc.space.3", [
    line(`${id}-top`, 0, [small(`${id}-n`, n, { fontFamily: "$arc.font.mono", width: "fill" }), small(`${id}-date`, front ? "Para ti · jueves" : "Número anterior")], { width: "fill" }),
    display(`${id}-title`, heading, "$arc.text.size.xl", -0.44, { width: "fill" }),
    small(`${id}-text`, "Cinco enlaces, un componente y una idea para tu próxima interfaz.", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary", width: "fill" }),
  ], { name: n, width: 320, height: 200, padding: "$arc.space.5", radius: "$arc.radius.panel", fill, stroke: { color: "$arc.border", width: 1 }, shadow: front ? SHADOW_FLOATING : SHADOW_RAISED }),
  x,
  y,
  rotation,
});

const newsletterSignup = pageBlock("arc-block-newsletter-signup", "NewsletterSignup", [
  line("arc-block-newsletter-signup-body", 64, [
    col("arc-block-newsletter-signup-copy", "$arc.space.5", [
      title("arc-block-newsletter-signup-intro", "El boletín de los jueves", "Cinco minutos de lectura sobre interfaces bien hechas. Lo leen 18.000 personas."),
      line("arc-block-newsletter-signup-form", "$arc.space.2", [input("arc-block-newsletter-signup-email", "tu@correo.com", { placeholder: true }), primary("arc-block-newsletter-signup-send", "Suscribirme")], { width: "fill" }),
      small("arc-block-newsletter-signup-note", "Sin spam. Te das de baja con un clic.", { fontSize: "$arc.text.size.sm" }),
    ], { width: 480 }),
    {
      id: "arc-block-newsletter-signup-stack",
      type: "frame",
      name: "Pila de números",
      width: "fill",
      height: 320,
      layout: "none",
      children: [
        issue("arc-block-newsletter-signup-i1", "Nº 140", "Formularios que no cansan", 170, 20, 6, "$arc.surface-muted"),
        issue("arc-block-newsletter-signup-i2", "Nº 141", "El color en modo oscuro", 120, 50, -4, "$arc.surface"),
        issue("arc-block-newsletter-signup-i3", "Nº 142", "Movimiento con intención", 90, 90, 0, paint(BRAND_SOFT), true),
      ],
    },
  ], { width: "fill" }),
]);

// Hero Signup: lista de espera sobre un degradado de malla suave.
const HERO_FILL = paint([
  { type: "radial", center: [0.85, 0.8], size: [0.6, 0.7], stops: [{ color: "$arc.gradient-to", position: 0 }, { color: "$arc.gradient-soft-to", position: 1 }], opacity: 0.9 },
  { type: "linear", angle: 135, stops: ["$arc.gradient-from", "$arc.gradient-soft-from", "$arc.gradient-soft-to"] },
]);

const heroSignup = col("arc-block-hero-signup", "$arc.space.6", [
  line("arc-block-hero-signup-pill", 6, [small("arc-block-hero-signup-pill-text", "Lista de espera abierta", { color: "$arc.gradient-foreground", fontWeight: "$arc.text.weight.medium" })], { height: 30, padding: [0, 14], radius: "$arc.radius.pill", fill: paint({ type: "solid", color: "$arc.surface", opacity: 0.6 }), stroke: { color: "$arc.border", width: 1 } }),
  display("arc-block-hero-signup-title", "La forma más calmada de lanzar tu producto", "$arc.text.size.5xl", -2.16, { width: 860, textAlign: "center", color: "$arc.gradient-foreground" }),
  t("arc-block-hero-signup-sub", "Deja tu correo y te avisamos en cuanto abramos tu plaza. Sin spam, solo una invitación.", { fontSize: "$arc.text.size.lg", color: "$arc.text-secondary", width: 560, textAlign: "center" }),
  line("arc-block-hero-signup-form", "$arc.space.2", [
    line("arc-block-hero-signup-field", "$arc.space.2", [icon("arc-block-hero-signup-field-icon", "mail", 16), t("arc-block-hero-signup-field-value", "lucia@lumen.studio", { width: "fill" }), icon("arc-block-hero-signup-field-ok", "circle-check", 16, "$arc.success")], { width: "fill", height: 48, padding: [0, 14] }),
    use("arc-block-hero-signup-join", "arc-button", { "arc-button-label": { text: "Unirme a la lista" } }),
  ], { width: 480, padding: 4, radius: "$arc.radius.pill", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
  line("arc-block-hero-signup-proof", "$arc.space.3", [use("arc-block-hero-signup-avatars", "arc-avatar-group"), small("arc-block-hero-signup-proof-text", "2.418 personas ya están en la lista", { fontSize: "$arc.text.size.sm", color: "$arc.text-secondary" })]),
  spacer("arc-block-hero-signup-gap"),
], { name: "Arc/Block/HeroSignup", reusable: true, width: 1200, height: 680, align: "center", justify: "center", padding: [64, 64], fill: HERO_FILL });

export const ARC_CONTENT_PAGES = { blogGrid, changelogFeed, comparisonTable, contactSection, newsletterSignup, heroSignup };
