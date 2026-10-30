import type { JavNode } from "../../model/types.ts";
import { ARC_ACTIONS, ARC_BUTTONS } from "./actions.ts";
import { ARC_AI_INFO } from "./aiInfo.ts";
import { ARC_AI_MORE } from "./aiMore.ts";
import { ARC_AI_TOOLS } from "./aiTools.ts";
import { ARC_ACCOUNT_BLOCKS } from "./blocks/account.ts";
import { ARC_AI_BLOCKS } from "./blocks/ai.ts";
import { ARC_AI_MORE_BLOCKS } from "./blocks/aiMore.ts";
import { ARC_MARKETING_BLOCKS } from "./blocks/marketing.ts";
import { ARC_PRODUCT_BLOCKS } from "./blocks/product.ts";
import { ARC_SHELL_BLOCKS } from "./blocks/shell.ts";
import { ARC_AVATARS, ARC_BADGES, ARC_CHOICES, ARC_TOGGLES } from "./controls.ts";
import { ARC_DATA } from "./data.ts";
import { ARC_DISCLOSURE } from "./disclosure.ts";
import { ARC_ALERTS, ARC_FEEDBACK } from "./feedback.ts";
import { ARC_TEXT_FIELDS } from "./inputs.ts";
import { ARC_MENUS } from "./menus.ts";
import { ARC_OVERLAYS } from "./overlays.ts";
import { ARC_TABLES } from "./tables.ts";
import { row, section, SHADOW_RAISED, t } from "./parts.ts";

export { ARC_THEMES, ARC_VARIABLES } from "./tokens.ts";

/*
 * Arc (uiarc.dev) redibujado con nodos de Jav en su estado de reposo: sin hover, foco ni animación.
 * Uso personal con licencia Pro: no publiques este código.
 *
 * Son tres kits porque un lote de ops crea como mucho 2000 nodos: «Arc» (componentes), «Arc · Bloques» y
 * «Arc · IA». Los dos últimos usan instancias de «Arc» (`requires`), que se importa antes si falta.
 */

export const kitHead = (id: string, title: string, sub: string): JavNode => ({
  id,
  type: "frame",
  width: "fill",
  layout: "vertical",
  gap: "$arc.space.1",
  children: [
    t(`${id}-title`, title, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.84, lineHeight: "$arc.text.leading.display" }),
    t(`${id}-sub`, sub, { color: "$arc.text-muted" }),
  ],
});

export const kitFrame = (id: string, name: string, width: number, children: JavNode[]): JavNode => ({
  id,
  type: "frame",
  name,
  x: 0,
  y: 0,
  width,
  layout: "vertical",
  gap: "$arc.space.8",
  padding: "$arc.space.10",
  fill: "$arc.background",
  radius: "$arc.radius.surface",
  stroke: { color: "$arc.border", width: 1 },
  children,
});

export const ARC_KIT: JavNode = kitFrame("arc-kit", "Arc · Kit", 560, [
  {
    id: "arc-kit-head",
    type: "frame",
    width: "fill",
    layout: "vertical",
    gap: "$arc.space.1",
    children: [
      t("arc-kit-title", "Arc", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.84, lineHeight: "$arc.text.leading.display" }),
      t("arc-kit-sub", "Componentes de uiarc.dev · claro/oscuro y 8 acentos", { color: "$arc.text-muted" }),
    ],
  },
  section("arc-sec-buttons", "Button", [
    row("arc-row-buttons", [ARC_BUTTONS.primary, ARC_BUTTONS.secondary, ARC_BUTTONS.ghost, ARC_BUTTONS.danger]),
    row("arc-row-button-sizes", [ARC_BUTTONS.small, ARC_BUTTONS.large, ARC_BUTTONS.icon]),
  ]),
  section("arc-sec-actions", "Acciones", [row("arc-row-actions", Object.values(ARC_ACTIONS))]),
  section("arc-sec-fields", "Campos", Object.values(ARC_TEXT_FIELDS)),
  section("arc-sec-toggles", "Checkbox y Switch", [row("arc-row-checkboxes", [ARC_TOGGLES.checkboxOn, ARC_TOGGLES.checkboxOff], 16), row("arc-row-switches", [ARC_TOGGLES.switchOn, ARC_TOGGLES.switchOff], 24)]),
  section("arc-sec-choices", "Selección", Object.values(ARC_CHOICES)),
  section("arc-sec-badges", "Badge y Avatar", [row("arc-row-badges", ARC_BADGES, 8), row("arc-row-avatars", ARC_AVATARS)]),
  section("arc-sec-data", "Datos", Object.values(ARC_DATA)),
  section("arc-sec-tables", "Tablas y filtros", Object.values(ARC_TABLES)),
  section("arc-sec-alerts", "Alert", ARC_ALERTS),
  section("arc-sec-feedback", "Feedback", Object.values(ARC_FEEDBACK)),
  section("arc-sec-disclosure", "Disclosure", Object.values(ARC_DISCLOSURE)),
  section("arc-sec-overlays", "Overlays", Object.values(ARC_OVERLAYS)),
  section("arc-sec-menus", "Menús", Object.values(ARC_MENUS)),
]);

