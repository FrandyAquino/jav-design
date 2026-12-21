import { ARC_COMPONENT_COUNT, ARC_SECTIONS, arcSection } from "./arc/manifest.ts";
import type { Op } from "../operations/ops.ts";
import { pageById } from "../model/pages.ts";
import { firstPage, JAV_DEMO, JAV_KIT, JAV_THEMES, JAV_VARIABLES } from "./starter.ts";
import type { ThemeAxisInput } from "../model/themes.ts";
import { fitVariable, mergeKitThemes } from "./kitThemes.ts";
export { fitVariable, mergeKitThemes } from "./kitThemes.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, ThemeAxis, Variable } from "../model/types.ts";
import { SHADCN_DEMO, SHADCN_KIT, SHADCN_THEMES, SHADCN_VARIABLES } from "./shadcn.ts";
import { GENERATED_KITS } from "./generated/index.ts";
import { OWN_KITS } from "./own/index.ts";
import { REFERENCES_KIT } from "./references/index.ts";
import { ARC_AI_PLUS_DEMO, ARC_AI_PLUS_KIT, ARC_CHARTS_DEMO, ARC_CHARTS_KIT, ARC_FORMS_DEMO, ARC_FORMS_KIT, ARC_PAGES_DEMO, ARC_PAGES_KIT, ARC_SITE_DEMO, ARC_SITE_KIT, ARC_SPECIAL_DEMO, ARC_SPECIAL_KIT } from "./arc/extraKits.ts";
import { ARC_AI_DEMO, ARC_AI_KIT, ARC_BLOCKS_DEMO, ARC_BLOCKS_KIT, ARC_DEMO, ARC_KIT, ARC_THEMES, ARC_VARIABLES } from "./arc/index.ts";

interface KitSection {
  kit: JavNode;
  demo: JavNode;
  /** Composiciones adicionales que entran y salen con la demo (Referencias). */
  screens?: JavNode[];
}

export interface Kit extends KitSection {
  id: string;
  name: string;
  description: string;
  variables: Record<string, Variable>;
  /** Ejes de tema que usan sus variables. */
  themes: ThemeAxis[];
  /** Secciones adicionales en orden de dependencia, cada una cabe en un lote de operaciones. */
  additionalSections?: KitSection[];
  /** Otros kits que deben estar disponibles antes de importar este. */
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
    description: `Arc UI (uiarc.dev) reúne ${ARC_COMPONENT_COUNT} componentes, bloques de producto y marketing, IA e IA+, formularios, gráficas, piezas especiales, páginas y sitios web. Incluye nueve ejemplos, modos claro y oscuro y ocho acentos.`,
    variables: ARC_VARIABLES,
    themes: ARC_THEMES,
    kit: ARC_KIT,
    demo: ARC_DEMO,
    additionalSections: [
      { kit: ARC_BLOCKS_KIT, demo: ARC_BLOCKS_DEMO },
      { kit: ARC_AI_KIT, demo: ARC_AI_DEMO },
      { kit: ARC_FORMS_KIT, demo: ARC_FORMS_DEMO },
      { kit: ARC_AI_PLUS_KIT, demo: ARC_AI_PLUS_DEMO },
      { kit: ARC_CHARTS_KIT, demo: ARC_CHARTS_DEMO },
      { kit: ARC_SPECIAL_KIT, demo: ARC_SPECIAL_DEMO },
      { kit: ARC_PAGES_KIT, demo: ARC_PAGES_DEMO },
      { kit: ARC_SITE_KIT, demo: ARC_SITE_DEMO },
    ],
  },
  // Composiciones canónicas para agentes (few-shot visual): una raíz por referencia.
  referencias: REFERENCES_KIT,
  // Kits convertidos desde documentos con scripts/doc-to-kit.ts.
  ...Object.fromEntries(GENERATED_KITS.map((k) => [k.id, k])),
};

export const KIT_IDS = Object.keys(KITS);

