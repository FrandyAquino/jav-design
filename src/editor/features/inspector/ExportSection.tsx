import { Download, LoaderCircle } from "lucide-react";
import { useState } from "react";
import { EXPORT_FORMATS, EXPORT_SCALES, type ExportFormat, type JavNode } from "../../../core/model/types.ts";
import { updateNode } from "../../services/net.ts";
import { downloadLayerImage } from "../../state/exportImage.ts";
import { exportLabel, exportPatch, exportSettingOf, FORMAT_LABEL } from "../../state/exportImageModel.ts";
import { Section, Segmented } from "../../ui/fields.tsx";
import { IconButton } from "./InspectorControls.tsx";

type ScaleValue = "1" | "2" | "3";

/**
 * Sección «Exportar» (spec 027 · D5): formato y escala guardados en la capa (`export`) y «Descargar». Los hijos de
 * instancia no la tienen: `export` no va en overrides.
 */
export function ExportSection({ id, node }: { id: string; node: JavNode }) {
  const [busy, setBusy] = useState(false);
  if (id.includes("/")) return null;
  const setting = exportSettingOf(node);
  const write = (change: Parameters<typeof exportPatch>[1]) => updateNode(id, { export: exportPatch(setting, change) });

  const download = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await downloadLayerImage(id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section
      title="Exportar"
      defaultOpen={false}
      summary={exportLabel(setting)}
      action={
        <IconButton title={busy ? "Descargando…" : `Descargar ${exportLabel(setting)}`} onClick={() => void download()}>
          {busy ? <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Download size={12} aria-hidden />}
        </IconButton>
      }
    >
      <Segmented<ExportFormat>
        label="Formato de la imagen"
        value={setting.format}
        onChange={(format) => format !== setting.format && write({ format })}
        options={EXPORT_FORMATS.map((f) => ({ value: f, label: FORMAT_LABEL[f] }))}
      />
      <Segmented<ScaleValue>
        label="Escala de la imagen"
        value={String(setting.scale) as ScaleValue}
        onChange={(v) => {
          const scale = EXPORT_SCALES.find((s) => String(s) === v);
          if (scale && scale !== setting.scale) write({ scale });
        }}
        options={EXPORT_SCALES.map((s) => ({ value: String(s) as ScaleValue, label: `${s}×` }))}
      />
      {setting.format === "pdf" && <p className="text-[11px] leading-snug text-muted">PDF de imagen (no vectorial)</p>}
      <button
        type="button"
        onClick={() => void download()}
        aria-disabled={busy}
        aria-busy={busy}
        className={`flex h-7 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${busy ? "cursor-progress opacity-70" : "hover:bg-panel-hi"}`}
      >
        {busy ? <LoaderCircle size={13} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Download size={13} aria-hidden />}
        {busy ? "Descargando…" : "Descargar"}
      </button>
    </Section>
  );
}
