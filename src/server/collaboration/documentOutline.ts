import { BRAND_GUIDE_PREFIX } from "../../core/library/brandStyle.ts";
import { JAV_VARIABLES } from "../../core/library/starter.ts";
import { oneLine } from "../../core/model/text.ts";
import { truncate, walk } from "../../core/model/tree.ts";
import type { JavDocument, JavNode, JavPage, Variable } from "../../core/model/types.ts";

/**
 * Lo que un agente preguntaría al empezar (frames de la página, componentes, variables, hueco libre), en pocas líneas
 * dentro del mensaje: así su primera llamada ya dibuja. Todo sale del documento: son datos, en una línea y acotados;
 * nunca `data` de fuentes, imágenes ni URLs.
 */
export const OUTLINE_LIMITS = { roots: 16, components: 30, variables: 40, selection: 4, name: 48, value: 40, json: 14_000 } as const;
const GAP = 120;

const label = (node: { id: string; name?: string }) => `«${oneLine(node.name ?? node.id, OUTLINE_LIMITS.name)}» (${node.id})`;
const size = (node: JavNode) => `${node.width ?? "auto"}×${node.height ?? "auto"}`;

function layers(node: JavNode): number {
  let n = 0;
  walk([node], () => { n++; });
  return n;
}

function variableValue(v: Variable): string {
  if (typeof v.value === "number") return String(v.value);
  const raw = String(v.value);
  return /^\s*data:|url\(|:\/\//i.test(raw) ? "[recurso]" : oneLine(raw, OUTLINE_LIMITS.value);
}

/** Variables que alguien añadió o cambió: las de fábrica sin tocar no dicen nada de la marca. */
function ownVariables(doc: JavDocument): [string, Variable][] {
  return Object.entries(doc.variables).filter(([key, v]) => {
    if (key.startsWith(BRAND_GUIDE_PREFIX)) return false;
    const factory = Object.hasOwn(JAV_VARIABLES, key) ? JAV_VARIABLES[key] : undefined;
    return !factory || factory.value !== v.value;
  });
}

function freeX(page: JavPage): number {
  let right = 0;
  for (const n of page.children) right = Math.max(right, (n.x ?? 0) + (typeof n.width === "number" ? n.width : 400));
  return page.children.length ? Math.ceil(right) + GAP : 0;
}

/**
 * Las capas seleccionadas tal como están, para editarlas sin leerlas antes. Si no caben, se recortan niveles por abajo
 * (`childCount` avisa de los hijos que faltan). Sin imágenes embebidas.
 */
function selectionJson(selection: readonly JavNode[]): string {
  const clean = (_key: string, value: unknown) => (typeof value === "string" && value.length > 200 && /^\s*data:/i.test(value) ? "[imagen embebida]" : value);
  for (const depth of [32, 5, 4, 3, 2, 1, 0]) {
    const text = JSON.stringify(selection.map((n) => truncate(n, depth)), clean);
    if (text.length <= OUTLINE_LIMITS.json) return text;
  }
  return "";
}

export function documentOutline(doc: JavDocument, page: JavPage, selection: readonly JavNode[] = []): { lines: string[]; open: boolean } {
  const lines: string[] = [];
  const roots = page.children;
  if (!roots.length) lines.push("- Página vacía. Hueco libre para lo nuevo: x=0, y=0.");
  else {
    const shown = roots.slice(-OUTLINE_LIMITS.roots).map((n) => `${label(n)} ${n.type} ${size(n)} en ${Math.round(n.x ?? 0)},${Math.round(n.y ?? 0)}, ${layers(n)} capas`);
    lines.push(`- Raíces de la página (${roots.length}${roots.length > shown.length ? `, las últimas ${shown.length}` : ""}): ${shown.join("; ")}.`);
    lines.push(`- Hueco libre para pantallas nuevas: x=${freeX(page)}, y=0.`);
  }
  for (const node of selection.slice(0, OUTLINE_LIMITS.selection)) {
    lines.push(`- Seleccionado ${label(node)}: ${node.type} ${size(node)}, ${layers(node)} capas.`);
  }
  const json = selection.length ? selectionJson(selection.slice(0, OUTLINE_LIMITS.selection)) : "";
  if (json) lines.push(`- Contenido de la selección (JSON; childCount = hijos sin mostrar): ${json}`);
  const components: JavNode[] = [];
  let total = 0;
  for (const p of doc.pages) {
    walk(p.children, (node) => {
      if (node.reusable !== true) return;
      total++;
      if (components.length < OUTLINE_LIMITS.components) components.push(node);
    });
  }
  if (total) lines.push(`- Componentes (${total}): ${components.map(label).join(", ")}${total > components.length ? "…" : ""}.`);
  const own = ownVariables(doc);
  if (own.length) {
    const shown = own.slice(0, OUTLINE_LIMITS.variables).map(([key, v]) => `$${oneLine(key, 64)}=${variableValue(v)}`);
    lines.push(`- Variables propias (${own.length}): ${shown.join(", ")}${own.length > shown.length ? "…" : ""}.`);
  } else lines.push("- Sin marca ni variables propias: solo las jav.* de fábrica.");
  return { lines, open: total === 0 };
}
