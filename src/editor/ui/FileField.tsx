import { useId, type ReactNode } from "react";
import { Upload } from "lucide-react";

/** Selector de archivo con el botón del editor: el nativo sale en el idioma del sistema y con otra letra. */
export function FileField({ label, accept, disabled, children = "Elegir archivo…", onFile }: {
  label: string; accept: string; disabled?: boolean; children?: ReactNode; onFile: (file: File | undefined) => void;
}) {
  const id = useId();
  // El nombre accesible lleva el contexto y el texto visible del botón (quien usa la voz dice lo que lee).
  return <label className="block text-[12px] text-muted"><span id={`${id}-label`}>{label}</span>
    <span className="mt-1.5 flex h-9 w-fit cursor-pointer items-center gap-2 rounded-lg border border-line bg-field px-3 text-[13px] font-medium text-fg hover:bg-panel-hi has-[:focus-visible]:border-focus has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
      <Upload size={14} aria-hidden /><span id={`${id}-button`}>{children}</span>
      <input type="file" aria-labelledby={`${id}-button ${id}-label`} accept={accept} disabled={disabled} className="sr-only"
        onChange={(e) => { const file = e.currentTarget.files?.[0]; e.currentTarget.value = ""; onFile(file); }} />
    </span>
  </label>;
}
