import { Eye, EyeOff } from "lucide-react";
import type { ReactNode } from "react";

/**
 * Botón de icono de las secciones del Inspector (`size-6`). `disabled` = motivo: el botón queda `disabled` con
 * el motivo en `data-tip` (Chromium muestra el tooltip también en un botón deshabilitado).
 */
export function IconButton({
  title,
  onClick,
  children,
  disabled,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: string | null;
}) {
  return (
    <button
      type="button"
      data-tip={disabled ?? title}
      aria-label={title}
      disabled={!!disabled}
      onClick={onClick}
      className="-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg active:bg-panel-hi/70 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted motion-reduce:transition-none"
    >
      {children}
    </button>
  );
}

/** Ojo de una capa (borde, sombra): «Ocultar X» / «Mostrar X». */
export function EyeButton({ hidden, noun, onClick }: { hidden: boolean; noun: string; onClick: () => void }) {
  return (
    <IconButton title={hidden ? `Mostrar ${noun}` : `Ocultar ${noun}`} onClick={onClick}>
      {hidden ? <EyeOff size={12} aria-hidden /> : <Eye size={12} aria-hidden />}
    </IconButton>
  );
}
