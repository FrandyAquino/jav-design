import { FilePlus2 } from "lucide-react";
import { lazy, Suspense, type ReactElement, useEffect, useRef, useState } from "react";
import { Popover } from "../../ui/Popover.tsx";
import { Button } from "../../ui/arc/button/button.tsx";
import type { CreatedProject, Template } from "./documentTemplates.ts";
import css from "./NewDocument.module.css";

const NewDocumentForm = lazy(() => import("./NewDocumentForm.tsx"));

function LoadingTemplates() {
  const status = useRef<HTMLParagraphElement>(null);
  // Mientras llega el formulario, las teclas siguen perteneciendo al diálogo, no al canvas.
  useEffect(() => status.current?.focus(), []);
  return <p ref={status} role="status" tabIndex={-1} onKeyDown={e => { e.preventDefault(); e.stopPropagation(); }} className={css.loading}>Cargando plantillas…</p>;
}

/** Botón «Nuevo documento» de la barra superior (`data-jav-new-document`: lo pulsa la paleta de comandos). */
export function NewDocumentButton({ label, disabled = false, onCreated, onPendingChange, trigger, initialTemplate, initialName }: {
  label?: string;
  disabled?: boolean;
  onCreated?: (project: CreatedProject) => void;
  onPendingChange?: (pending: boolean) => void;
  trigger?: ReactElement<Record<string, unknown>>;
  initialTemplate?: Template;
  initialName?: string;
} = {}) {
  const [pending, setPending] = useState(false);
  return (
    <Popover
      align={initialTemplate ? "left" : "right"}
      className={css.panel}
      role="dialog"
      label="Nuevo documento"
      dismissible={!pending}
      trigger={() => trigger ?? (
        <Button size="sm" variant={label ? "primary" : "ghost"} type="button" disabled={disabled} data-tip="Nuevo documento" aria-label="Nuevo documento" data-jav-new-document="" className={label ? "w-full justify-start text-[12px]" : "!size-[30px] !min-w-[30px] !min-h-[30px] !p-0"}>
          <FilePlus2 size={14} />
          {label}
        </Button>
      )}
    >
      {(close) => <Suspense fallback={<LoadingTemplates />}><NewDocumentForm initialName={initialName} initialTemplate={initialTemplate} close={close} onCreated={onCreated} onPendingChange={value => { setPending(value); onPendingChange?.(value); }} /></Suspense>}
    </Popover>
  );
}
