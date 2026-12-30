import { fontUsage } from "../export/fonts.ts";
import { matchWeight } from "../export/shareFonts.ts";
import { fontWeightBounds } from "../model/fontInfo.ts";
import { isVariantSet } from "../model/componentVariants.ts";
import type { JavDocument, JavNode } from "../model/types.ts";
import { walk } from "../model/tree.ts";
import { resolveResponsiveTree, responsiveRoot } from "../model/responsive.ts";
import { modesAt } from "../render/theme.ts";

/** Reduce el ámbito del generador del tema: no serializar tokens ni fuentes de otras pantallas. */
export function designSource(doc: JavDocument, frame: JavNode, pageId: string) {
  const definitions = new Map<string, JavNode>();
  for (const page of doc.pages)
    walk(page.children, (node, parent) => {
      if (node.reusable) definitions.set(node.id, isVariantSet(parent) ? parent! : node);
    });
  const modes = modesAt(doc, frame.id);
  const root: JavNode = { ...frame, theme: modes };
  const trees = new Map([[root.id, root]]);
  const variables = new Map<string, JavDocument["variables"][string]>();
  const inspect = (value: unknown) => {
    if (typeof value === "string" && value.startsWith("$")) {
      const key = value.slice(1);
      if (Object.hasOwn(doc.variables, key) && !variables.has(key)) {
        variables.set(key, doc.variables[key]!);
        inspect(doc.variables[key]);
      }
    } else if (value && typeof value === "object") {
      for (const entry of Object.values(value)) inspect(entry);
    }
  };
  const include = (id: unknown) => {
    if (typeof id !== "string") return;
    const def = definitions.get(id);
    if (def && !trees.has(def.id)) trees.set(def.id, def);
  };
  // El iterador visita también las nuevas dependencias, una vez por definición.
  for (const tree of trees.values()) {
    inspect(tree);
    walk([tree], (node) => {
      include(node.ref);
      for (const prop of node.componentProps ?? []) if (prop.type === "swap") include(prop.default);
      const owner = node.ref && definitions.get(node.ref);
      if (owner)
        for (const prop of owner.componentProps ?? []) {
          if (prop.type === "swap") include(node.propValues?.[prop.id]);
        }
    });
  }
  const used = fontUsage(doc, [{ node: frame, modes }]);
  const faces = Object.entries(doc.fonts ?? {});
  const selected = new Set<string>();
  for (const [family, weights] of used) {
    const familyFaces = faces.filter(([, f]) => f.family.toLowerCase() === family.toLowerCase());
    for (const style of ["normal", "italic"] as const) {
      const sameStyle = familyFaces.filter(([, f]) => f.style === style);
      const pool = sameStyle.length ? sameStyle : familyFaces;
      const bounds = pool.map(([, face]) => fontWeightBounds(face));
      for (const weight of weights[style]) {
        const range = matchWeight(bounds, weight);
        if (range) selected.add(pool[bounds.indexOf(range)]![0]);
      }
    }
  }
  const fonts = Object.fromEntries(faces.filter(([id]) => selected.has(id)));
  const source: JavDocument = {
    format: doc.format,
    name: doc.name,
    version: doc.version,
    meta: doc.meta,
    themes: doc.themes,
    pages: [{ id: pageId, name: "Selección", children: [...trees.values()] }],
    variables: Object.fromEntries(variables),
    fonts,
  };
  return {
    source,
    modes,
    fonts: [...used].map(([family, usage]) => ({
      family,
      normal: [...usage.normal],
      italic: [...usage.italic],
    })),
  };
}

/**
 * Un frame anidado en una raíz adaptable no activa por sí solo los ajustes de su ancestro.
 * Proyectar la raíz al ancho pedido, como la captura, y devolver el frame ya resuelto.
 * La raíz adaptable y los frames fijos se exportan tal cual (conservan sus perfiles).
 */
export function projectedFrame(doc: JavDocument, frame: JavNode, frameId: string, width?: number): JavNode {
  const root = width === undefined ? null : responsiveRoot(doc, frameId);
  if (!root || root.id === frameId) return frame;
  let hit: JavNode | undefined;
  walk([resolveResponsiveTree(doc, root, width!)], (node) => {
    if (node.id === frameId) hit = node;
  });
  if (!hit) return frame;
  const strip = (node: JavNode): JavNode => {
    const { breakpoints: _omit, ...rest } = node;
    return { ...rest, children: node.children?.map(strip) } as JavNode;
  };
  return strip(hit);
}
