import type { JavNode } from "../../model/types.ts";
import { ARC_AI2_BLOCKS_A, ARC_AI2_BLOCKS_B, ARC_AI2_CREATIVE, ARC_AI2_DIAGRAMS, ARC_AI2_EXPLAINERS, ARC_AI2_SETTINGS, ARC_AI2_WIDGETS } from "./ai2/index.ts";
import { ARC_ANALYTICS_BLOCKS, ARC_CHART_COMPONENTS } from "./charts/index.ts";
import { ARC_SPECIAL_BLOCKS, ARC_SPECIAL_DIALS, ARC_SPECIAL_EFFECTS, ARC_SPECIAL_GLASS, ARC_SPECIAL_GROWTH, ARC_SPECIAL_LOADERS, ARC_SPECIAL_MEDIA, ARC_SPECIAL_MORPHS } from "./special/index.ts";
import { ARC_PAGES_APP, ARC_PAGES_SITE } from "./pages/index.ts";
import { ARC_FORMS_ACTIONS, ARC_FORMS_DATA, ARC_FORMS_DATES, ARC_FORMS_INPUTS, ARC_FORMS_PICKERS, ARC_FORMS_SURFACES, ARC_FORMS_TEXT } from "./forms/index.ts";
import { kitFrame, kitHead, WIDE } from "./index.ts";
import { row, section, SHADOW_RAISED, t } from "./parts.ts";

/*
 * Kits de Arc añadidos después de los tres primeros. Todos usan componentes de «Arc» (`requires`) y se
 * quedan por debajo de los 2000 nodos que admite un lote.
 */

const all = (record: Record<string, JavNode>) => Object.values(record);
const use = (id: string, ref: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra });

/** Demo que se coloca a la derecha de un kit ancho. */
const demoFrame = (id: string, name: string, children: JavNode[], extra: Partial<JavNode> = {}): JavNode => ({
  id,
  type: "frame",
  name,
  x: WIDE + 120,
  y: 0,
  width: 1200,
  layout: "vertical",
  align: "center",
  justify: "center",
  padding: 64,
  fill: "$arc.surface-muted",
  radius: "$arc.radius.surface",
  clip: true,
  ...extra,
  children,
});

export const ARC_FORMS_KIT: JavNode = kitFrame("arc-forms-kit", "Arc · Formularios", WIDE, [
  kitHead("arc-forms-kit-head", "Arc · Formularios", "Inputs, selectores, fechas, acciones, datos y texto"),
  section("arc-sec-forms-inputs", "Inputs", [row("arc-row-forms-inputs", all(ARC_FORMS_INPUTS), 32)]),
  section("arc-sec-forms-pickers", "Selectores", [row("arc-row-forms-pickers", all(ARC_FORMS_PICKERS), 32)]),
  section("arc-sec-forms-dates", "Fechas", [row("arc-row-forms-dates", all(ARC_FORMS_DATES), 32)]),
  section("arc-sec-forms-actions", "Acciones", [row("arc-row-forms-actions", all(ARC_FORMS_ACTIONS), 32)]),
  section("arc-sec-forms-surfaces", "Editores y superficies", [row("arc-row-forms-surfaces", all(ARC_FORMS_SURFACES), 32)]),
  section("arc-sec-forms-data", "Datos", [row("arc-row-forms-data", all(ARC_FORMS_DATA), 32)]),
  section("arc-sec-forms-text", "Texto", [row("arc-row-forms-text", all(ARC_FORMS_TEXT), 32)]),
]);

export const ARC_FORMS_DEMO: JavNode = demoFrame("arc-forms-demo", "Arc · Reserva", [
  {
    id: "arc-forms-demo-card",
    type: "frame",
    name: "Reserva",
    width: 560,
    layout: "vertical",
    gap: "$arc.space.5",
    padding: "$arc.space.8",
    radius: "$arc.radius.surface",
    fill: "$arc.surface",
    stroke: { color: "$arc.border", width: 1 },
    shadow: SHADOW_RAISED,
    children: [
      t("arc-forms-demo-title", "Reserva una demo", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.84 }),
      use("arc-forms-demo-phone", "arc-phone-input", { width: "fill" }),
      use("arc-forms-demo-team", "arc-combobox", { width: "fill" }),
      use("arc-forms-demo-date", "arc-date-picker", { width: "fill" }),
      use("arc-forms-demo-send", "arc-button", { width: "fill", overrides: { "arc-button-label": { text: "Reservar demo" } } }),
    ],
  },
]);

