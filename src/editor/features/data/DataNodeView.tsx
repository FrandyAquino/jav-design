import type { RenderResources } from "../../../core/render/resources.ts";
import { memo, useMemo, type CSSProperties } from 'react';
import type { JavNode, ParentLayout, ThemeModes } from '../../../core/model/types.ts';
import { projectTable, tableStyle, tableCellStyle, tableWidths } from '../../../core/render/table.ts';
import { projectChart, chartSvg } from '../../../core/render/chart.ts';
import { nodeStyle, nodeLayers } from '../../../core/render/style.ts';
import { applyTheme, defaultModes } from '../../../core/render/theme.ts';

const ChartPicture = memo(function ChartPicture({ svg }: { svg: string }) {
  return <div style={{ width: '100%', height: '100%', pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: svg }} />;
});

export default function DataNodeView({ node, doc, parentLayout, modes }: { node: JavNode; doc: RenderResources; parentLayout: ParentLayout; modes?: ThemeModes }) {
  const projected = useMemo(() => projectChart(projectTable(node)), [node]);
  const svg = useMemo(() => chartSvg({ id: node.id, type: 'frame', name: node.name, chart: node.chart, width: node.width, height: node.height }), [node.id, node.name, node.chart, node.width, node.height]);
  const own = applyTheme(doc, modes ?? defaultModes(doc), node.theme);
  return <div data-jav-id={node.id} data-jav-type={node.type} data-jav-data=""
    style={{ ...nodeStyle(doc, projected, parentLayout, modes) as CSSProperties, ...(parentLayout === 'group' ? { pointerEvents: 'auto' as const } : {}) }}>
    {nodeLayers(doc, projected, parentLayout, modes)?.map((css, i) => <div key={i} aria-hidden style={css as CSSProperties} />)}
    {node.table ? <table style={tableStyle(doc, node, own) as CSSProperties}><colgroup>{tableWidths(node).map((width, i) => <col key={i} style={{ width }} />)}</colgroup><tbody>{node.table.rows.map((row, r) => <tr key={r}>{row.map((text, c) => { const header = node.table!.header && r === 0; return header ? <th scope="col" key={c} style={tableCellStyle(true) as CSSProperties}>{text}</th> : <td key={c} style={tableCellStyle(false) as CSSProperties}>{text}</td>; })}</tr>)}</tbody></table> : <ChartPicture svg={svg} />}
  </div>;
}