export interface KitImport {
  /** Aplicar en orden sobre un borrador y confirmar solo cuando todos los lotes sean válidos. */
  batches: Op[][];
  variables: Record<string, Variable>;
  /** Parche de ejes (para `applyVariablesPatch`): los ejes del kit que faltan o los modos que le faltan a uno existente. */
  themes: Record<string, ThemeAxisInput>;
  components: { id: string; name?: string }[];
  /** Modos o ejes del kit que no caben en el documento (sus valores se descartan). */
  warnings: string[];
}

/** Kit por id; `undefined` si no existe (sin leer del prototipo: "constructor" no es un kit). */
export function kitById(id: string): Kit | undefined {
  // Compatibilidad con plantillas y llamadas anteriores sin publicar los alias en el catálogo.
  if (ARC_SECTIONS.some(section => section.id === id)) return KITS.arc;
  return Object.hasOwn(KITS, id) ? KITS[id] : undefined;
}

export function kitSections(kit: Kit): KitSection[] {
  return [kit, ...(kit.additionalSections ?? [])];
}

export function presentArcRoots(doc: JavDocument): Set<string> {
  const roots = new Set<string>();
  for (const page of doc.pages) walk(page.children, node => {
    if (arcSection(node)) roots.add(node.id);
  });
  return roots;
}

function sectionNodes(section: KitSection, includeDemo: boolean) {
  return includeDemo ? [section.kit, section.demo, ...(section.screens ?? [])] : [section.kit];
}

/**
 * Dependencias de `kitId` que el documento aún no tiene, también las indirectas, en el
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
  const present = kit.id === "arc" ? presentArcRoots(doc) : new Set<string>();
  const sections = kitSections(kit);

  const page = pageId === undefined ? doc.pages[0] : pageById(doc, pageId);
  if (!page) throw new Error(`página "${pageId}" no existe; usa el id o el nombre que da jav_get_state`);
  let right = 0;
  for (const n of page.children) right = Math.max(right, (n.x ?? 0) + (typeof n.width === "number" ? n.width : 400));
  let dx = page.children.length ? right + gap : 0;

  const { themes, axes, warnings } = mergeKitThemes(doc.themes ?? [], kit.themes);
  const variables: Record<string, Variable> = {};
  for (const [name, v] of Object.entries(kit.variables)) {
    if (!Object.hasOwn(doc.variables, name)) variables[name] = fitVariable(v, kit.themes, axes);
  }

  const batches: Op[][] = [];
  const components: KitImport["components"] = [];
  for (const section of sections) {
    // Completar documentos antiguos sin volver a crear ni sustituir sus secciones editadas.
    const installed = present.has(section.kit.id);
    const nodes = sectionNodes(section, includeDemo).filter(node => {
      if (node === section.kit) return !installed;
      if (kit.id !== "arc") return true;
      // Una demo es opcional. Si se movió una capa suya, conservarla sin bloquear las secciones nuevas.
      if (taken.has(node.id)) return false;
      let conflict = false;
      walk([node], child => { if (taken.has(child.id)) conflict = true; });
      if (conflict) warnings.push(`Se omitió el ejemplo «${node.name}» porque el documento ya contiene una de sus capas.`);
      return !conflict;
    });
    if (!nodes.length) continue;
    walk(nodes, n => {
      if (taken.has(n.id)) throw new Error(`el kit ${kit.name} ya está en este documento o hay un conflicto con el id "${n.id}"`);
      taken.add(n.id);
      if (n.reusable) components.push({ id: n.id, name: n.name });
    });
    const offset = dx - (nodes[0]!.x ?? 0);
    const batch: Op[] = [];
    for (const node of nodes) {
      const x = offset + (node.x ?? 0);
      batch.push({ op: "insert", node: { ...structuredClone(node), x } });
      dx = Math.max(dx, x + (typeof node.width === "number" ? node.width : 400) + gap);
    }
    batches.push(batch);
  }
  if (!batches.length) throw new Error(`el kit ${kit.name} ya está en este documento`);
  return { batches, variables, themes, components, warnings };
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
  for (const node of chain.flatMap(k => kitSections(k).flatMap(section => sectionNodes(section, k === kit)))) {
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
