import { blankDocument } from '../src/core/library/starter.ts';
import { applyOps } from '../src/core/operations/ops.ts';
import { exportReact } from '../src/core/export/exportReact.ts';
import { buildReactProject, reactProjectFiles, removeReactProject } from './check-react-export.ts';
const { doc } = applyOps(blankDocument('Export Sprint 14'), [{ op: 'insert', node: { id: 'sheet', name: 'JavPathText', type: 'frame', width: 1000, height: 800, children: [
  { id: 'table', type: 'table', width: 'fill', height: 160, table: { columns: [1, 2], rows: [['Nombre', 'Total'], ['Texto <seguro>', '42']], header: true } },
  { id: 'chart', type: 'frame', y: 180, width: 560, height: 320, chart: { kind: 'line', format: 'json', source: '[{"mes":"A","total":-10},{"mes":"B","total":20}]', label: 'mes', values: ['total'] } },
  { id: 'path', type: 'path', y: 550, width: 400, height: 150, paths: 'M0 100 C100 0 300 0 400 100', pathText: { text: 'Texto <seguro> en curva', size: 24, font: 'Inter', color: '#123456', offset: 5 } },
] } }]);
const exp = exportReact(doc, 'sheet');
const built = await buildReactProject(reactProjectFiles(exp));
try {
  if (!built.js.includes('Texto') || !built.css.length) throw new Error('Exportación sin contenido o estilos');
  console.log('PASS: exportación Sprint 14 compilada con TypeScript, Vite y Tailwind.');
} finally { removeReactProject(built.dir); }
