import { lazy, memo, Suspense } from "react";
import { useEditor } from "../state/store.ts";
import { EditorDialog } from "../ui/EditorDialog.tsx";

function close() {
  useEditor.setState({ shortcutsOpen: false });
}

function LoadError() {
  return <EditorDialog open title="Atajos de teclado" onDismiss={close}>
    <div className="grid gap-4 p-6 text-sm">
      <p role="alert">No se pudieron cargar los atajos. Guarda tus cambios y vuelve a abrir la aplicación.</p>
      <button type="button" className="jav-action justify-self-end px-3 py-2" onClick={close}>Cerrar</button>
    </div>
  </EditorDialog>;
}

const Shortcuts = lazy(() => import("../features/shortcuts/Shortcuts.tsx").catch(() => ({ default: LoadError })));

/** Inicio, la paleta, «?» y el menú comparten una sola instancia hasta terminar la salida de Arc. */
export const ShortcutsDialog = memo(function ShortcutsDialog() {
  const open = useEditor(state => state.shortcutsOpen);
  if (!open) return null;
  return <Suspense fallback={null}>
    <Shortcuts onExitComplete={close} />
  </Suspense>;
});
