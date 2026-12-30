import { Download } from "lucide-react";
import type { JavNode } from "../../../core/model/types.ts";
import { openExportDialog } from "../../services/exportDialogState.ts";
import { exportLabel, exportSettingOf } from "../../state/exportImageModel.ts";
import { Section } from "../../ui/fields.tsx";
import { IconButton } from "./InspectorControls.tsx";

export function ExportSection({ id, node }: { id: string; node: JavNode }) {
  const open = () => openExportDialog({ scope: "selection", ids: [id] });
  return (
    <Section title="Exportar" defaultOpen={false} summary={exportLabel(exportSettingOf(node))}
      action={<IconButton title="Abrir exportación" onClick={open}><Download size={12} aria-hidden /></IconButton>}>
      <button type="button" onClick={open}
        className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg hover:bg-panel-hi">
        <Download size={13} aria-hidden /> Configurar exportación
      </button>
    </Section>
  );
}
