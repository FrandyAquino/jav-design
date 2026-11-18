import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blankDocument } from '../../../src/core/library/starter.ts';
import { cloneDocumentData } from '../../../src/core/model/clone.ts';
import { mergeBranch, branchChangeDetails } from '../../../src/core/branches/merge.ts';
test('la revisión revela celdas cambiadas y cambios al final de fuentes largas', () => {
 const source = blankDocument('Datos');
 source.pages[0]!.children = [{ id: 'table', type: 'table', table: { columns: [1], rows: [['100']], header: false } }, { id: 'chart', type: 'frame', chart: { format: 'csv', source: 'Mes,Total\n' + Array.from({length:300},(_,i)=>`mes${i},100`).join('\n'), label: 'Mes', values: ['Total'], kind: 'bar' } }];
 const branch = cloneDocumentData(source); branch.pages[0]!.children[0]!.table!.rows[0]![0] = '999';
 branch.pages[0]!.children[1]!.chart!.source = source.pages[0]!.children[1]!.chart!.source.replace('mes299,100', 'mes299,999');
 const result = mergeBranch(source, source, branch); assert.ok(result.document);
 const details = branchChangeDetails(source, result.document, result.changes);
 assert.ok(details.some(d=>d.before==='100'&&d.after==='999'));
 assert.ok(details.some(d=>d.before.includes('mes299,100')&&d.after.includes('mes299,999')));
 assert.ok(details.every(d=>d.before.length<=2000&&d.after.length<=2000));
});
