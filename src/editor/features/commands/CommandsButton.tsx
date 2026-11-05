import { Search } from "lucide-react";
import { useEditor } from "../../state/store.ts";
import { formatShortcut, isMac } from "../../ui/tooltipModel.ts";
import { paletteBlocker } from "./commandModel.ts";

/** Acceso visible a la paleta en la barra superior: muestra el atajo del sistema (⌘K o Ctrl+K). */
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
      data-tip={blocked ? `No disponible: ${blocked}` : "Paleta de comandos"}
      data-jav-commands-trigger=""
      onClick={() => {
        if (!paletteBlocker(useEditor.getState())) useEditor.setState({ commandsOpen: true });
      }}
      className="flex h-8 items-center gap-2 rounded-md border border-line bg-field pr-1.5 pl-2.5 text-[12px] text-muted transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none"
    >
      <Search size={13} aria-hidden />
      <span className="max-[1100px]:hidden">Buscar acciones</span>
      <kbd className="rounded border border-line bg-panel px-1 font-sans text-[11px] text-muted-hi">{formatShortcut("Meta+K", isMac())}</kbd>
    </button>
  );
}
