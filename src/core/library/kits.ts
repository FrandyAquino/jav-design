import type { Op } from "../operations/ops.ts";
import { pageById } from "../model/pages.ts";
import { firstPage, JAV_DEMO, JAV_KIT, JAV_THEMES, JAV_VARIABLES } from "./starter.ts";
import { MAX_AXES, MAX_MODES, type ThemeAxisInput } from "../model/themes.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable, VariableValue } from "../model/types.ts";
import { SHADCN_DEMO, SHADCN_KIT, SHADCN_THEMES, SHADCN_VARIABLES } from "./shadcn.ts";
import { GENERATED_KITS } from "./generated/index.ts";
import { OWN_KITS } from "./own/index.ts";
import { ARC_AI_PLUS_DEMO, ARC_AI_PLUS_KIT, ARC_CHARTS_DEMO, ARC_CHARTS_KIT, ARC_FORMS_DEMO, ARC_FORMS_KIT, ARC_PAGES_DEMO, ARC_PAGES_KIT, ARC_SITE_DEMO, ARC_SITE_KIT, ARC_SPECIAL_DEMO, ARC_SPECIAL_KIT } from "./arc/extraKits.ts";
import { ARC_AI_DEMO, ARC_AI_KIT, ARC_BLOCKS_DEMO, ARC_BLOCKS_KIT, ARC_DEMO, ARC_KIT, ARC_THEMES, ARC_VARIABLES } from "./arc/index.ts";

export interface Kit {
  id: string;
  name: string;
  description: string;
  variables: Record<string, Variable>;
  /** Ejes de tema que usan sus variables. */
  themes: ThemeAxis[];
  kit: JavNode;
  demo: JavNode;
  /**
   * Kits cuyos componentes usan sus instancias (Arc · Bloques usa los botones de Arc). Se importan antes, cada
   * uno en su lote: un kit grande no cabe junto a los suyos en los 2000 nodos de un lote.
   */
  requires?: string[];
}

