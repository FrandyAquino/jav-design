import { Crosshair } from "lucide-react";
import { locate } from "../../../core/model/tree.ts";
import { revealLayer } from "../../state/actions.ts";
import { useEditor } from "../../state/store.ts";
import { panelButton } from "../../ui/panelControls.ts";

export interface AuditFinding { id: string; message: string; suggestion: string; severity: string; nodeIds: string[] }

/** Hallazgos de la auditoría: cada uno dice qué capa es por su nombre y lleva hasta ella. */
export function AuditFindings({ findings, onShow }: { findings: AuditFinding[]; onShow: () => void }) {
  const doc = useEditor((s) => s.doc);
  return findings.map((finding) => {
    const layers = finding.nodeIds.flatMap((id) => {
      const found = doc && locate(doc, id.split("/")[0]!), node = found?.node;
      return node ? [{ id, page: found!.page.id, name: node.name || (node.type === "text" && node.text ? node.text.slice(0, 40) : id) }] : [];
    });
    return (
      <article key={finding.id} className="flex items-start gap-3 rounded-lg border border-line p-3 text-xs">
        <div className="min-w-0 flex-1">
          <p className="font-semibold">{finding.message}</p>
          <p className="mt-1 text-muted">{finding.suggestion}</p>
          {layers.length > 0 && <p className="mt-1 truncate text-muted">{layers.map((layer) => layer.name).join(", ")}</p>}
        </div>
        {layers.length > 0 && (
          <button type="button" className={`${panelButton} shrink-0`} onClick={() => { onShow(); useEditor.getState().setPage(layers[0]!.page); revealLayer(layers[0]!.id); }}>
            <Crosshair size={12} aria-hidden />Ver capa
          </button>
        )}
      </article>
    );
  });
}
