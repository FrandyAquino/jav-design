import type { JavDocument, JavNode } from "./types.ts";
import { walk } from "./tree.ts";
import { expandInstance } from "../render/resolve.ts";
export function dataNodeProblem(type: string, props: Record<string, unknown>): string | null {
  if (props.table !== undefined && props.table !== null && type !== 'table') return 'table solo se admite en nodos table';
  if (props.chart !== undefined && props.chart !== null && type !== 'frame') return 'chart solo se admite en frames';
  return null;
}

/** Check effective content too: an override must never hide a component's children. */
export function dataDocumentProblem(doc: JavDocument): string | null {
  let problem: string | null = null;
  const instances: JavNode[] = [];
  let hasData = false;
  const check = (node: JavNode) => {
    if (node.chart && (node.type !== 'frame' || node.children?.length)) problem ??= `${node.id}: chart requiere un frame sin children`;
    if (node.chart && node.code) problem ??= `${node.id}: chart y code no pueden coexistir`;
    if ((node.type === 'table') !== (node.table !== undefined)) problem ??= `${node.id}: table requiere tipo table y datos de tabla`;
  };
  for (const page of doc.pages) walk(page.children, node => {
    check(node);
    if (node.type === 'instance') instances.push(node);
    if (node.table || node.chart || Object.values(node.overrides ?? {}).some(p => 'chart' in p || 'table' in p)) hasData = true;
  });
  if (hasData && !problem) for (const instance of instances) {
    const expanded = expandInstance(doc, instance);
    if (expanded) walk([expanded], check);
    if (problem) break;
  }
  return problem;
}
