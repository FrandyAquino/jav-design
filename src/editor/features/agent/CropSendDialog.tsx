import { X } from "lucide-react";
import { useRef, useSyncExternalStore } from "react";
import { answerCropSend, getCropSend, subscribeCropSend } from "../../state/cropSendConfirm.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";

const TITLE = "Recorte sin aplicar";

/**
 * Enviar al chat con un recorte modificado (`settleCropBeforeSend`): el agente ve la imagen tal como quede, así que
 * la persona decide si aplicarlo antes de enviar. Montado una vez en `App.tsx`. Esc, X y «Cancelar» no envían.
 */
export function CropSendDialog() {
  const s = useSyncExternalStore(subscribeCropSend, getCropSend);
  const apply = useRef<HTMLButtonElement>(null);
  return (
    <EditorDialog open={s.open} title={TITLE} aria-labelledby="crop-send-title" aria-describedby="crop-send-desc"
      onDismiss={() => answerCropSend("cancel")} initialFocus={() => apply.current} width={400}
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
        <h2 id="crop-send-title" className="truncate text-[13px] font-semibold text-fg">{TITLE}</h2>
        <button
          type="button"
          aria-label="Cerrar"
          aria-keyshortcuts="Escape"
          onClick={() => answerCropSend("cancel")}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
        >
          <X size={14} aria-hidden />
        </button>
      </header>
      <p id="crop-send-desc" className="p-4 text-[12px] break-words text-muted-hi">
        «<span className="text-fg">{s.name}</span>» tiene un recorte sin aplicar. El agente verá la imagen tal como quede: aplícalo para que la vea recortada o descártalo para que la vea entera.
      </p>
      <footer className="flex items-center justify-end gap-2 border-t border-line p-3">
        <button
          type="button"
          onClick={() => answerCropSend("cancel")}
          className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={() => answerCropSend("discard")}
          className="h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
        >
          Descartar y enviar
        </button>
        <button
          ref={apply}
          type="button"
          onClick={() => answerCropSend("apply")}
          className="h-8 shrink-0 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-[background-color,transform] duration-100 hover:bg-accent-hi active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100"
        >
          Aplicar y enviar
        </button>
      </footer>
    </EditorDialog>
  );
}
