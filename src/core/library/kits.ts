import type { Op } from "../operations/ops.ts";
import { pageById } from "../model/pages.ts";
import { firstPage, JAV_DEMO, JAV_KIT, JAV_VARIABLES } from "./starter.ts";
import { collectIds, walk } from "../model/tree.ts";
import type { JavDocument, JavNode, Variable } from "../model/types.ts";
import { SHADCN_DEMO, SHADCN_KIT, SHADCN_VARIABLES } from "./shadcn.ts";

export interface Kit {
  id: string;
  name: string;
  description: string;
  variables: Record<string, Variable>;
  kit: JavNode;
  demo: JavNode;
}

export const KITS: Record<string, Kit> = {
  jav: {
    id: "jav",
    name: "Jav Kit",
    description: "Estilo Jav: violeta, coral, superficies cálidas. Button, Badge, StatCard, Encabezado de sección, tokens de tipografía y un dashboard de ejemplo.",
    variables: JAV_VARIABLES,
    kit: JAV_KIT,
    demo: JAV_DEMO,
  },
  shadcn: {
    id: "shadcn",
    name: "shadcn/ui",
    description: "Tema neutral de shadcn/ui: Button (5 variantes), Badge, Input, Field, Select, Textarea, Checkbox, Switch, Avatar, Progress, Separator, Tabs, Alert, Card, Encabezado de sección, tokens de tipografía y un login de ejemplo.",
    variables: SHADCN_VARIABLES,
    kit: SHADCN_KIT,
    demo: SHADCN_DEMO,
  },
};

export const KIT_IDS = Object.keys(KITS);

export interface KitImport {
  ops: Op[];
  variables: Record<string, Variable>;
  components: { id: string; name?: string }[];
}

/** Kit por id; `undefined` si no existe (sin leer del prototipo: "constructor" no es un kit). */
export function kitById(id: string): Kit | undefined {
  return Object.hasOwn(KITS, id) ? KITS[id] : undefined;
}

/**
 * Ops para traer un kit a un documento: añade las variables que falten y coloca el kit (y opcionalmente
 * su demo) a la derecha de las raíces de la página `pageId` (por defecto, la primera). Las ops `insert`
 * no llevan `page`: quien las aplique decide la página con `applyOps(doc, ops, { page })`.
 */
export function importKit(doc: JavDocument, kitId: string, includeDemo = true, gap = 120, pageId?: string): KitImport {
  const kit = kitById(kitId);
  if (!kit) throw new Error(`kit desconocido "${kitId}"; disponibles: ${KIT_IDS.join(", ")}`);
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

  const variables: Record<string, Variable> = {};
  for (const [name, v] of Object.entries(kit.variables)) if (!doc.variables[name]) variables[name] = v;

  const ops: Op[] = nodes.map((n) => ({ op: "insert", node: { ...structuredClone(n), x: (n.x ?? 0) + dx } }));
  const components: { id: string; name?: string }[] = [];
  walk([kit.kit], (n) => {
    if (n.reusable) components.push({ id: n.id, name: n.name });
  });
  return { ops, variables, components };
}

export function kitDocument(kitId: string, name: string): JavDocument {
  const kit = kitById(kitId);
  if (!kit) throw new Error(`kit desconocido "${kitId}"`);
  const now = new Date().toISOString();
  return {
    format: "jav",
    version: 2,
    name,
    variables: structuredClone(kit.variables),
    pages: [firstPage(structuredClone([kit.kit, kit.demo]))],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
  };
}
