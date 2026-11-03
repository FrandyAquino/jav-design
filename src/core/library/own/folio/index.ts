import type { JavNode } from "../../../model/types.ts";
import type { Kit } from "../../kits.ts";
import { MODE_THEMES } from "../../starter.ts";
import { col, kitFrame, row, section } from "../parts.ts";
import { ARTICLE_CARD, BUTTON_SET, BYLINE, FIELD_SET, FOOTER, ICONS, NAVIGATION, NOTICE_SET, PAGINATION, PULL_QUOTE, SECTION_HEADING, SUBSCRIBE, TAG_SET } from "./components.ts";
import { FOLIO_VARIABLES, FOLIO_VARS, fh, ft } from "./tokens.ts";

/** Folio (spec 033 · D13): kit editorial con iconos Phosphor. */

const V = FOLIO_VARS;
const wrapRow = (id: string, children: JavNode[]) => row(id, children, 16, { width: "fill", wrap: true, align: "start" });

const KIT: JavNode = kitFrame(
  "fo-kit",
  "Folio",
  720,
  [
    section("fo-kit-heading", "Encabezado de sección", [SECTION_HEADING], V),
    section("fo-kit-icons", "Iconos (Phosphor)", [wrapRow("fo-kit-icons-row", ICONS)], V),
    section("fo-kit-buttons", "Botón", [BUTTON_SET], V),
    section("fo-kit-tags", "Etiqueta", [TAG_SET], V),
    section("fo-kit-fields", "Campo", [FIELD_SET], V),
    section("fo-kit-notices", "Aviso", [NOTICE_SET], V),
    section("fo-kit-article", "Tarjeta de artículo y Firma", [wrapRow("fo-kit-article-row", [ARTICLE_CARD, BYLINE])], V),
    section("fo-kit-quote", "Cita destacada", [PULL_QUOTE], V),
    section("fo-kit-nav", "Navegación", [NAVIGATION], V),
    section("fo-kit-subscribe", "Suscripción", [SUBSCRIBE], V),
    section("fo-kit-pagination", "Paginación y Pie", [PAGINATION, FOOTER], V),
  ],
  V,
);

const inst = (id: string, ref: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra });

const CARDS: [key: string, props: Record<string, string>][] = [
  ["paper", {}],
  ["walk", { categoria: "Entrevista", titulo: "Caminar como quien escribe", extracto: "Hablamos con una cartógrafa que dibuja la ciudad a pie, una calle cada domingo." }],
  ["garden", { categoria: "Crónica", titulo: "El huerto de la azotea", extracto: "Doce vecinos, cuarenta macetas y una lista de espera para regar los tomates en agosto." }],
];

const DEMO: JavNode = {
  id: "fo-demo",
  type: "frame",
  name: "Folio · Número 12",
  x: 840,
  y: 0,
  width: 1200,
  height: "hug",
  layout: "vertical",
  gap: 56,
  padding: [0, 48, 48, 48],
  fill: "$fo.paper",
  children: [
    inst("fo-demo-nav", "fo-nav", { name: "Navegación", width: "fill" }),
    row(
      "fo-demo-hero",
      [
        col(
          "fo-demo-hero-text",
          [
            inst("fo-demo-hero-tag", "fo-tag-acento", { name: "Etiqueta", propValues: { texto: "Portada · Número 12" } }),
            fh("fo-demo-hero-title", "La lentitud como forma de atención", "$fo.text.size.display", {
              name: "Título",
              width: "fill",
              lineHeight: "$fo.text.leading.display",
              letterSpacing: "$fo.text.tracking.display",
            }),
            ft("fo-demo-hero-excerpt", "Frente a la prisa de las notificaciones, un puñado de lectores recupera el gusto por los textos largos, las libretas y las tardes sin pantalla.", {
              name: "Entradilla",
              width: "fill",
              fontSize: "$fo.text.size.lg",
              lineHeight: "$fo.text.leading.relaxed",
              color: "$fo.muted",
            }),
            inst("fo-demo-hero-byline", "fo-byline", { name: "Firma" }),
            inst("fo-demo-hero-cta", "fo-button-primario-md", { name: "Leer más" }),
          ],
          24,
          { name: "Texto", width: "fill" },
        ),
        { id: "fo-demo-hero-image", type: "rect", name: "Imagen de portada", width: 520, height: 390, radius: "$fo.radius.lg", fill: "$fo.accent-soft" },
      ],
      48,
      { name: "Artículo principal", width: "fill" },
    ),
    col(
      "fo-demo-issue",
      [
        fh("fo-demo-issue-title", "En este número", "$fo.text.size.h2", { name: "En este número" }),
        row(
          "fo-demo-cards",
          CARDS.map(([key, props]) => inst(`fo-demo-card-${key}`, "fo-article-card", { name: "Tarjeta de artículo", ...(Object.keys(props).length ? { propValues: props } : {}) })),
          48,
          { name: "Tarjetas", width: "fill", align: "start" },
        ),
      ],
      24,
      { name: "En este número", width: "fill" },
    ),
    inst("fo-demo-quote", "fo-quote", { name: "Cita destacada", width: "fill" }),
    inst("fo-demo-subscribe", "fo-subscribe", { name: "Suscripción", width: "fill" }),
    inst("fo-demo-footer", "fo-footer", { name: "Pie", width: "fill" }),
  ],
};

export const FOLIO_KIT: Kit = {
  id: "folio",
  name: "Folio",
  description:
    "Folio: editorial, papel y tinta. Fraunces e Instrument Sans, terracota y oliva, radios pequeños y sin sombras. Botón, Etiqueta, Campo y Aviso con variantes y propiedades; Tarjeta de artículo, Cita, Firma, Navegación, Suscripción, Paginación y Pie. Iconos Phosphor. Con la portada de un número de ejemplo.",
  variables: FOLIO_VARIABLES,
  themes: MODE_THEMES,
  kit: KIT,
  demo: DEMO,
};
