import { useEffect, useRef, useState } from "react";
import type { GroupView } from "./groupModel.ts";
import type { GroupRecoveryAction } from "../../../core/editorProtocol.ts";
import { confirmGroupRecovery } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { EditorDialog } from "../../ui/EditorDialog.tsx";

/** El servidor decide si es seguro continuar; la persona confirma qué hacer con lo pendiente. */
export function GroupRecovery({ view }: { view: GroupView }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const connected = useEditor(s => s.connected);
  const pending = useRef(false);
  const alive = useRef(true);
  const cancelButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!view.recovery || view.origin !== "editor") return null;
  const act = async (action: GroupRecoveryAction) => {
    if (pending.current || !connected) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await confirmGroupRecovery(view.id, action);
      if (alive.current) setConfirm(false);
    } catch (failure) {
      if (alive.current) setError(failure instanceof Error ? failure.message : "No se pudo recuperar el trabajo.");
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const dismiss = () => { if (!pending.current) setConfirm(false); };
  const button = "rounded-md bg-field px-2.5 py-1.5 text-xs text-fg hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-50";
  return <div className="mt-2 space-y-2 text-xs" data-jav-group-recovery="">
    <p className="text-muted-hi">{view.recovery.reason}</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={busy || !connected || !view.recovery.canResume} onClick={() => void act("resume")}>Reanudar trabajo</button>
      <button type="button" className={button} disabled={busy || !connected} onClick={() => { setError(""); setConfirm(true); }}>Descartar pendientes…</button>
    </div>
    {error && !confirm && <p role="alert" className="text-danger">{error}</p>}
    {confirm && <EditorDialog open title="Descartar el trabajo pendiente" onDismiss={dismiss} dismissOutside={!busy} initialFocus={() => cancelButton.current}>
      <div className="space-y-3 p-4">
        <h2 className="text-sm font-medium">Descartar el trabajo pendiente</h2>
        <p className="text-xs text-muted-hi">Se cancelará la continuación de este grupo. Se conservan los cambios hechos; solo se eliminan las copias aún sin trabajar que no hayas modificado.</p>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
        <div className="flex justify-end gap-2">
          <button ref={cancelButton} type="button" className={button} disabled={busy} onClick={dismiss}>Volver</button>
          <button type="button" className={button} disabled={busy || !connected} onClick={() => void act("cancel")}>{busy ? "Descartando…" : "Descartar pendientes"}</button>
        </div>
      </div>
    </EditorDialog>}
  </div>;
}
