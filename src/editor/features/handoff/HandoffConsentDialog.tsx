import { useRef } from "react";
import { useHandoffConsent } from "../../state/handoffConsent.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";
import { Button } from "../../ui/arc/button/button.tsx";

export function HandoffConsentDialog() {
  const item = useHandoffConsent((s) => s.pending);
  const cancel = useRef<HTMLButtonElement>(null);
  if (!item) return null;
  const title = item.destination ? "Exportar recursos del frame" : "Comparar con el diseño";
  const until = new Date(item.expires).toLocaleTimeString("es");
  return (
    <EditorDialog open title={title} onDismiss={() => item.answer(false)} initialFocus={() => cancel.current}>
      <div className="flex flex-col gap-4 p-5 text-sm text-fg">
        <h2 className="text-base font-semibold">{title}</h2>
        <p className="break-words">
          La utilidad local de Jav solicita acceso a <strong>{item.name}</strong> ({item.frameId}).
        </p>
        <p className="break-words text-xs" data-handoff-owner="">
          {item.owner
            ? <>Contexto obtenido por <code className="rounded bg-field px-1">{item.owner}</code>. Solo ese contexto podrá registrar comparaciones.</>
            : "Contexto de un cliente sin conexión administrada: podrá leerse, pero no registrar comparaciones."}
        </p>
        {item.destination ? (
          <>
            <p>Podrá copiar las imágenes y fuentes usadas por el frame. El cliente indica esta carpeta de destino.</p>
            <code className="max-h-28 overflow-auto break-all rounded-md bg-field p-2 text-xs" dir="auto">
              {item.destination}
            </code>
          </>
        ) : (
          <p>Podrá obtener capturas del frame a tamaño real para comparar los anchos de pantalla de tu proyecto.</p>
        )}
        <p className="text-xs text-muted-hi">
          Solo para esta revisión, hasta las <span className="tabular-nums">{until}</span>.
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button ref={cancel} variant="secondary" data-handoff-deny="" onClick={() => item.answer(false)}>
            Cancelar
          </Button>
          <Button data-handoff-allow="" onClick={() => item.answer(true)}>
            Permitir
          </Button>
        </div>
      </div>
    </EditorDialog>
  );
}