export const KITS: Record<string, Kit> = {
  jav: {
    id: "jav",
    name: "Jav Kit",
    description: "Estilo Jav: violeta, coral, superficies cálidas. Button, Badge, StatCard, Encabezado de sección, tokens de tipografía y un dashboard de ejemplo.",
    variables: JAV_VARIABLES,
    themes: JAV_THEMES,
    kit: JAV_KIT,
    demo: JAV_DEMO,
  },
  shadcn: {
    id: "shadcn",
    name: "shadcn/ui",
    description: "Tema neutral de shadcn/ui: Button (5 variantes), Badge, Input, Field, Select, Textarea, Checkbox, Switch, Avatar, Progress, Separator, Tabs, Alert, Card, overlays (Dialog, Alert Dialog, Sheet, Drawer, Popover, Tooltip, Hover Card, Dropdown Menu, Context Menu, Command, Sonner), navegación (Breadcrumb, Pagination, Navigation Menu, Menubar, Sidebar), datos (Table, Accordion, Collapsible, Skeleton, Aspect Ratio, Scroll Area, Carousel, Chart, Empty, Item, Kbd, Spinner), formularios (Label, Radio Group, Slider, Toggle, Toggle Group, Input OTP, Calendar, Date Picker, Combobox, Button Group, Input Group, Form, Resizable), Encabezado de sección, tokens de tipografía y un login de ejemplo.",
    variables: SHADCN_VARIABLES,
    themes: SHADCN_THEMES,
    kit: SHADCN_KIT,
    demo: SHADCN_DEMO,
  },
  // Kits propios de la spec 033 (Folio, Pulso, Brote), justo después de shadcn en el panel.
  ...Object.fromEntries(OWN_KITS.map((k) => [k.id, k])),
  arc: {
    id: "arc",
    name: "Arc",
    description: "Arc (uiarc.dev): Button (4 variantes y 3 tamaños), Button Group, Split Button, Copy Button, Input, Textarea, Password, Search, Number, Select, Tag Input, Checkbox, Switch, Radio Group, Radio Cards, Segmented Control, Slider, Chip Group, Rating, Badge (5 tonos), Avatar, Avatar Group, Pagination, Card, Metric Card, Empty State, Timeline, Comment Thread, Code Block, Data Table, Tree View, Filter Toolbar, Alert (4 tonos), Toast, Progress, Skeleton, Stepper, Usage Meter, Onboarding Checklist, Countdown, Announcement Bar, Cookie Consent, Tabs, Breadcrumb, Accordion, Expandable Card, TOC Progress, Dialog, Drawer, Bottom Sheet, Popover, Hover Card, Tooltip, Confirm Popover, Share Access, Dropdown Menu, Context Menu y User Menu. Variables `arc.*` con Claro/Oscuro y 8 acentos, y unos ajustes de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_KIT,
    demo: ARC_DEMO,
  },
  "arc-blocks": {
    id: "arc-blocks",
    name: "Arc · Bloques",
    description: "Bloques de Arc hechos con sus componentes (trae Arc si falta). App: Sign In, Workspace Sidebar, Page Header. Cuenta: Settings Page, Billing Overview, Team Members, API Keys, Security Settings. Marketing (1200): Site Header, Hero, Logo Cloud, Feature Bento, Stats Band, Pricing, Testimonial, FAQ, CTA, Site Footer. Producto: Kanban Board, Inbox, Week Calendar, Checkout, Cart Drawer, Notification Center, Command Palette. Con una landing de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_BLOCKS_KIT,
    demo: ARC_BLOCKS_DEMO,
    requires: ["arc"],
  },
  "arc-ai": {
    id: "arc-ai",
    name: "Arc · IA",
    description: "Widgets y bloques de IA de Arc (trae Arc si falta). Widgets: Tool Call, Reasoning Block, Agent Plan, Agent Status, Source Cards, Code Suggestion, Response Feedback, Model Card, Context Window, Generation Stats, Starter Prompts, Agent Timeline, Provider Status, Ghost Text, Meeting Summary, Tone Tuner, PII Redaction, AI Command, Reply Draft, Agent Handoff, Image Generation, Voice Orb. Bloques: AI Chat, AI Composer, AI Side Panel, Model Picker, Agent Tasks, Agent Approvals, Knowledge Base, AI Answer, Agent Builder, Agent Memory, Agent Orchestrator, Prompt Studio, Eval Suite, MCP Servers, AI Search Bar, AI Setup Wizard. Con un chat de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_AI_KIT,
    demo: ARC_AI_DEMO,
    requires: ["arc"],
  },
  "arc-forms": {
    id: "arc-forms",
    name: "Arc · Formularios",
    description: "Más componentes de Arc (trae Arc si falta): combobox, multi-select, calendario, date y range picker, time picker, color y emoji picker, sliders, inputs de teléfono, dinero, menciones y atajos, rich text, firma, dropzone, data grid, tree table, JSON viewer, chat, carrusel, theme switch, reacciones, hold-to-confirm, toasts apilados y efectos de texto. Con una reserva de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_FORMS_KIT,
    demo: ARC_FORMS_DEMO,
    requires: ["arc"],
  },
  "arc-ai-plus": {
    id: "arc-ai-plus",
    name: "Arc · IA+",
    description: "Más IA de Arc (trae Arc y Arc · IA si faltan). Widgets: dictado, lector de voz, traductor, TL;DR, autocompletar formularios, enriquecer columnas, mascota. Ajustes: coste de LLM, claves de proveedores, conectores, snippet de instalación, workflows, enrutado de tickets, pregunta a tus datos. Diagramas y explicadores: flujo de datos y pagos, entrenamiento, failover multirregión, búsqueda vectorial, bucle de agente, mixture of experts, decodificación especulativa, caché de prompts, árbol de razonamiento. Bloques: ejecución de agente, investigación, arena de modelos, extracción de documentos, rutinas, resumen de novedades, galería de agentes, lanzamiento de función, agenda inteligente, desglose de tareas y análisis de llamadas.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_AI_PLUS_KIT,
    demo: ARC_AI_PLUS_DEMO,
    requires: ["arc", "arc-ai"],
  },
  "arc-charts": {
    id: "arc-charts",
    name: "Arc · Gráficas",
    description: "Gráficas de Arc (trae Arc si falta): línea, barras, donut, streamgraph, brush, waffle, slope, sparkline, gauge, heatmap de actividad, contador, ridgeline, treemap, ticker, split bar, sunburst, sankey, embudo, radar, stream en tiempo real y carrera de barras; las curvas son aproximadas. Bloques de analítica: dashboard de métricas, ingresos, recorrido, retención por cohortes, uptime, previsión de uso, cascada de MRR, explorador de métricas, drilldown de KPI, terminal de mercado, desviación de presupuesto, small multiples, scatter conectado, horizon, replay de líneas, lead scoring, salud de cuentas, objetivos, alertas de gasto y, estilizados, globo de ingresos, galaxia de clientes y mapa de baldosas por comunidad. Con un dashboard de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_CHARTS_KIT,
    demo: ARC_CHARTS_DEMO,
    requires: ["arc"],
  },
  "arc-special": {
    id: "arc-special",
    name: "Arc · Especiales",
    description: "Piezas especiales de Arc como fotograma fijo (trae Arc si falta): dock, cristal (menú, segmented, tarjeta, tab bar), centro de control, pilas de hojas y tarjetas, share sheet, tarjeta holográfica, reproductor, grabadora, cover flow, galerías, revelado de imagen, link unfurl, agujero negro, tinta, pozo gravitatorio, page curl, pegatina, rejilla de puntos, menús orbitales, ruleta, anillos de actividad, diales, reel de fechas, teclado, slot y sand text, terminal, cargas, mascotas, upgrade, referidos, trial, cambio de equipo, visitantes en vivo, prueba social y cuatro bloques de movimiento (layout morph, scroll story, semantic zoom, exploded view).",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_SPECIAL_KIT,
    demo: ARC_SPECIAL_DEMO,
    requires: ["arc"],
  },
  "arc-pages": {
    id: "arc-pages",
    name: "Arc · Páginas",
    description: "Bloques de app de Arc (trae Arc si falta): login centrado, inmersivo y partido, registro, magic link, OTP, verificación en dos pasos, onboarding (encuesta, ilustración, formulario por pasos), roles y permisos, invitar gente, asientos, integraciones, comandos de ajustes, sidebar con rail, bandeja y docs, webhooks, tester de webhooks, variables de entorno, verificación de dominio, facturación y precios por uso, baja, recarga de créditos, facturas y actividad. Con un login de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_PAGES_KIT,
    demo: ARC_PAGES_DEMO,
    requires: ["arc"],
  },
  "arc-site": {
    id: "arc-site",
    name: "Arc · Sitio",
    description: "Bloques de sitio de Arc (trae Arc si falta): catálogo y ficha de producto, tarjeta wallet, checkout en vivo, seguimiento de envío, calculadora de precios, blog, changelog, tabla comparativa, contacto, newsletter, hero con registro, centro de ayuda, resultados de búsqueda, directorio y equipo, votación de funciones, tablero de feedback, perfil, preparación de lanzamiento, estados vacíos, subida de archivos, reproductor, spotlight, conversación y widget de soporte, disponibilidad y barra de selección. Con una tienda de ejemplo.",
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_SITE_KIT,
    demo: ARC_SITE_DEMO,
    requires: ["arc"],
  },
  // Kits convertidos desde documentos con scripts/doc-to-kit.ts.
  ...Object.fromEntries(GENERATED_KITS.map((k) => [k.id, k])),
};

