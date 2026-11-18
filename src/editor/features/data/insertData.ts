import { newTable } from '../../../core/model/table.ts';
import { useEditor } from '../../state/store.ts';
import { sendOps } from '../../services/net.ts';

export function insertData(kind: 'table' | 'chart') {
  const state = useEditor.getState();
  if (!state.doc) return;
  const { camera } = state;
  sendOps([{ op: 'insert', parent: null, node: kind === 'table'
    ? { type: 'table', name: 'Tabla', x: (80 - camera.x) / camera.zoom, y: (80 - camera.y) / camera.zoom, width: 480, height: 160, table: newTable() }
    : { type: 'frame', name: 'Gráfico', x: (80 - camera.x) / camera.zoom, y: (80 - camera.y) / camera.zoom, width: 560, height: 320, fill: '#ffffff', chart: { format: 'csv', source: 'Mes,Total\nEnero,20\nFebrero,35\nMarzo,28', label: 'Mes', values: ['Total'], kind: 'bar' } },
  }], kind === 'table' ? 'Insertar tabla' : 'Insertar gráfico');
}
