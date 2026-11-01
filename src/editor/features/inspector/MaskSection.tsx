import { SquareDashed } from "lucide-react";
import { maskName, maskOf } from "../../../core/model/mask.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavNode } from "../../../core/model/types.ts";
import { maskTarget } from "../../../core/operations/mask.ts";
import { maskKeys, removeMask } from "../../state/maskActions.ts";
import { useEditor } from "../../state/store.ts";
import { Section } from "../../ui/fields.tsx";

/**
 * Sección «Máscara» (spec 023 · D9): aparece en la capa que hace de máscara y en su «Grupo de máscara», con una
 * nota de lo que recorta y «Quitar máscara». Usar una capa como máscara se hace desde la selección múltiple,
 * el menú contextual o ⌃⌘M; aquí solo se deshace.
 */

const girada = (n: JavNode) => (typeof n.rotation === "number" && n.rotation % 360 !== 0) || n.flipX === true || n.flipY === true;

/** Texto de la nota (puro, para probarlo): el de una máscara o el de su grupo. */
export function maskNote(group: JavNode, mask: JavNode, selected: "mask" | "group"): string {
  if (selected === "group") return `Recorta con «${maskName(mask)}».`;
  const where = `Recorta las capas de encima en «${group.name || "Grupo"}».`;
  if (mask.type === "image") return `${where} Usa la transparencia de la imagen.${girada(mask) ? " Se usa sin girar." : ""}`;
  return `${where} Su relleno y su borde no se ven.`;
}

export function MaskSection({ id, node }: { id: string; node: JavNode }) {
  const doc = useEditor((s) => s.doc);
  if (!doc || id.includes("/") || !maskTarget(doc, id)) return null;
  const isGroup = node.type === "group";
  const group = isGroup ? node : locate(doc, id)?.parent;
  const mask = group ? maskOf(group) : null;
  if (!group || !mask) return null;

  return (
    <Section title="Máscara">
      <p className="text-[11px] leading-snug text-muted">{maskNote(group, mask, isGroup ? "group" : "mask")}</p>
      <button
        type="button"
        aria-keyshortcuts={maskKeys()}
        onClick={() => void removeMask()}
        className="flex h-7 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
      >
        <SquareDashed size={13} aria-hidden /> Quitar máscara
      </button>
    </Section>
  );
}