export const KIT_IDS = Object.keys(KITS);

export interface KitImport {
  ops: Op[];
  variables: Record<string, Variable>;
  /** Parche de ejes (para `applyVariablesPatch`): los ejes del kit que faltan o los modos que le faltan a uno existente. */
  themes: Record<string, ThemeAxisInput>;
  components: { id: string; name?: string }[];
  /** Modos o ejes del kit que no caben en el documento (sus valores se descartan). */
  warnings: string[];
}

/** Kit por id; `undefined` si no existe (sin leer del prototipo: "constructor" no es un kit). */
export function kitById(id: string): Kit | undefined {
  return Object.hasOwn(KITS, id) ? KITS[id] : undefined;
}

/**
 * Dependencias de `kitId` que el documento aún no tiene, también las indirectas (IA+ → IA → Arc), en el
 * orden en que hay que importarlas: cada una después de las suyas.
 */
export function missingKits(doc: JavDocument, kitId: string): string[] {
  const taken = collectIds(doc);
  const order: string[] = [];
  const visit = (id: string, seen: Set<string>) => {
    for (const dep of kitById(id)?.requires ?? []) {
      const kit = kitById(dep);
      if (!kit || seen.has(dep) || order.includes(dep) || taken.has(kit.kit.id)) continue;
      visit(dep, new Set([...seen, dep]));
      order.push(dep);
    }
  };
  visit(kitId, new Set([kitId]));
  return order;
}

