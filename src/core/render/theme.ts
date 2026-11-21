import type { RenderResources } from "./resources.ts";
import { slotHostId } from "../model/slots.ts";
import { locate } from "../model/tree.ts";
import type { JavDocument, JavNode, ThemeAxis, ThemeModes } from "../model/types.ts";
import { expandInstance } from "./resolve.ts";

const NO_MODES: ThemeModes = Object.freeze({});
// Por identidad de `doc.themes`: los mismos ejes dan el mismo objeto y los `memo` del canvas no se rompen.
const defaults = new WeakMap<ThemeAxis[], ThemeModes>();

/** Modos predeterminados: el primer modo de cada eje. */
export function defaultModes(doc: Pick<RenderResources, 'themes'>): ThemeModes {
  const axes = doc.themes;
  if (!axes || axes.length === 0) return NO_MODES;
  let modes = defaults.get(axes);
  if (!modes) {
    const out: Record<string, string> = {};
    for (const axis of axes) if (axis.modes.length) out[axis.id] = axis.modes[0].id;
    modes = Object.freeze(out);
    defaults.set(axes, modes);
  }
  return modes;
}

/**
 * Aplica el `theme` de un nodo sobre los modos heredados. Ignora ejes y modos que el documento no
 * tiene y devuelve el mismo objeto si no cambia nada.
 */
export function applyTheme(doc: Pick<RenderResources, 'themes'>, modes: ThemeModes, theme?: Record<string, string>): ThemeModes {
  if (!theme) return modes;
  let next: Record<string, string> | null = null;
  for (const key of Object.keys(theme)) {
    const mode = theme[key];
    const axis = doc.themes?.find((a) => a.id === key);
    if (!axis || !axis.modes.some((m) => m.id === mode)) continue;
    if (Object.hasOwn(modes, key) && modes[key] === mode) continue;
    next ??= { ...modes };
    next[key] = mode;
  }
  return next ?? modes;
}

/** Nodos desde la raíz hasta `id` (incluido) dentro de `roots`, o `null`. */
function pathTo(roots: JavNode[], id: string): JavNode[] | null {
  const stack: JavNode[] = [];
  let found: JavNode[] | null = null;
  const visit = (nodes: JavNode[]): boolean => {
    for (const n of nodes) {
      stack.push(n);
      if (n.id === id || (n.children && visit(n.children))) {
        found ??= [...stack];
        return true;
      }
      stack.pop();
    }
    return false;
  };
  visit(roots);
  return found;
}

/**
 * Modos efectivos de un nodo (incluido su propio `theme`): predeterminados ⊕ `theme` de cada ancestro.
 * Admite `instancia/hijo`: recorre los ancestros de la instancia y luego su árbol expandido, donde la
 * raíz ya trae el `theme` combinado con el del componente.
 */
export function modesAt(doc: JavDocument, id: string): ThemeModes {
  const apply = (modes: ThemeModes, path: JavNode[]) => path.reduce((m, n) => applyTheme(doc, m, n.theme), modes);
  const base = defaultModes(doc);
  /**
   * Modos que hereda el último nodo de `path` (sin su propio `theme`). Bajo una instancia (contenido de un
   * slot, spec 030 · D4) se hereda del frame slot expandido (`inst/slot`), como se pinta; un huérfano, de la
   * instancia. Sin instancias en el camino, el recorrido de siempre.
   */
  const inherited = (path: JavNode[]): ThemeModes => {
    let k = -1;
    for (let i = 0; i < path.length - 1; i++) if (path[i].type === "instance") k = i;
    if (k < 0) return apply(base, path.slice(0, -1));
    const host = slotHostId(doc, path[k + 1].id);
    return apply(modesAt(doc, host ?? path[k].id), path.slice(k + 1, -1));
  };
  for (const page of doc.pages) {
    const path = pathTo(page.children, id);
    if (!path) continue;
    let last = path[path.length - 1];
    if (last.type === "instance") last = expandInstance(doc, last) ?? last;
    return applyTheme(doc, inherited(path), last.theme);
  }
  const slash = id.indexOf("/");
  if (slash <= 0) return base;
  const instId = id.slice(0, slash);
  const located = locate(doc, instId);
  if (!located || located.node.type !== "instance") return base;
  const instPath = pathTo(located.page.children, instId)!;
  const outer = inherited(instPath);
  const expanded = expandInstance(doc, located.node);
  if (!expanded) return applyTheme(doc, outer, located.node.theme);
  const inner = pathTo([expanded], id);
  return apply(outer, inner ?? [expanded]);
}

/** Cadena estable de unos modos, para memoizar. */
export function modesKey(modes: ThemeModes): string {
  return Object.keys(modes)
    .sort()
    .map((k) => `${k}=${modes[k]}`)
    .join(";");
}
