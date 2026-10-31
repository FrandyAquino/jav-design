import { overflowOf, scrollAxisOf } from "../../../core/model/overflow.ts";
import { paintsOf } from "../../../core/model/paints.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavDocument, JavNode, Overflow } from "../../../core/model/types.ts";
import { expandInstance } from "../../../core/render/resolve.ts";
import { defaultSize } from "../../../core/render/style.ts";

// Opciones y notas de «Desbordamiento» del Inspector (spec 017 · D7). Puro: el componente solo pinta.

/** `short`: texto del disparador si el completo no cabe a 320 px; el menú, el tooltip y el nombre accesible usan `label`. */
export const OVERFLOW_OPTIONS: readonly { value: Overflow; label: string; short?: string }[] = [
  { value: "visible", label: "Desbordar: sin recortar" },
  { value: "hidden", label: "Desbordar: recortar contenido" },
  { value: "scroll-y", label: "Desbordar: scroll vertical" },
  { value: "scroll-x", label: "Desbordar: scroll horizontal" },
  { value: "scroll", label: "Desbordar: scroll en ambos ejes", short: "Desbordar: scroll en ambos" },
];

/** Trozo de una nota: texto o una tecla (se pinta como `kbd`). */
export type NotePart = string | { key: string };

export interface OverflowNote {
  kind: "hug" | "layers" | "try";
  parts: NotePart[];
}

/** Texto plano de una nota (para pruebas y `aria`). */
export const noteText = (note: OverflowNote): string => note.parts.map((p) => (typeof p === "string" ? p : p.key)).join("");

const isHug = (node: JavNode, axis: "width" | "height"): boolean => (node[axis] ?? defaultSize(node, axis)) === "hug";

/** Imagen visible con opacidad < 1 en el relleno: se pinta en capas (`nodeLayers`) que se desplazan con el contenido. */
function hasLayeredFill(node: JavNode): boolean {
  return paintsOf(node.fill as never).some((p) => {
    if (p.type !== "image" || p.visible === false || !p.src) return false;
    const o = typeof p.opacity === "number" && Number.isFinite(p.opacity) ? p.opacity : 1;
    return o < 1;
  });
}

/**
 * Nota bajo el selector: la primera que aplique, y solo si el nodo hace scroll.
 * 1. El eje con scroll está en «Ajustar»: el frame crece y nunca desplaza.
 * 2. Relleno en capas: se desplaza con el contenido (limitación conocida).
 * 3. Cómo probarlo. `mac` decide ⌥ o Alt.
 */
export function overflowNote(node: JavNode, mac: boolean): OverflowNote | null {
  const axis = scrollAxisOf(node);
  if (!axis) return null;
  const w = (axis === "x" || axis === "both") && isHug(node, "width");
  const h = (axis === "y" || axis === "both") && isHug(node, "height");
  if (w || h) {
    const which = w && h ? "ancho y alto" : w ? "ancho" : "alto";
    return { kind: "hug", parts: [`Con ${which} «Ajustar», el frame crece con su contenido y no hace scroll.`] };
  }
  if (hasLayeredFill(node)) {
    return { kind: "layers", parts: ["Las imágenes con opacidad del relleno se desplazan con el contenido."] };
  }
  return { kind: "try", parts: ["Pruébalo con ", { key: "I" }, " (Interactuar) o con ", { key: mac ? "⌥" : "Alt" }, " + rueda."] };
}

/**
 * Lo que valdría el desbordamiento sin las props propias: en un hijo de instancia (`inst/hijo`) el del componente;
 * en la raíz de una instancia, el de la raíz del componente; en un nodo normal, `"visible"`.
 */
export function inheritedOverflow(doc: JavDocument, id: string): Overflow {
  const instId = id.split("/")[0];
  const inst = locate(doc, instId)?.node;
  if (!inst || inst.type !== "instance") return "visible";
  // Sin las props propias de la instancia, para leer solo lo que pone el componente.
  const { overflow: _o, clip: _c, ...own } = inst;
  const bare: JavNode = id === instId ? { ...own, overrides: undefined } : { ...inst, overrides: undefined };
  const expanded = expandInstance(doc, bare);
  if (!expanded) return "visible";
  const find = (n: JavNode): JavNode | null => {
    if (n.id === id) return n;
    for (const c of n.children ?? []) {
      const hit = find(c);
      if (hit) return hit;
    }
    return null;
  };
  const target = find(expanded);
  return target ? overflowOf(target) : "visible";
}
