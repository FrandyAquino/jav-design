import { Search } from "lucide-react";
import { useEditor } from "../../state/store.ts";
import { paletteBlocker } from "./commandModel.ts";

/** Acceso a la paleta en la barra superior; el atajo (⌘K o Ctrl+K) sale en el tooltip por `aria-keyshortcuts`. */
export function CommandsButton() {
  const open = useEditor((s) => s.commandsOpen);
  const blocked = useEditor(paletteBlocker);
  return (
    <button
      type="button"
      aria-label="Buscar acciones"
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-keyshortcuts="Meta+K"
      aria-disabled={blocked ? true : undefined}
      data-tip={blocked ? `No disponible: ${blocked}` : "Buscar acciones"}
      data-jav-commands-trigger=""
      onClick={() => {
        if (!paletteBlocker(useEditor.getState())) useEditor.setState({ commandsOpen: true });
      }}
      className="jav-raised grid size-[34px] flex-none place-items-center rounded-[10px] aria-disabled:opacity-50"
    >
      <Search size={15} aria-hidden />
    </button>
  );
}
