import type { Bounds } from "./edit.ts";
import { overrideProps, targetsOf, visualBox } from "./flip.ts";
import type { Op } from "./ops.ts";
import { clampSize } from "../model/layout.ts";
import { expandInstance } from "../render/resolve.ts";
import { normalizeRotation } from "../model/transform.ts";
import type { JavDocument, JavNode } from "../model/types.ts";

/** Los medios píxeles se conservan: redondear a enteros movería la selección en cada cuarto de vuelta. */
const cents = (n: number): number => Math.round(n * 100) / 100;

/**
 * Gira la selección 90° en el sentido del reloj (o al revés). Varias hermanas libres giran juntas alrededor del centro
 * de la caja que las envuelve; las de auto layout y las de dentro de instancias, cada una en su sitio. Mismos
 * destinos y límites que `flipOps`: las bloqueadas se saltan. `effective` da la capa tal como se ve (perfil responsive).
 * La caja sale del modelo cuando tiene medidas: la del DOM está en ejes de pantalla y dentro de un padre girado no vale.
 */
export function rotateOps(doc: JavDocument, ids: readonly string[], bounds: Record<string, Bounds>, turn: 90 | -90, effective: (id: string, node: JavNode) => JavNode = (_, node) => node): Op[] {
  const targets = targetsOf(doc, ids).map((t) => {
    const node = effective(t.id, t.node);
    // Quitar un override devolvería el ángulo de la base: ahí hace falta un 0 explícito.
    return node === t.node ? t : { ...t, node, base: t.base ?? t.node };
  });
  // Con las medidas que se ven: los límites mín./máx. recortan el ancho y el alto escritos.
  const sized = (node: JavNode): JavNode => {
    // Una instancia hereda de su componente las medidas y los límites que no trae.
    const seen = node.type === "instance" ? expandInstance(doc, node) ?? node : node;
    return {
      ...node,
      ...(typeof seen.width === "number" ? { width: clampSize(seen, "width", seen.width) } : {}),
      ...(typeof seen.height === "number" ? { height: clampSize(seen, "height", seen.height) } : {}),
    };
  };
  const boxOf = (t: (typeof targets)[number]) => visualBox(sized(t.node), undefined) ?? visualBox(t.node, bounds[t.id]);
  const shift = new Map<string, { x: number; y: number }>();
  const groups = new Map<string, typeof targets>();
  for (const t of targets) if (t.group) groups.set(t.group, [...(groups.get(t.group) ?? []), t]);
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const boxes = members.map(boxOf);
    if (boxes.some((b) => !b)) continue;
    const left = Math.min(...boxes.map((b) => b!.x));
    const top = Math.min(...boxes.map((b) => b!.y));
    const cx = (left + Math.max(...boxes.map((b) => b!.x + b!.w))) / 2;
    const cy = (top + Math.max(...boxes.map((b) => b!.y + b!.h))) / 2;
    members.forEach((m, i) => {
      const b = boxes[i]!;
      const dx = b.x + b.w / 2 - cx;
      const dy = b.y + b.h / 2 - cy;
      // Nuevo centro con el eje Y hacia abajo: a la derecha (dx, dy) → (−dy, dx).
      const to = turn === 90 ? { x: -dy, y: dx } : { x: dy, y: -dx };
      shift.set(m.id, { x: to.x - dx, y: to.y - dy });
    });
  }
  return targets.map((t): Op => {
    const rotation = normalizeRotation((t.node.rotation ?? 0) + turn) || null;
    const props: Record<string, unknown> = t.base ? overrideProps({ rotation }, t.base) : { rotation };
    const d = shift.get(t.id);
    if (d) {
      const b = boxOf(t)!;
      if (d.x) props.x = cents((t.node.x ?? b.x) + d.x);
      if (d.y) props.y = cents((t.node.y ?? b.y) + d.y);
    }
    return { op: "update", id: t.id, props };
  });
}
