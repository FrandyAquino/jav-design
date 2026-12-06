/**
 * Documentos sintéticos de tamaño exacto para la investigación de rendimiento (docs/perf/ULTRAREVIEW.md).
 * Página 1 «Bench» = exactamente `nodes` nodos (tarjetas de 10 nodos de `scripts/bench/fixtures.ts · makeDoc`);
 * página 2 «Kit» = componentes del kit (las instancias de las tarjetas los referencian). Deterministas.
 * Solo herramientas de desarrollo; nunca leen `documents/`.
 */
import { makeDoc } from "../bench/fixtures.ts";
import { validateDocument } from "../../src/core/model/schema.ts";
import { walk } from "../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../src/core/model/types.ts";

export const NODES_PER_CARD = 10;

export function sizedDoc(nodes: number): { doc: JavDocument; pageNodes: number; bytes: number } {
  if (nodes % NODES_PER_CARD) throw new Error(`nodes debe ser múltiplo de ${NODES_PER_CARD}`);
  const doc = makeDoc(nodes / NODES_PER_CARD);
  const page = doc.pages[0]!;
  const kit = page.children.filter((n) => !/^c\d+-card$/.test(n.id));
  const cards = page.children.filter((n) => /^c\d+-card$/.test(n.id));
  // El kit se queda en su página: la página abierta mide solo las tarjetas.
  for (const node of kit) node.x = 0;
  page.name = "Bench";
  page.children = cards;
  doc.pages.push({ ...page, id: "kit", name: "Kit", children: kit as JavNode[] });
  const valid = validateDocument(JSON.parse(JSON.stringify(doc)));
  let pageNodes = 0;
  walk(valid.pages[0]!.children, () => { pageNodes++; });
  if (pageNodes !== nodes) throw new Error(`fixture: ${pageNodes} nodos en la página, se esperaban ${nodes}`);
  return { doc: valid, pageNodes, bytes: JSON.stringify(valid).length };
}
