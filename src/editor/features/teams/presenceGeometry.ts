import { PAGE_OWNER, treeIndex } from '../../../core/model/treeIndex.ts';
import { isNoteNode } from '../../../core/model/note.ts';
import type { JavDocument, JavNode } from '../../../core/model/types.ts';

export interface Point {x:number;y:number}
/** Convex polygon clipping preserves rotated outlines inside clipped ancestors. */
export function clipPolygon(subject:Point[],clip:Point[]):Point[] {
  const area=clip.reduce((sum,p,i)=>{const q=clip[(i+1)%clip.length];return sum+p.x*q.y-q.x*p.y;},0);
  const sign=area>=0?1:-1;
  let output=subject;
  for(let i=0;i<clip.length;i++) {
    const a=clip[i],b=clip[(i+1)%clip.length],input=output;output=[];
    const side=(p:Point)=>sign*((b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x));
    for(let j=0;j<input.length;j++) {
      const p=input[j],q=input[(j+1)%input.length],sp=side(p),sq=side(q);
      if(sp>=0)output.push(p);
      if((sp>=0)!==(sq>=0)) {const t=sp/(sp-sq);output.push({x:p.x+t*(q.x-p.x),y:p.y+t*(q.y-p.y)});}
    }
  }
  return output;
}

/** Textos y notas no llevan título ni necesitan una medida adicional cuando no hay presencia. */
export function overlayRootKind(node: Pick<JavNode, 'type' | 'note'>, active: boolean) {
  if (node.type === 'text' || isNoteNode(node)) return active ? 'obstacle' : 'skip';
  return 'label';
}

export type RootBounds = readonly { id?: string; r: { x: number; y: number; w: number; h: number } }[];
export interface FrameGeometry { id: string; rootId?: string; points: Point[] }
interface Box { left: number; top: number; width: number; height: number }
const gap = 4, title = 20, height = 24;

function intersects(a: Box, b: Box) {
  return a.left < b.left + b.width + gap && a.left + a.width + gap > b.left &&
    a.top < b.top + b.height + gap && a.top + a.height + gap > b.top;
}

/** Las cajas están en px CSS del viewport, incluso con zoom y DPR fraccionarios.
 * Reservar también la banda del título. Si no cabe, queda el contorno y el texto accesible. */
export function presenceLabels(frames: readonly FrameGeometry[], width: number, viewportHeight: number, inset: number, roots: RootBounds = []) {
  const labels = new Map<string, Box>();
  const occupied = frames.map(({ points }) => {
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys) - title;
    return { left, top, width: Math.max(60, Math.max(...xs) - left), height: Math.max(...ys) - top };
  });
  // Overlay ya midió las raíces visibles, incluidas las que no tienen agentes.
  const coversRoot = (box: Box) => roots.some(({r}) => r.y - title < box.top + box.height + gap &&
    r.y + r.h + gap > box.top && r.x < box.left + box.width + gap && r.x + Math.max(60, r.w) + gap > box.left);
  const available = (box: Box) => box.left >= inset && box.top >= inset && box.left + box.width <= width - gap &&
    box.top + box.height <= viewportHeight - gap && !occupied.some(other => intersects(box, other)) && !coversRoot(box);

  // El espacio inmediato de una sección está dentro de su propio frame. Reunir los nombres
  // fuera del contenedor, en el orden de las secciones y con el color de cada contorno.
  const nested = new Map<string, number[]>();
  frames.forEach(({ rootId }, i) => {
    if (!rootId) return;
    const group = nested.get(rootId) ?? [];
    group.push(i);
    nested.set(rootId, group);
  });
  for (const [rootId, group] of nested) {
    const root = roots.find(r => r.id === rootId)?.r;
    if (!root) continue;
    group.sort((a,b) => occupied[a].top - occupied[b].top || occupied[a].left - occupied[b].left);
    // Reservar el carril de herramientas del borde izquierdo.
    const margin = 64 + inset;
    for (const size of [224, 160, 112, 80, 68]) {
      const columns = Math.min(group.length, Math.floor((width - margin) / (size + gap)));
      if (columns < 1 || (size >= 160 && columns < group.length)) continue;
      const w = columns * (size + gap) - gap, h = Math.ceil(group.length / columns) * (height + gap) - gap;
      const left = Math.max(margin, Math.min(root.x + (root.w - w) / 2, width - w - gap));
      const top = [root.y - title - gap - h, root.y + root.h + gap].find(y =>
        y + h <= viewportHeight - 52 && available({ left, top: y, width: w, height: h }));
      if (top === undefined) continue;
      occupied.push({ left, top, width: w, height: h });
      group.forEach((i, k) => labels.set(frames[i].id, {
        left: left + (k % columns) * (size + gap), top: top + Math.floor(k / columns) * (height + gap), width: size, height,
      }));
      break;
    }
  }
  for (const [i, { id }] of frames.entries()) {
    if (labels.has(id)) continue;
    const box = occupied[i]!;
    const sizes = frames.length > 1 && box.width < 160 ? [112, 80] : [224, 160, 112];
    for (const size of sizes) {
      const x = Math.max(inset, Math.min(box.left, width - size - gap));
      const y = Math.max(inset, Math.min(box.top + title, viewportHeight - height - gap));
      const options = [
        [x, box.top - height - gap], [x, box.top + box.height + gap],
        [box.left + box.width + gap, y], [box.left - size - gap, y],
      ];
      const slot = options.map(([left, top]) => ({ left, top, width: size, height })).find(available);
      if (!slot) continue;
      occupied.push(slot);
      labels.set(id, slot);
      break;
    }
  }
  return labels;
}

interface Flash { agent: string; until: number }

/** Un lote puede tocar muchos descendientes de la misma raíz. La edición más reciente renueva su destello. */
export function rootFlashes(doc: JavDocument, pageId: string, flash: Record<string, Flash>, now: number) {
  const roots = new Map<string, Flash>();
  let index: ReturnType<typeof treeIndex> | undefined;
  for (const [id, entry] of Object.entries(flash)) {
    if (entry.until <= now) continue;
    index ??= treeIndex(doc);
    let root = id.split('/')[0];
    if (root !== id && index.node(root)?.type !== 'instance') continue;
    let owner = index.owner(root);
    while (owner && !owner.startsWith(PAGE_OWNER)) {
      root = owner;
      owner = index.owner(root);
    }
    if (owner === PAGE_OWNER + pageId && (roots.get(root)?.until ?? 0) <= entry.until) roots.set(root, entry);
  }
  return roots;
}