/**
 * Ops para traer un kit a un documento: añade las variables que falten y coloca el kit (y opcionalmente
 * su demo) a la derecha de las raíces de la página `pageId` (por defecto, la primera). Las ops `insert`
 * no llevan `page`: quien las aplique decide la página con `applyOps(doc, ops, { page })`.
 */
export function importKit(doc: JavDocument, kitId: string, includeDemo = true, gap = 120, pageId?: string): KitImport {
  const kit = kitById(kitId);
  if (!kit) throw new Error(`kit desconocido "${kitId}"; disponibles: ${KIT_IDS.join(", ")}`);
  const missing = missingKits(doc, kitId);
  if (missing.length) {
    const names = missing.map((dep) => `«${kitById(dep)?.name}» ("${dep}")`).join(", ");
    throw new Error(`el kit ${kit.name} usa componentes de ${names}: impórtalo antes`);
  }
  const taken = collectIds(doc);
  const nodes = includeDemo ? [kit.kit, kit.demo] : [kit.kit];
  walk(nodes, (n) => {
    if (taken.has(n.id)) throw new Error(`el kit ${kit.name} ya está en este documento (id "${n.id}" existe)`);
  });

  const page = pageId === undefined ? doc.pages[0] : pageById(doc, pageId);
  if (!page) throw new Error(`página "${pageId}" no existe; usa el id o el nombre que da jav_get_state`);
  let right = 0;
  for (const n of page.children) right = Math.max(right, (n.x ?? 0) + (typeof n.width === "number" ? n.width : 400));
  const dx = page.children.length ? right + gap : 0;

  const { themes, axes, warnings } = mergeKitThemes(doc.themes ?? [], kit.themes);
  const variables: Record<string, Variable> = {};
  for (const [name, v] of Object.entries(kit.variables)) {
    if (!Object.hasOwn(doc.variables, name)) variables[name] = fitVariable(v, kit.themes, axes);
  }

  const ops: Op[] = nodes.map((n) => ({ op: "insert", node: { ...structuredClone(n), x: (n.x ?? 0) + dx } }));
  const components: { id: string; name?: string }[] = [];
  walk([kit.kit], (n) => {
    if (n.reusable) components.push({ id: n.id, name: n.name });
  });
  return { ops, variables, themes, components, warnings };
}

/**
 * Ejes del kit frente a los del documento: un eje que falta se añade entero (si cabe); a uno con el
 * mismo id se le añaden al final los modos que no tiene, hasta MAX_MODES. Devuelve el parche y los
 * ejes resultantes, para encajar en ellos los valores de las variables del kit.
 */