/** Ancho de los kits de bloques: 1200 de contenido más 40 de margen a cada lado. */
export const WIDE = 1280;

export const ARC_BLOCKS_KIT: JavNode = kitFrame("arc-blocks-kit", "Arc · Bloques", WIDE, [
  kitHead("arc-blocks-kit-head", "Arc · Bloques", "Pantallas y secciones compuestas con los componentes de Arc"),
  section("arc-sec-blocks-shell", "App", [row("arc-row-blocks-shell", [ARC_SHELL_BLOCKS.workspaceSidebar, ARC_SHELL_BLOCKS.signIn], 48), ARC_SHELL_BLOCKS.pageHeader]),
  section("arc-sec-blocks-account", "Cuenta", Object.values(ARC_ACCOUNT_BLOCKS)),
  section("arc-sec-blocks-marketing", "Marketing", Object.values(ARC_MARKETING_BLOCKS)),
  section("arc-sec-blocks-product", "Producto", [
    ARC_PRODUCT_BLOCKS.kanban,
    ARC_PRODUCT_BLOCKS.inbox,
    ARC_PRODUCT_BLOCKS.weekCalendar,
    ARC_PRODUCT_BLOCKS.checkout,
    row("arc-row-blocks-floating", [ARC_PRODUCT_BLOCKS.cartDrawer, ARC_PRODUCT_BLOCKS.notificationCenter, ARC_PRODUCT_BLOCKS.commandPalette], 32),
  ]),
]);

export const ARC_AI_KIT: JavNode = kitFrame("arc-ai-kit", "Arc · IA", WIDE, [
  kitHead("arc-ai-kit-head", "Arc · IA", "Widgets y bloques para productos con agentes y modelos"),
  section("arc-sec-ai-widgets", "Widgets", [row("arc-row-ai-tools", Object.values(ARC_AI_TOOLS), 32), row("arc-row-ai-info", Object.values(ARC_AI_INFO), 32), row("arc-row-ai-more", Object.values(ARC_AI_MORE), 32)]),
  section("arc-sec-blocks-ai", "Bloques", [
    ARC_AI_BLOCKS.aiChat,
    row("arc-row-blocks-ai-1", [ARC_AI_BLOCKS.composer, ARC_AI_BLOCKS.sidePanel], 32),
    ARC_AI_BLOCKS.agentTasks,
    row("arc-row-blocks-ai-2", [ARC_AI_BLOCKS.modelPicker, ARC_AI_BLOCKS.agentApprovals, ARC_AI_BLOCKS.knowledgeBase, ARC_AI_BLOCKS.aiAnswer], 32),
    ARC_AI_MORE_BLOCKS.agentOrchestrator,
    row("arc-row-blocks-ai-3", [ARC_AI_MORE_BLOCKS.agentBuilder, ARC_AI_MORE_BLOCKS.agentMemory, ARC_AI_MORE_BLOCKS.mcpServers], 32),
    row("arc-row-blocks-ai-4", [ARC_AI_MORE_BLOCKS.promptStudio, ARC_AI_MORE_BLOCKS.evalSuite, ARC_AI_MORE_BLOCKS.aiSearch, ARC_AI_MORE_BLOCKS.setupWizard], 32),
  ]),
]);

const block = (id: string, ref: string): JavNode => ({ id, type: "instance", ref });

