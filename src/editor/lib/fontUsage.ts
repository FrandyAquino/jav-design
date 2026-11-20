import type { JavDocument, JavNode } from '../../core/model/types.ts';
import type { UsedFont } from '../../core/render/typography.ts';

// Campos que afectan usedFonts directamente o mediante expansión, propiedades, variantes y slots.
const FONT_KEYS = ['id', 'type', 'ref', 'reusable', 'variantSet', 'variant', 'componentProps', 'propValues',
  'bind', 'theme', 'slot', 'slotOf', 'fontFamily', 'fontWeight', 'fontStyle'] as const satisfies readonly (keyof JavNode)[];
const EMPTY: Partial<JavNode> = {};
const references = new WeakMap<readonly JavNode[], ReadonlySet<string>>();

function fontReferences(nodes: readonly JavNode[]): ReadonlySet<string> {
  const cached = references.get(nodes);
  if (cached) return cached;
  const names = new Set<string>();
  const add = (value: unknown) => { if (typeof value === 'string' && value.startsWith('$')) names.add(value.slice(1)); };
  const props = (node: Partial<JavNode>) => {
    add(node.fontFamily); add(node.fontWeight); add(node.pathText?.font);
    for (const patch of Object.values(node.overrides ?? {})) props(patch);
  };
  const visit = (node: JavNode) => { props(node); node.children?.forEach(visit); };
  nodes.forEach(visit);
  references.set(nodes, names);
  return names;
}

function sameFontVariables(a: JavDocument, b: JavDocument): boolean {
  if (a.variables === b.variables) return true;
  const pending = a.pages.flatMap(page => [...fontReferences(page.children)]), seen = new Set<string>();
  while (pending.length) {
    const name = pending.pop()!;
    if (seen.has(name)) continue;
    seen.add(name);
    const variable = a.variables[name];
    if (variable !== b.variables[name]) return false;
    if (!variable) continue;
    for (const value of [variable.value, ...Object.values(variable.values ?? {})])
      if (typeof value === 'string' && value.startsWith('$')) pending.push(value.slice(1));
  }
  return true;
}

function sameOverrides(a: JavNode['overrides'], b: JavNode['overrides']): boolean {
  if (a === b) return true;
  for (const key of Object.keys(a ?? {})) if (!sameFontProps(a![key], b?.[key])) return false;
  for (const key of Object.keys(b ?? {})) if (!Object.hasOwn(a ?? EMPTY, key) && !sameFontProps(undefined, b![key])) return false;
  return true;
}

function sameFontProps(a: Partial<JavNode> = EMPTY, b: Partial<JavNode> = EMPTY): boolean {
  if (a === b) return true;
  for (const key of FONT_KEYS) if (a[key] !== b[key]) return false;
  return Boolean(a.chart) === Boolean(b.chart) && Boolean(a.table?.header) === Boolean(b.table?.header) &&
    Boolean(a.pathText) === Boolean(b.pathText) && a.pathText?.font === b.pathText?.font && sameOverrides(a.overrides, b.overrides);
}

function sameTree(a: readonly JavNode[] | undefined, b: readonly JavNode[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((node, i) => {
    const next = b[i]!;
    return node === next || (sameFontProps(node, next) && sameTree(node.children, next.children));
  });
}

/** Solo snapshots inmutables del editor; la geometría/color no obliga a expandir de nuevo todas las instancias. */
export function sameFontUsage(a: JavDocument, b: JavDocument): boolean {
  return a === b || (a.themes === b.themes && a.fonts === b.fonts && a.pages.length === b.pages.length &&
    a.pages.every((page, i) => sameTree(page.children, b.pages[i]!.children)) && sameFontVariables(a, b));
}

// Una sola versión por lector. El documento retenido siempre avanza, incluso al reutilizar el mapa de fuentes.
type FontReader = (doc: JavDocument) => ReadonlyMap<string, UsedFont>;
const readings = new WeakMap<FontReader, { doc: JavDocument; value: ReadonlyMap<string, UsedFont> }>();
export function readFontUsage(doc: JavDocument, read: FontReader): ReadonlyMap<string, UsedFont> {
  const previous = readings.get(read);
  if (previous && sameFontUsage(previous.doc, doc)) {
    previous.doc = doc;
    return previous.value;
  }
  const value = read(doc);
  readings.set(read, { doc, value });
  return value;
}
