import assert from 'node:assert/strict';
import { test } from 'node:test';
import { freehandNode } from '../../../src/core/model/freehand.ts';
test('gesto libre conserva coordenadas, caja y grosor del pincel', () => {
  const node = freehandNode([{ x: -10, y: 20 }, { x: 30, y: 50 }], 'brush');
  assert.equal(node.x, -10); assert.equal(node.y, 20);
  assert.equal(node.width, 40); assert.equal(node.height, 30);
  assert.deepEqual(node.paths?.[0]?.points, [{ x: 0, y: 0 }, { x: 40, y: 30 }]);
  assert.equal(node.stroke?.width, 10);
});
test('un clic deja un punto visible sin una caja de tamaño cero', () => {
  const node = freehandNode([{ x: 5, y: 5 }], 'pencil');
  assert.ok(Number(node.width) > 0); assert.ok(node.paths?.[0]?.points.length === 2);
});

test('escalar un trayecto escala también su texto y desplazamiento', async () => {
  const { scaleNodeProps } = await import('../../../src/core/operations/scale.ts');
  const { blankDocument } = await import('../../../src/core/library/starter.ts');
  const result = scaleNodeProps(blankDocument('Escala'), { id: 'p', type: 'path', width: 100, height: 50, pathText: { text: 'Curva', size: 20, font: 'Inter', color: '#000000', offset: 10 } }, 2, {});
  assert.equal(result.props.pathText?.size, 40); assert.equal(result.props.pathText?.offset, 20);
});
