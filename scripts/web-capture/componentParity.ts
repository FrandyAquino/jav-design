/**
 * Paridad de componentizar (spec 066 · F3-T8): ¿se ve igual una importación con repeticiones agrupadas
 * (`componentizeImport`) que la misma sin agrupar? El check de píxeles no puede responderlo: «Importar web…» por el WS
 * (el camino de `render.ts`) no componentiza, solo la captura en vivo. Aquí se compara lo que pinta el editor: cada
 * instancia se expande con `expandInstance` (lo mismo que hace el render, `core/render/resolve.ts`) y el árbol
 * resultante se compara, nodo a nodo y en orden, con el de la importación sin agrupar. Sin diferencias, el render es
 * el mismo por construcción (mismas propiedades en el mismo orden de pintura), así que la pérdida de puntuación por
 * componentizar es 0.
 *
 * Se ignoran solo `id` (las instancias los derivan como `instancia/idHijo`), `name` (componente e instancias se llaman
 * «Repetición {n}», que no se pinta) y `reusable` (marca del componente principal). Cualquier otra propiedad cuenta.
 * Geometría (`x`, `y`, `width`, `height` numéricos): la firma de `componentizeImport` redondea las cajas a 1 px, así que
 * una instancia hereda las posiciones internas del principal con diferencias de menos de 1 px. Esas cuentan aparte
 * (`subpixel`, con el máximo en `maxSubpixel`); una diferencia de 1 px o más es una discrepancia.
 *
 * Solo herramientas de desarrollo; nada de aquí entra en el producto.
 */
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";
import { locate } from "../../src/core/model/tree.ts";
import { applyOps } from "../../src/core/operations/ops.ts";
import { blankDocument } from "../../src/core/library/starter.ts";
import { expandInstance } from "../../src/core/render/resolve.ts";
import type { Op } from "../../src/core/operations/ops.ts";

/** Claves que no se pintan o que el modelo deriva: fuera de la comparación. */
const IGNORED = new Set(["id", "name", "reusable"]);

export interface ComponentParity {
  /** Instancias expandidas. */
  instances: number;
  /** Nodos comparados (del árbol sin agrupar). */
  checked: number;
  /** Nodos con propiedades distintas (o geometría a ≥ 1 px) o con otro número de hijos. */
  mismatches: number;
  /** Nodos que solo difieren en geometría por menos de 1 px (firma redondeada a 1 px). */
  subpixel: number;
  /** Mayor diferencia de geometría de esos nodos (px). */
  maxSubpixel: number;
  /** Primeras rutas distintas (índices de hijo desde la raíz, sin texto de la página). */
  firstPaths: string[];
}

/** Copia del árbol con cada instancia sustituida por su expansión (anidadas incluidas). */
function resolved(doc: JavDocument, node: JavNode, counter: { instances: number }): JavNode {
  let current = node;
  if (node.type === "instance") {
    const expanded = expandInstance(doc, node);
    if (expanded) {
      counter.instances += 1;
      current = expanded;
    }
  }
  if (!current.children) return current;
  return { ...current, children: current.children.map((c) => resolved(doc, c, counter)) };
}

const GEOMETRY = new Set(["x", "y", "width", "height"]);

/** Propiedades de un nodo sin hijos, geometría numérica ni las claves ignoradas, en orden estable. */
function ownProps(node: JavNode): string {
  const rec = node as unknown as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => k !== "children" && !IGNORED.has(k) && rec[k] !== undefined && !(GEOMETRY.has(k) && typeof rec[k] === "number"))
    .sort();
  return JSON.stringify(keys.map((k) => [k, stable(rec[k])]));
}

/** Mayor diferencia de geometría numérica (px); `Infinity` si una tiene número y la otra no. */
function geometryDelta(a: JavNode, b: JavNode): number {
  const ra = a as unknown as Record<string, unknown>;
  const rb = b as unknown as Record<string, unknown>;
  let max = 0;
  for (const k of GEOMETRY) {
    const va = ra[k];
    const vb = rb[k];
    const na = typeof va === "number";
    const nb = typeof vb === "number";
    if (!na && !nb) continue;
    if (na !== nb) return Infinity;
    max = Math.max(max, Math.abs((va as number) - (vb as number)));
  }
  return max;
}

function stable(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stable);
  if (v !== null && typeof v === "object") {
    const rec = v as Record<string, unknown>;
    return Object.fromEntries(Object.keys(rec).sort().map((k) => [k, stable(rec[k])]));
  }
  return v;
}

/** Puro: compara dos árboles nodo a nodo (pila explícita). */
export function compareTrees(plain: JavNode, grouped: JavNode, maxPaths = 5): Omit<ComponentParity, "instances"> {
  let checked = 0;
  let mismatches = 0;
  let subpixel = 0;
  let maxSubpixel = 0;
  const firstPaths: string[] = [];
  const stack: { a: JavNode; b: JavNode; path: string }[] = [{ a: plain, b: grouped, path: "" }];
  while (stack.length > 0) {
    const { a, b, path } = stack.pop()!;
    checked += 1;
    const ka = a.children ?? [];
    const kb = b.children ?? [];
    const delta = geometryDelta(a, b);
    if (ownProps(a) !== ownProps(b) || delta >= 1 || ka.length !== kb.length || (a.children === undefined) !== (b.children === undefined)) {
      mismatches += 1;
      if (firstPaths.length < maxPaths) firstPaths.push(path || "/");
      continue;
    }
    if (delta > 0) {
      subpixel += 1;
      maxSubpixel = Math.max(maxSubpixel, delta);
    }
    for (let i = ka.length - 1; i >= 0; i--) stack.push({ a: ka[i]!, b: kb[i]!, path: `${path}/${i}` });
  }
  return { checked, mismatches, subpixel, maxSubpixel: Math.round(maxSubpixel * 1000) / 1000, firstPaths };
}

/** Inserta cada op en un documento en blanco y devuelve el nodo `web` resuelto. */
function inserted(op: Op): { doc: JavDocument; node: JavNode } {
  const result = applyOps(blankDocument("Paridad"), [op]);
  const id = result.bindings.web;
  const node = id ? locate(result.doc, id)?.node : undefined;
  if (!node) throw new Error("paridad: la importación no insertó el frame");
  return { doc: result.doc, node };
}

/** Ops `insert` de `webImportOp` sin agrupar y agrupadas → paridad de lo que se pinta. */
export function componentParity(plainOp: Op, groupedOp: Op): ComponentParity {
  const plain = inserted(plainOp);
  const grouped = inserted(groupedOp);
  const counter = { instances: 0 };
  const view = resolved(grouped.doc, grouped.node, counter);
  return { instances: counter.instances, ...compareTrees(plain.node, view) };
}
