import type { JavDocument } from '../../core/model/types.ts';
import type { RenderResources } from '../../core/render/resources.ts';

const noThemes = {};
const empty: RenderResources = Object.freeze({ variables: Object.freeze({}) });
const resources = new WeakMap<JavDocument['variables'], WeakMap<object, RenderResources>>();
let recent = empty;

/** Los deltas preservan estos registros; editar una capa no cambia los recursos del resto del lienzo. */
export function renderResourcesOf(doc: JavDocument | null): RenderResources {
  if (!doc) return empty;
  if (recent.variables === doc.variables && recent.themes === doc.themes) return recent;
  let byThemes = resources.get(doc.variables);
  if (!byThemes) resources.set(doc.variables, byThemes = new WeakMap());
  const key = doc.themes ?? noThemes;
  let value = byThemes.get(key);
  if (!value) {
    value = Object.freeze({ variables: doc.variables, themes: doc.themes });
    byThemes.set(key, value);
  }
  return recent = value;
}

/** Proyección explícita, no un documento antiguo: solo variables que puede leer este nodo.
 * Sigue alias en todos los modos; cambiar el tema heredado nunca deja una rama sin recursos.
 */
export function createNodeResourcesSelector(node: import('../../core/model/types.ts').JavNode) {
  const names = new Set<string>();
  const collect = (value: unknown): void => {
    if (typeof value === 'string' && value.startsWith('$')) names.add(value.slice(1));
    else if (Array.isArray(value)) value.forEach(collect);
    else if (value && typeof value === 'object') Object.values(value).forEach(collect);
  };
  for (const [key, value] of Object.entries(node)) if (key !== 'children') collect(value);
  if (node.type === 'group' && node.children?.[0]?.mask) collect(node.children[0]);
  let previous: RenderResources | undefined;
  let source: JavDocument['variables'] | undefined;
  return (doc: JavDocument | null): RenderResources => {
    if (!doc) return empty;
    if (previous && source === doc.variables && previous.themes === doc.themes) return previous;
    const variables: JavDocument['variables'] = Object.create(null);
    const pending = [...names];
    const seen = new Set<string>();
    while (pending.length) {
      const name = pending.pop()!;
      if (seen.has(name)) continue;
      seen.add(name);
      const variable = Object.hasOwn(doc.variables, name) ? doc.variables[name] : undefined;
      if (!variable) continue;
      variables[name] = variable;
      for (const value of [variable.value, ...Object.values(variable.values ?? {})]) {
        if (typeof value === 'string' && /^\$[\w.-]+$/.test(value)) pending.push(value.slice(1));
      }
    }
    source = doc.variables;
    const keys = Object.keys(variables);
    if (previous && previous.themes === doc.themes && keys.length === Object.keys(previous.variables).length && keys.every(key => variables[key] === previous!.variables[key])) return previous;
    return previous = Object.freeze({ variables: Object.freeze(variables), themes: doc.themes });
  };
}
