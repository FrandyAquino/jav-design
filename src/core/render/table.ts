import type { RenderResources } from "./resources.ts";
import type { JavNode, ThemeModes } from '../model/types.ts';
import { resolveColor, resolveNumber } from './resolve.ts';
import { safeFont, type Css } from './style.ts';

export function projectTable(node: JavNode): JavNode {
  if (node.type !== 'table' || !node.table) return node;
  return { ...node, type: 'frame', table: undefined, width: node.width ?? 480, height: node.height ?? node.table.rows.length * 40, layout: 'none', children: undefined };
}
export function tableStyle(doc: RenderResources, node: JavNode, modes?: ThemeModes): Css {
  return { width: '100%', height: '100%', tableLayout: 'fixed', borderCollapse: 'collapse', fontSize: resolveNumber(doc, node.fontSize, 14, modes), fontFamily: `"${safeFont(doc, node.fontFamily, modes)}", sans-serif`, color: resolveColor(doc, node.color ?? '#172033', modes) ?? '#172033' };
}
export function tableCellStyle(header: boolean): Css {
  return { border: '1px solid #cbd5e1', padding: '8px', textAlign: 'left', verticalAlign: 'middle', backgroundColor: header ? '#f1f5f9' : '#ffffff', fontWeight: header ? 600 : 400, overflow: 'hidden', overflowWrap: 'anywhere' };
}
export function tableWidths(node: JavNode): string[] {
  const cols = node.table!.columns, total = cols.reduce((a, b) => a + b, 0);
  return cols.map(v => `${v / total * 100}%`);
}