/** Landing de ejemplo apilando los bloques de marketing. */
export const ARC_BLOCKS_DEMO: JavNode = {
  id: "arc-blocks-demo",
  type: "frame",
  name: "Arc · Landing",
  x: WIDE + 120,
  y: 0,
  width: 1200,
  layout: "vertical",
  fill: "$arc.background",
  clip: true,
  children: [
    block("arc-blocks-demo-header", "arc-block-site-header"),
    block("arc-blocks-demo-hero", "arc-block-hero"),
    block("arc-blocks-demo-logos", "arc-block-logos"),
    block("arc-blocks-demo-features", "arc-block-features"),
    block("arc-blocks-demo-stats", "arc-block-stats"),
    block("arc-blocks-demo-pricing", "arc-block-pricing"),
    block("arc-blocks-demo-faq", "arc-block-faq"),
    block("arc-blocks-demo-cta", "arc-block-cta"),
    block("arc-blocks-demo-footer", "arc-block-site-footer"),
  ],
};

/** Chat de IA a pantalla completa con acento violeta. */
export const ARC_AI_DEMO: JavNode = {
  id: "arc-ai-demo",
  type: "frame",
  name: "Arc · Chat",
  x: WIDE + 120,
  y: 0,
  width: 1200,
  layout: "vertical",
  theme: { acento: "violeta" },
  radius: "$arc.radius.surface",
  stroke: { color: "$arc.border", width: 1 },
  clip: true,
  children: [block("arc-ai-demo-chat", "arc-block-ai-chat")],
};

const field = (id: string, ref: string, overrides?: Record<string, Record<string, unknown>>): JavNode => ({ id, type: "instance", ref, width: "fill", ...(overrides ? { overrides } : {}) });

/** Pantalla de ejemplo construida solo con instancias del kit. */
export const ARC_DEMO: JavNode = {
  id: "arc-demo",
  type: "frame",
  name: "Arc · Ajustes del proyecto",
  x: 680,
  y: 0,
  width: 1280,
  height: 860,
  layout: "vertical",
  align: "center",
  justify: "center",
  fill: "$arc.surface-muted",
  radius: "$arc.radius.surface",
  clip: true,
  children: [
    {
      id: "arc-demo-card",
      type: "frame",
      name: "Panel",
      width: 640,
      layout: "vertical",
      gap: "$arc.space.6",
      padding: "$arc.space.8",
      radius: "$arc.radius.panel",
      fill: "$arc.surface",
      stroke: { color: "$arc.border", width: 1 },
      shadow: SHADOW_RAISED,
      children: [
        {
          id: "arc-demo-header",
          type: "frame",
          name: "Encabezado",
          width: "fill",
          layout: "vertical",
          gap: "$arc.space.2",
          children: [
            t("arc-demo-title", "Ajustes del proyecto", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.2xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.84, lineHeight: "$arc.text.leading.display" }),
            t("arc-demo-desc", "Cambia el nombre, el plan y cómo trabaja tu equipo.", { color: "$arc.text-secondary" }),
          ],
        },
        {
          id: "arc-demo-tabs",
          type: "instance",
          ref: "arc-segmented",
          overrides: { "arc-segmented-day-label": { text: "Perfil" }, "arc-segmented-week-label": { text: "General" }, "arc-segmented-month-label": { text: "Facturación" } },
        },
        {
          id: "arc-demo-fields",
          type: "frame",
          name: "Campos",
          width: "fill",
          layout: "horizontal",
          gap: "$arc.space.4",
          children: [field("arc-demo-name", "arc-input", { "arc-input-hint": { visible: false } }), field("arc-demo-zone", "arc-select")],
        },
        field("arc-demo-plan", "arc-radio-cards"),
        {
          id: "arc-demo-switches",
          type: "frame",
          name: "Preferencias",
          width: "fill",
          layout: "horizontal",
          gap: "$arc.space.6",
          children: [
            { id: "arc-demo-compact", type: "instance", ref: "arc-switch" },
            { id: "arc-demo-sounds", type: "instance", ref: "arc-switch-off", overrides: { "arc-switch-off-label": { text: "Notificaciones" } } },
          ],
        },
        {
          id: "arc-demo-footer",
          type: "frame",
          name: "Acciones",
          width: "fill",
          layout: "horizontal",
          justify: "end",
          gap: "$arc.space.2",
          padding: ["$arc.space.6", 0, 0, 0],
          stroke: { color: "$arc.border", width: 1, sides: ["top"] },
          children: [
            { id: "arc-demo-cancel", type: "instance", ref: "arc-button-secondary" },
            { id: "arc-demo-save", type: "instance", ref: "arc-button" },
          ],
        },
      ],
    },
  ],
};
