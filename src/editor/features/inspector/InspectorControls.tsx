import { Eye, EyeOff } from "lucide-react";
import type { ReactNode } from "react";

/** Con motivo, activar no hace nada: el botón sigue enfocable para que el foco no caiga en `<body>`. */
export function iconButtonActivate(disabled: string | null | undefined, onClick: () => void) {
  if (!disabled) onClick();
}

/**
 * Botón de icono de las secciones del Inspector (`size-6`). `disabled` = motivo: `aria-disabled` + `data-tip`
 * y el motivo como descripción accesible. No usa `disabled` nativo: deshabilitar el botón enfocado (llegar al
 * tope de «Añadir») movería el foco a `<body>` y las flechas pasarían a mover la capa.
 */
export function IconButton({
  title,
  onClick,
  children,
  disabled,
  focusRole,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
  disabled?: string | null;
  /** Destino de foco tras quitar una fila (`removeFocus.ts`). */
  focusRole?: "add" | "remove";
}) {
  return (
    <button
      type="button"
      data-tip={disabled ?? title}
      aria-label={title}
      aria-disabled={disabled ? true : undefined}
      aria-description={disabled || undefined}
      data-focus-add={focusRole === "add" ? "" : undefined}
      data-focus-remove={focusRole === "remove" ? "" : undefined}
      onClick={() => iconButtonActivate(disabled, onClick)}
      className="-my-0.5 grid size-6 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg active:bg-panel-hi/70 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted motion-reduce:transition-none"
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
