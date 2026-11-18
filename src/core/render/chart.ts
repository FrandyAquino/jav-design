import type { JavNode } from '../model/types.ts';
import { chartSeries } from '../model/chart.ts';
import { box } from '../library/arc/charts/plot.ts';

const colors = ['#6366f1', '#14b8a6', '#f59e0b', '#ec4899', '#3b82f6', '#84cc16', '#a855f7', '#ef4444'];
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const number = (value: number) => Math.round(value * 1000) / 1000;

/** Solo la caja participa en layout; el SVG interior escala al tamaño resuelto por CSS. */
export function projectChart(node: JavNode): JavNode {
  if (!node.chart) return node;
  return { ...node, chart: undefined, width: node.width ?? 560, height: node.height ?? 320, layout: 'none', children: undefined };
}

/** Un path por serie conserva las 500 observaciones sin crear una capa o elemento por marca. */
export function chartSvg(node: JavNode, jsx = false): string {
  if (!node.chart) return '';
  const { labels, series } = chartSeries(node.chart);
  const width = typeof node.width === 'number' ? Math.max(1, node.width) : 560;
  const height = typeof node.height === 'number' ? Math.max(1, node.height) : 320;
  const w = Math.max(1, width - 72), h = Math.max(1, height - 92);
  const values = series.flatMap(s => s.values);
  const magnitude = Math.max(1, ...values.map(Math.abs));
  const min = Math.min(0, ...values.map(v => v / magnitude)), max = Math.max(0, ...values.map(v => v / magnitude));
  const range = max - min || 1;
  const y = (v: number) => number(24 + (max - v / magnitude) / range * h);
  const baseline = y(0), step = w / labels.length;
  const text = (x: number, top: number, value: string, color: string, size = 10, anchor = 'start') =>
    `<text x="${number(x)}" y="${number(top)}" fill="${color}" ${jsx ? 'fontSize' : 'font-size'}="${size}" ${jsx ? 'textAnchor' : 'text-anchor'}="${anchor}">${jsx ? `{${JSON.stringify(value)}}` : escape(value)}</text>`;
  const contents: string[] = [`<path d="M48 ${baseline} H${number(48 + w)}" fill="none" stroke="#cbd5e1"/>`];
  for (let tick = 0; tick <= 4; tick++) {
    const value = (max - range * tick / 4) * magnitude;
    contents.push(text(44, y(value) + 4, Number(value.toPrecision(4)).toString(), '#64748b', 10, 'end'));
  }
  series.forEach((serie, s) => {
    const color = colors[s]!;
    let d: string;
    if (node.chart!.kind === 'line' && serie.values.length > 1) {
      d = serie.values.map((v, i) => `${i ? 'L' : 'M'}${number(48 + step * (i + 0.5))} ${y(v)}`).join(' ');
      contents.push(`<path data-series="${s}" d="${d}" fill="none" stroke="${color}" ${jsx ? 'strokeWidth' : 'stroke-width'}="2"/>`);
    } else {
      d = serie.values.map((v, i) => {
        const point = node.chart!.kind === 'line';
        const bw = step * 0.8 / series.length;
        const mark = point ? box('', 48 + step * (i + 0.5) - 2, y(v) - 2, 4, 4, color)
          : box('', 48 + step * (i + 0.1) + s * bw, Math.min(y(v), baseline), bw, Math.abs(y(v) - baseline), color);
        return `M${mark.x} ${mark.y} h${mark.width} v${mark.height} h${-(mark.width as number)} Z`;
      }).join(' ');
      contents.push(`<path data-series="${s}" d="${d}" fill="${color}"/>`);
    }
    contents.push(text(48 + s * w / series.length, height - 10, serie.name, color, 11));
  });
  labels.forEach((label, i) => {
    if (i % Math.max(1, Math.ceil(labels.length / 12)) === 0) contents.push(text(48 + i * step, height - 45, label, '#64748b'));
  });
  const style = jsx ? 'style={{display:"block",overflow:"hidden",pointerEvents:"none"}}' : 'style="display:block;overflow:hidden;pointer-events:none"';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" ${jsx ? 'fontFamily' : 'font-family'}="Inter, sans-serif" ${jsx ? 'fontWeight' : 'font-weight'}="400" ${jsx ? 'fontStyle' : 'font-style'}="normal" role="img" aria-label="${escape(node.name ?? 'Gráfico de datos')}" ${style}>${contents.join('')}</svg>`;
}