export const ARC_AI_PLUS_KIT: JavNode = kitFrame("arc-ai-plus-kit", "Arc · IA+", WIDE, [
  kitHead("arc-ai-plus-kit-head", "Arc · IA+", "Más widgets, diagramas explicativos y bloques de IA"),
  section("arc-sec-ai-plus-widgets", "Widgets", [row("arc-row-ai-plus-widgets", all(ARC_AI2_WIDGETS), 32)]),
  section("arc-sec-ai-plus-settings", "Ajustes y conectores", [row("arc-row-ai-plus-settings", all(ARC_AI2_SETTINGS), 32)]),
  section("arc-sec-ai-plus-creative", "Creación", [row("arc-row-ai-plus-creative", all(ARC_AI2_CREATIVE), 32)]),
  section("arc-sec-ai-plus-diagrams", "Diagramas", [row("arc-row-ai-plus-diagrams", all(ARC_AI2_DIAGRAMS), 32)]),
  section("arc-sec-ai-plus-explainers", "Cómo funciona", [row("arc-row-ai-plus-explainers", all(ARC_AI2_EXPLAINERS), 32)]),
  section("arc-sec-ai-plus-blocks", "Bloques", [row("arc-row-ai-plus-blocks-a", all(ARC_AI2_BLOCKS_A), 32), row("arc-row-ai-plus-blocks-b", all(ARC_AI2_BLOCKS_B), 32)]),
]);

export const ARC_AI_PLUS_DEMO: JavNode = demoFrame("arc-ai-plus-demo", "Arc · Ejecución de agente", [use("arc-ai-plus-demo-run", "arc-block-agent-run")], { theme: { acento: "violeta" } });

export const ARC_CHARTS_KIT: JavNode = kitFrame("arc-charts-kit", "Arc · Gráficas", WIDE, [
  kitHead("arc-charts-kit-head", "Arc · Gráficas", "Gráficas y bloques de analítica (líneas y curvas aproximadas: Jav no tiene trazados)"),
  section("arc-sec-charts", "Gráficas", [row("arc-row-charts", all(ARC_CHART_COMPONENTS), 32)]),
  section("arc-sec-analytics", "Analítica", [row("arc-row-analytics", all(ARC_ANALYTICS_BLOCKS), 32)]),
]);

export const ARC_CHARTS_DEMO: JavNode = demoFrame("arc-charts-demo", "Arc · Dashboard", [use("arc-charts-demo-dashboard", "arc-block-metrics-dashboard")], { theme: { acento: "azul" } });

export const ARC_SPECIAL_KIT: JavNode = kitFrame("arc-special-kit", "Arc · Especiales", WIDE, [
  kitHead("arc-special-kit-head", "Arc · Especiales", "Cristal, medios, efectos y crecimiento, como fotograma fijo (Jav no anima)"),
  section("arc-sec-special-glass", "Cristal", [row("arc-row-special-glass", all(ARC_SPECIAL_GLASS), 32)]),
  section("arc-sec-special-morphs", "Tarjetas y transformaciones", [row("arc-row-special-morphs", all(ARC_SPECIAL_MORPHS), 32)]),
  section("arc-sec-special-media", "Imágenes y medios", [row("arc-row-special-media", all(ARC_SPECIAL_MEDIA), 32)]),
  section("arc-sec-special-effects", "Efectos", [row("arc-row-special-effects", all(ARC_SPECIAL_EFFECTS), 32)]),
  section("arc-sec-special-dials", "Diales y texto", [row("arc-row-special-dials", all(ARC_SPECIAL_DIALS), 32)]),
  section("arc-sec-special-loaders", "Cargas y mascotas", [row("arc-row-special-loaders", all(ARC_SPECIAL_LOADERS), 32)]),
  section("arc-sec-special-growth", "Crecimiento", [row("arc-row-special-growth", all(ARC_SPECIAL_GROWTH), 32)]),
  section("arc-sec-special-blocks", "Bloques", all(ARC_SPECIAL_BLOCKS)),
]);

export const ARC_SPECIAL_DEMO: JavNode = demoFrame("arc-special-demo", "Arc · Escritorio", [use("arc-special-demo-control", "arc-control-center"), use("arc-special-demo-dock", "arc-dock")], { gap: 48, theme: { acento: "rosa" } });

export const ARC_PAGES_KIT: JavNode = kitFrame("arc-pages-kit", "Arc · Páginas", WIDE, [
  kitHead("arc-pages-kit-head", "Arc · Páginas", "Acceso, onboarding, equipo, desarrollo y facturación"),
  section("arc-sec-pages-app", "Bloques", [row("arc-row-pages-app", all(ARC_PAGES_APP), 32)]),
]);

export const ARC_PAGES_DEMO: JavNode = demoFrame("arc-pages-demo", "Arc · Acceso", [use("arc-pages-demo-login", "arc-block-login-split")], { padding: 0, theme: { acento: "azul" } });

export const ARC_SITE_KIT: JavNode = kitFrame("arc-site-kit", "Arc · Sitio", WIDE, [
  kitHead("arc-site-kit-head", "Arc · Sitio", "Comercio, contenido, comunidad y soporte"),
  section("arc-sec-site", "Bloques", [row("arc-row-site", all(ARC_PAGES_SITE), 32)]),
]);

export const ARC_SITE_DEMO: JavNode = demoFrame("arc-site-demo", "Arc · Tienda", [use("arc-site-demo-products", "arc-block-product-listing")], { theme: { acento: "naranja" } });
