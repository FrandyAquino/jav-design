import { X } from "lucide-react";

/** La ✕ de la cabecera de un diálogo: misma pieza y tamaño en todos. */
export function DialogClose({ label = "Cerrar", disabled, onClose }: { label?: string; disabled?: boolean; onClose: () => void }) {
  return <button type="button" aria-label={label} disabled={disabled} onClick={onClose}
    className="grid size-8 flex-none place-items-center rounded-lg text-muted hover:bg-field hover:text-fg focus-visible:outline-focus disabled:opacity-40">
    <X size={16} aria-hidden />
  </button>;
}
