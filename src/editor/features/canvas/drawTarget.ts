import { IDENTITY, invert } from "../../../core/model/transform.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument } from "../../../core/model/types.ts";
import { isLocked } from "../../lib/doc.ts";
import { linearMatrixOf, nodeEl } from "../../lib/dom.ts";
import type { Vec } from "../../../core/model/path.ts";
import type { DrawTarget } from "./penModel.ts";

/**
 * Dónde cae lo que se dibuja: el frame más profundo de `path` que se puede editar (los bloqueados no reciben capas).
 * Coordenadas del contenido: en un frame desplazado se descuenta su scroll (spec 017 · D9).
 */
export function drawTargetAt(doc: JavDocument, path: readonly string[], toWorld: (x: number, y: number) => Vec): DrawTarget {
  const parent = [...path].reverse().find((id) => !id.includes("/") && locate(doc, id)?.node.type === "frame" && !isLocked(doc, id)) ?? null;
  const el = parent ? nodeEl(parent) : null;
  if (!parent || !el) return { parent: null, origin: { x: 0, y: 0 }, flow: false };
  const r = el.getBoundingClientRect(), o = toWorld(r.left, r.top), m = linearMatrixOf(el);
  const flow = (locate(doc, parent)!.node.layout ?? "none") !== "none";
  const origin = { x: o.x - el.scrollLeft, y: o.y - el.scrollTop };
  if (m.every((v, i) => Math.abs(v - IDENTITY[i]!) < 1e-6)) return { parent, origin, flow };
  // Girado o volteado (él o un ancestro): se deshace su matriz alrededor del centro, que es el de su caja envolvente.
  const half = { x: el.offsetWidth / 2 + el.scrollLeft, y: el.offsetHeight / 2 + el.scrollTop };
  return { parent, origin, flow, turn: { m: invert(m), center: toWorld(r.left + r.width / 2, r.top + r.height / 2), half } };
}
