import { Columns3 } from "lucide-react";
import { useEditor } from "../../state/store.ts";
import { Button } from "../../ui/arc/button/button.tsx";
import styles from "./Toolbar.module.css";

export function PanelsToggle() {
  const panels = useEditor((s) => s.panels);
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={styles.tool}
      data-active={!panels || undefined}
      data-tip={panels ? "Ocultar ambos paneles" : "Mostrar ambos paneles"}
      data-tip-side="right"
      aria-label={panels ? "Ocultar paneles" : "Mostrar paneles"}
      aria-controls="editor-panel-left editor-panel-right"
      aria-keyshortcuts={"Meta+\\ Control+\\"}
      onClick={() => useEditor.getState().togglePanels()}
    >
      <Columns3 size={17} aria-hidden />
    </Button>
  );
}