export function mergeKitThemes(current: ThemeAxis[], kitThemes: ThemeAxis[]) {
  const themes: Record<string, ThemeAxisInput> = {};
  const axes = new Map(current.map((a) => [a.id, a]));
  const warnings: string[] = [];
  let count = current.length;
  for (const axis of kitThemes) {
    const existing = axes.get(axis.id);
    if (!existing) {
      const clash = current.find((a) => a.name.trim().toLowerCase() === axis.name.trim().toLowerCase());
      if (count >= MAX_AXES || clash) {
        warnings.push(`El eje «${axis.name}» del kit no cabe en el documento (${clash ? `ya hay un eje «${clash.name}»` : `máximo ${MAX_AXES} ejes`}): sus variables usan solo el modo «${axis.modes[0].name}»`);
        continue;
      }
      const input = { name: axis.name, modes: axis.modes.map((m) => ({ ...m })) };
      themes[axis.id] = input;
      axes.set(axis.id, { id: axis.id, ...input });
      count++;
      continue;
    }
    const modes = existing.modes.map((m) => ({ ...m }));
    const names = new Set(modes.map((m) => m.name.trim().toLowerCase()));
    let added = false;
    for (const mode of axis.modes) {
      if (modes.some((m) => m.id === mode.id)) continue;
      if (modes.length >= MAX_MODES || names.has(mode.name.trim().toLowerCase())) {
        warnings.push(`El modo «${mode.name}» del kit no cabe en el eje «${existing.name}»: se descartan sus valores`);
        continue;
      }
      modes.push({ ...mode });
      names.add(mode.name.trim().toLowerCase());
      added = true;
    }
    if (added) {
      themes[axis.id] = { name: existing.name, modes };
      axes.set(axis.id, { id: axis.id, name: existing.name, modes });
    }
  }
  return { themes, axes, warnings };
}

/**
 * Variable del kit encajada en los ejes del documento: si el primer modo del eje no es el del kit,
 * se intercambian `value` y `values`; los modos que el eje no tiene se descartan.
 */
export function fitVariable(v: Variable, kitThemes: ThemeAxis[], axes: Map<string, ThemeAxis>): Variable {
  if (v.axis === undefined) return structuredClone(v);
  const kitAxis = kitThemes.find((a) => a.id === v.axis);
  const axis = axes.get(v.axis);
  const { axis: _axis, values: _values, ...base } = structuredClone(v);
  if (!kitAxis || !axis) return base;
  const byMode = (mode: string): VariableValue => (mode === kitAxis.modes[0].id ? v.value : (v.values && Object.hasOwn(v.values, mode) ? v.values[mode] : v.value));
  const first = axis.modes[0].id;
  const values: Record<string, VariableValue> = {};
  for (const mode of axis.modes.slice(1)) {
    const own = mode.id === kitAxis.modes[0].id || (v.values !== undefined && Object.hasOwn(v.values, mode.id));
    if (own && kitAxis.modes.some((m) => m.id === mode.id)) values[mode.id] = byMode(mode.id);
  }
  return { ...base, value: byMode(first), axis: v.axis, ...(Object.keys(values).length ? { values } : {}) };
}

/** Documento nuevo con el kit, su demo y, a su izquierda, los kits que necesita (sin sus demos). */
export function kitDocument(kitId: string, name: string): JavDocument {
  const kit = kitById(kitId);
  if (!kit) throw new Error(`kit desconocido "${kitId}"`);
  const empty: JavDocument = { format: "jav", version: 2, name, variables: {}, pages: [firstPage([])], meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" } };
  const chain = [...missingKits(empty, kitId).map((dep) => kitById(dep)).filter((k): k is Kit => k !== undefined), kit];
  const variables: Record<string, Variable> = {};
  const themes = new Map<string, ThemeAxis>();
  for (const k of chain) {
    Object.assign(variables, structuredClone(k.variables));
    for (const axis of k.themes) if (!themes.has(axis.id)) themes.set(axis.id, structuredClone(axis));
  }
  // Cada raíz a la derecha de la anterior, con la misma separación que usa importKit.
  const roots: JavNode[] = [];
  let x = 0;
  for (const node of [...chain.map((k) => k.kit), kit.demo]) {
    roots.push({ ...structuredClone(node), x, y: 0 });
    x += (typeof node.width === "number" ? node.width : 400) + 120;
  }
  const now = new Date().toISOString();
  return {
    format: "jav",
    version: 2,
    name,
    variables,
    themes: [...themes.values()],
    pages: [firstPage(roots)],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  };
}
