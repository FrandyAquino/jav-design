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
