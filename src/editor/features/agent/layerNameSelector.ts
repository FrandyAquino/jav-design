import type { JavDocument } from "../../../core/model/types.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { layerName } from "../../lib/doc.ts";

/** Un chip resuelve una vez por snapshot: cámara, hover y streaming no cambian sus capas. */
export function createLayerNameSelector(id: string): (state: { doc: JavDocument | null }) => string | null {
  const valid = !!id && /^[\w/-]+$/.test(id);
  let previous: JavDocument | null | undefined;
  let name: string | null = null;
  return ({ doc }) => {
    if (doc !== previous) {
      previous = doc;
      const node = valid && doc ? findResolved(doc, id) : null;
      name = node ? layerName(node) : null;
    }
    return name;
  };
}
