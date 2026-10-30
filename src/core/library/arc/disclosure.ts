import type { JavNode } from "../../model/types.ts";
import { col, icon, line, medium, SHADOW_RESTING, small, t } from "./parts.ts";

/** Disclosure de Arc: Tabs, Breadcrumb, Accordion, Expandable Card y TOC Progress (Pro). */

const tab = (id: string, text: string, active: boolean): JavNode => ({
  id,
  type: "frame",
  name: text,
  height: 36,
  layout: "horizontal",
  align: "center",
  justify: "center",
  padding: [0, "$arc.space.3"],
  radius: 15,
  ...(active ? { width: 88, fill: "$arc.surface", shadow: SHADOW_RESTING } : { width: 88 }),
  children: [medium(`${id}-label`, text, { color: active ? "$arc.accent-strong" : "$arc.text-muted" })],
});

const tabs: JavNode = {
  id: "arc-tabs",
  type: "frame",
  name: "Arc/Tabs",
  reusable: true,
  layout: "horizontal",
  align: "center",
  gap: "$arc.space.1",
  padding: "$arc.space.1",
  radius: "$arc.radius.control",
  fill: "$arc.surface-muted",
  stroke: { color: "$arc.border", width: 1 },
  children: [tab("arc-tabs-overview", "Resumen", true), tab("arc-tabs-activity", "Actividad", false), tab("arc-tabs-settings", "Ajustes", false)],
};

const crumbSeparator = (id: string): JavNode => icon(id, "chevron-right", 16, "$arc.border-strong");

const breadcrumb = line(
  "arc-breadcrumb",
  6,
  [
    t("arc-breadcrumb-home", "Inicio", { color: "$arc.text-secondary" }),
    crumbSeparator("arc-breadcrumb-sep-1"),
    t("arc-breadcrumb-projects", "Proyectos", { color: "$arc.text-secondary" }),
    crumbSeparator("arc-breadcrumb-sep-2"),
    medium("arc-breadcrumb-current", "Atlas", { color: "$arc.accent-strong" }),
  ],
  { name: "Arc/Breadcrumb", reusable: true },
);

function accordionItem(id: string, title: string, open: boolean, body?: string): JavNode {
  return col(
    id,
    0,
    [
      line(`${id}-trigger`, "$arc.space.5", [medium(`${id}-title`, title, { width: "fill" }), icon(`${id}-icon`, open ? "minus" : "plus", 16, open ? "$arc.foreground" : "$arc.text-muted")], { width: "fill", height: 50 }),
      ...(open && body ? [t(`${id}-panel`, body, { color: "$arc.text-secondary", width: "fill" })] : []),
    ],
    { name: title, width: "fill", padding: [0, 0, open ? "$arc.space.5" : 0, 0], stroke: { color: "$arc.border", width: 1, sides: ["bottom"] } },
  );
}

const accordion = col(
  "arc-accordion",
  0,
  [
    accordionItem("arc-accordion-billing", "¿Cómo se factura el plan Pro?", true, "Cada mes, por asiento activo. Si quitas a alguien, el próximo cargo lo descuenta."),
    accordionItem("arc-accordion-cancel", "¿Puedo cancelar cuando quiera?", false),
    accordionItem("arc-accordion-data", "¿Qué pasa con mis datos?", false),
  ],
  { name: "Arc/Accordion", reusable: true, width: 420, stroke: { color: "$arc.border", width: 1, sides: ["top"] } },
);

const expandableCard = col(
  "arc-expandable-card",
  0,
  [
    line("arc-expandable-card-trigger", "$arc.space.5", [
      col("arc-expandable-card-copy", 4, [medium("arc-expandable-card-title", "Pedido #4821"), small("arc-expandable-card-description", "3 artículos · 128,40 €")], { width: "fill" }),
      icon("arc-expandable-card-arrow", "chevron-up", 16, "$arc.foreground"),
    ], { width: "fill", padding: ["$arc.space.4", "$arc.space.5"] }),
    col("arc-expandable-card-body", "$arc.space.3", [
      line("arc-expandable-card-row-1", "$arc.space.3", [t("arc-expandable-card-item-1", "Auriculares Arc", { width: "fill", color: "$arc.text-secondary" }), t("arc-expandable-card-price-1", "89,00 €")], { width: "fill" }),
      line("arc-expandable-card-row-2", "$arc.space.3", [t("arc-expandable-card-item-2", "Funda de viaje", { width: "fill", color: "$arc.text-secondary" }), t("arc-expandable-card-price-2", "24,90 €")], { width: "fill" }),
      line("arc-expandable-card-row-3", "$arc.space.3", [t("arc-expandable-card-item-3", "Envío", { width: "fill", color: "$arc.text-secondary" }), t("arc-expandable-card-price-3", "14,50 €")], { width: "fill" }),
    ], { width: "fill", padding: ["$arc.space.4", "$arc.space.5", "$arc.space.5", "$arc.space.5"], stroke: { color: "$arc.border", width: 1, sides: ["top"] } }),
  ],
  { name: "Arc/ExpandableCard", reusable: true, width: 360, radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RESTING, clip: true },
);

const TOC = [
  { key: "intro", label: "Introducción", state: "read" },
  { key: "install", label: "Instalación", state: "read" },
  { key: "tokens", label: "Tokens y temas", state: "active" },
  { key: "motion", label: "Movimiento", state: "next" },
  { key: "a11y", label: "Accesibilidad", state: "next" },
] as const;

// La pista de la izquierda se rellena con el acento hasta la sección que se está leyendo.
const tocProgress = col(
  "arc-toc",
  "$arc.space.3",
  [
    small("arc-toc-title", "En esta página", { fontWeight: "$arc.text.weight.medium" }),
    col(
      "arc-toc-list",
      0,
      TOC.map((item) =>
        line(
          `arc-toc-${item.key}`,
          0,
          [
            t(`arc-toc-${item.key}-label`, item.label, {
              color: item.state === "active" ? "$arc.foreground" : item.state === "read" ? "$arc.text-secondary" : "$arc.text-muted",
              ...(item.state === "active" ? { fontWeight: "$arc.text.weight.medium" } : {}),
            }),
          ],
          { name: item.label, width: "fill", height: 32, padding: [0, 0, 0, 14], stroke: { color: item.state === "next" ? "$arc.border" : "$arc.accent", width: 2, sides: ["left"] } },
        ),
      ),
      { width: "fill" },
    ),
  ],
  { name: "Arc/TocProgress", reusable: true, width: 220 },
);

export const ARC_DISCLOSURE = { tabs, breadcrumb, accordion, expandableCard, tocProgress };
