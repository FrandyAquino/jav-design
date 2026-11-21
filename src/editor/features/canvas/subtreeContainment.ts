import type { JavNode, ParentLayout } from '../../../core/model/types.ts';
import { overflowOf } from '../../../core/model/overflow.ts';

const safe = new WeakMap<JavNode, boolean>();
/** No introducir un nuevo contexto de pintura alrededor de efectos o superficies con estado. */
function safeSubtree(node: JavNode): boolean {
  const cached = safe.get(node);
  if (cached !== undefined) return cached;
  const result = node.type !== 'instance' && node.type !== 'group' && !node.mask && !node.code && !node.chart && !node.table &&
    !node.blur && !node.backdropBlur && !node.shadow && (!node.blendMode || node.blendMode === 'normal') &&
    !node.rotation && !node.flipX && !node.flipY && !overflowOf(node).startsWith('scroll') &&
    (node.children?.every(safeSubtree) ?? true);
  safe.set(node, result);
  return result;
}
/** Solo cajas absolutas ya recortadas: no altera tamaños intrínsecos de flex/grid ni la pintura exterior. */
export function canContainSubtree(node: JavNode, parentLayout: ParentLayout): boolean {
  return parentLayout === 'none' && node.type === 'frame' && typeof node.width === 'number' && node.width > 0 && Number.isFinite(node.width) &&
    typeof node.height === 'number' && node.height > 0 && Number.isFinite(node.height) && overflowOf(node) === 'hidden' &&
    (node.children?.length ?? 0) >= 64 && safeSubtree(node);
}
