import { walk } from "../model/tree.ts";
import type { JavDocument, JavNode, JavPage } from "../model/types.ts";
import type { Kit } from "./kits.ts";

export interface DocToKitOptions {
  id: string;
  name: string;
  description?: string;
  /** Prefijo que deben llevar todos los ids (`arc-`): evita choques con otros kits al importar. */
  prefix: string;
  /** Página (id o nombre) donde están el kit y la demo. Por defecto, la primera. */
  page?: string;
  /** Raíz con los componentes. Por defecto, la primera raíz que contiene alguno reutilizable. */
  kit?: string;
  /** Raíz con la pantalla de ejemplo. Por defecto, la primera otra raíz. */
  demo?: string;
  /** Ids ya usados por otros kits: un kit nuevo no puede repetirlos. */
  takenIds?: ReadonlySet<string>;
}

export const KIT_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
/** Separación entre el kit y la demo, la misma que usa `importKit`. */
const DEMO_GAP = 120;
const MAX_LISTED = 8;

const listed = (items: string[]) => items.slice(0, MAX_LISTED).join(", ") + (items.length > MAX_LISTED ? ` y ${items.length - MAX_LISTED} más` : "");

function findPage(doc: JavDocument, ref?: string): JavPage {
  if (ref === undefined) return doc.pages[0];
  const key = ref.trim().toLowerCase();
  const page = doc.pages.find((p) => p.id === ref || p.name.trim().toLowerCase() === key);
  if (!page) throw new Error(`no hay página "${ref}"; páginas: ${doc.pages.map((p) => p.name).join(", ")}`);
  return page;
}

function hasReusable(node: JavNode): boolean {
  let found = false;
  walk([node], (n) => {
    if (n.reusable) found = true;
  });
  return found;
}

/** Cadenas que solo valen dentro de este documento o de esta máquina (adjuntos). */
function localRefs(value: unknown, path: string, out: string[]): void {
  if (typeof value === "string") {
    if (value.startsWith("attachment:")) out.push(path);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => localRefs(v, `${path}[${i}]`, out));
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) if (k !== "children") localRefs(v, `${path}.${k}`, out);
  }
}

/**
 * Convierte un documento diseñado a mano (o por agentes con el MCP) en un kit: una raíz con los
 * componentes y otra con la demo, más todas las variables y ejes de tema del documento. Comprueba lo
 * que `importKit` necesita para que el kit funcione en cualquier documento; si algo falla, lanza un
 * error con todos los nodos afectados.
 */
export function docToKit(doc: JavDocument, opts: DocToKitOptions): Kit {
  if (!KIT_ID_PATTERN.test(opts.id)) throw new Error(`id de kit "${opts.id}" inválido: minúsculas, números y guiones, empezando por letra`);
  if (!opts.prefix) throw new Error("falta el prefijo de ids (por ejemplo, `arc-`)");
  const page = findPage(doc, opts.page);
  const byId = (id: string, role: string) => {
    const node = page.children.find((n) => n.id === id);
    if (!node) throw new Error(`no hay una raíz "${id}" (${role}) en la página «${page.name}»; raíces: ${listed(page.children.map((n) => n.id))}`);
    return node;
  };

  const kitRoot = opts.kit ? byId(opts.kit, "kit") : page.children.find(hasReusable);
  if (!kitRoot) throw new Error(`la página «${page.name}» no tiene ningún componente reutilizable`);
  if (!hasReusable(kitRoot)) throw new Error(`"${kitRoot.id}" no contiene componentes reutilizables`);
  const demoRoot = opts.demo ? byId(opts.demo, "demo") : page.children.find((n) => n !== kitRoot);
  if (!demoRoot) throw new Error(`falta la pantalla de ejemplo: añade una segunda raíz en «${page.name}» o pasa --demo`);
  if (demoRoot === kitRoot) throw new Error("el kit y la demo no pueden ser la misma raíz");

  const nodes = [kitRoot, demoRoot];
  const problems: string[] = [];
  const unprefixed: string[] = [];
  const clashes: string[] = [];
  const components = new Set<string>();
  const instances: JavNode[] = [];
  const locals: string[] = [];
  const customFonts = new Set(Object.keys(doc.fonts ?? {}));
  const fonts = new Set<string>();
  walk(nodes, (n) => {
    if (!n.id.startsWith(opts.prefix)) unprefixed.push(n.id);
    if (opts.takenIds?.has(n.id)) clashes.push(n.id);
    if (n.reusable) components.add(n.id);
    if (n.type === "instance") instances.push(n);
    if (typeof n.fontFamily === "string" && customFonts.has(n.fontFamily)) fonts.add(n.fontFamily);
    localRefs(n, n.id, locals);
  });
  if (unprefixed.length) problems.push(`ids sin el prefijo "${opts.prefix}": ${listed(unprefixed)}`);
  if (clashes.length) problems.push(`ids que ya usa otro kit: ${listed(clashes)}`);
  const broken = instances.filter((n) => !n.ref || !components.has(n.ref)).map((n) => `${n.id} → ${n.ref ?? "?"}`);
  if (broken.length) problems.push(`instancias de componentes que no están en el kit: ${listed(broken)}`);
  if (locals.length) problems.push(`imágenes adjuntas (attachment:) que no viajan con el kit: ${listed(locals)}`);
  if (fonts.size) problems.push(`fuentes subidas al documento (un kit solo puede usar Google Fonts o Inter): ${[...fonts].join(", ")}`);
  if (problems.length) throw new Error(`el documento no se puede convertir en kit:\n- ${problems.join("\n- ")}`);

  const kit = { ...structuredClone(kitRoot), x: 0, y: 0 };
  const kitWidth = typeof kitRoot.width === "number" ? kitRoot.width : 400;
  const demo = { ...structuredClone(demoRoot), x: kitWidth + DEMO_GAP, y: 0 };
  return {
    id: opts.id,
    name: opts.name,
    description: opts.description ?? `${opts.name}: ${components.size} componentes y una pantalla de ejemplo.`,
    variables: structuredClone(doc.variables),
    themes: structuredClone(doc.themes ?? []),
    kit,
    demo,
  };
}
