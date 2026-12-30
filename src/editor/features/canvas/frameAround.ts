import { geometryKey, rotatedAabb } from "../../../core/model/transform.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { placedGeometry } from "../../../core/render/resolve.ts";
import { locateInEditor } from "../../lib/documentLookup.ts";

/** Más capas que esto no se meten: el lote (insertar, mover y colocar cada una) no cabría. */
const MAX_AROUND = 400;

export interface Around { layers: { id: string; x: number; y: number; geometry: string }[]; parent: string | null; page: string }

/** Lo que el modelo exige en la raíz de la página: un frame web o responsive no puede ir dentro de otro. */
const staysRoot = (n: JavNode) => !!n.web || !!n.responsive?.enabled || !!n.code || !!n.motion;

/**
 * Dibujar un frame alrededor de capas las mete dentro, como en Figma: las hermanas del nuevo frame que caben enteras en
 * su caja (`box`, en las unidades del contenedor), sin moverse en pantalla. Las bloqueadas y ocultas se quedan fuera.
 * Todo se compara en los ejes del contenedor (posición, tamaño y giro propios), así vale también en uno girado;
 * `measure` da el tamaño sin girar de lo que no lo tiene escrito (un texto, un grupo).
 */
export function layersAround(doc: JavDocument, pageId: string, parent: string | null, box: { x: number; y: number; w: number; h: number }, measure: (id: string) => { w: number; h: number } | undefined): Around {
  const siblings = parent ? locate(doc, parent)?.node.children : doc.pages.find((p) => p.id === pageId)?.children;
  const layers = (siblings ?? []).flatMap((n) => {
    if (n.locked || n.visible === false || staysRoot(n)) return [];
    // Una instancia hereda de su componente el sitio, el tamaño y el giro que no tiene propios.
    const own = placedGeometry(doc, n, (id) => locateInEditor(doc, id)?.node);
    const x = own.x ?? 0, y = own.y ?? 0, rotation = own.rotation;
    if (!rotation && (x > box.x + box.w + 0.5 || y > box.y + box.h + 0.5)) return [];
    const size = typeof own.width === "number" && typeof own.height === "number" ? { w: own.width, h: own.height } : measure(n.id);
    if (!size || (size.w <= 0 && size.h <= 0)) return [];
    const turned = rotation ? rotatedAabb(size.w, size.h, rotation) : size;
    const left = x + (size.w - turned.w) / 2, top = y + (size.h - turned.h) / 2;
    const fits = left >= box.x - 0.5 && top >= box.y - 0.5 && left + turned.w <= box.x + box.w + 0.5 && top + turned.h <= box.y + box.h + 0.5;
    return fits ? [{ id: n.id, x, y, geometry: geometryKey(own) }] : [];
  });
  return { layers: layers.length <= MAX_AROUND ? layers : [], parent, page: pageId };
}

/** Ops que las meten en el frame recién insertado (`frameId`, en `at`), en su orden. Si alguien movió, giró o cambió de tamaño una, el servidor rechaza el lote. */
export function adoptOps(around: Around, frameId: string, at: { x: number; y: number }): Op[] {
  return around.layers.flatMap((n): Op[] => [
    { op: "move", id: n.id, parent: frameId, expectedParent: around.parent, expectedPage: around.page, expectedGeometry: n.geometry },
    { op: "update", id: n.id, props: { x: n.x - at.x, y: n.y - at.y } },
  ]);
}
