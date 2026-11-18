import type { JavDocument, JavNode, ThemeModes } from '../model/types.ts';
import { tableStyle, tableCellStyle, tableWidths } from '../render/table.ts';
import { cssText, type Css } from '../render/style.ts';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export function tableMarkup(doc: JavDocument, node: JavNode, modes: ThemeModes, jsx = false): string {
  const style = (css: Css) => jsx ? ` style={${JSON.stringify(css)}}` : ` style="${esc(cssText(css))}"`;
  const table = node.table!;
  const columns = tableWidths(node).map(width => `<col${style({ width })}${jsx ? ' />' : '>'}`).join('');
  const rows = table.rows.map((row, r) => `<tr>${row.map(text => {
    const header = table.header && r === 0, tag = header ? 'th' : 'td';
    return `<${tag}${header ? ' scope="col"' : ''}${style(tableCellStyle(header))}>${jsx ? `{${JSON.stringify(text)}}` : esc(text)}</${tag}>`;
  }).join('')}</tr>`).join('');
  return `<table${style(tableStyle(doc, node, modes))}><colgroup>${columns}</colgroup><tbody>${rows}</tbody></table>`;
}
