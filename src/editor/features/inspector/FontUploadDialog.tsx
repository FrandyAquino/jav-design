import { useEffect, useMemo, useRef, useState } from "react";
import { encodeBase64, sniffFont } from "../../../core/model/fontInfo.ts";
import { addFonts, showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { SelectInput, Switch } from "../../ui/fields.tsx";
import { addButtonLabel, fileError, proposeUpload, uploadError, uploadLimitError, type UploadEntry } from "./fontPickerModel.ts";
import { weightLabel } from "./textSectionModel.ts";

interface Loaded extends UploadEntry {
  name: string;
  data: Uint8Array | null;
  /** Nombre de la `FontFace` local de la vista previa (sin ella, no se pudo cargar). */
  preview: string | null;
}

const WEIGHTS = [100, 200, 300, 400, 500, 600, 700, 800, 900].map((w) => ({ value: String(w), label: weightLabel(w) }));
let previewSeq = 0;

/**
 * Diálogo «Nueva fuente» (spec 011 · C): sustituye al selector dentro del mismo popover. Un bloque por archivo con
 * familia, peso y cursiva propuestos; los archivos con error no se envían y los demás sí, en un solo commit.
 */
export function FontUploadDialog({
  files,
  onCancel,
  onAdded,
  onUnmount,
}: {
  files: File[];
  onCancel: () => void;
  /**
   * Familia de la primera fuente añadida (se aplica al texto seleccionado) y sus pesos subidos: la respuesta
   * del servidor puede llegar antes que el documento nuevo, así que no se pueden leer de ahí todavía.
   */
  onAdded: (family: string, weights: number[]) => void;
  /** Al cerrarse el popover: vuelve al selector la próxima vez. */
  onUnmount: () => void;
}) {
  const docFonts = useEditor((s) => s.doc?.fonts);
  const existing = useMemo(() => Object.values(docFonts ?? {}), [docFonts]);
  const [entries, setEntries] = useState<Loaded[] | null>(null);
  const [sending, setSending] = useState(false);

  const unmount = useRef(onUnmount);
  unmount.current = onUnmount;
  useEffect(() => () => unmount.current(), []);

  // Lee los archivos y carga cada vista previa como `FontFace` local (sin red; la CSP no interviene).
  useEffect(() => {
    let alive = true;
    const faces: FontFace[] = [];
    Promise.all(
      files.map(async (file): Promise<Loaded> => {
        const base = { name: file.name, bytes: file.size, data: null, preview: null };
        if (file.size > 4 * 1024 * 1024) {
          const p = proposeUpload(file.name, "invalid");
          return { ...base, ...p, error: fileError(file.name, file.size, "invalid") };
        }
        const data = new Uint8Array(await file.arrayBuffer());
        const info = sniffFont(data);
        const proposal = proposeUpload(file.name, info);
        const error = fileError(file.name, file.size, info);
        let preview: string | null = null;
        if (!error) {
          try {
            const face = new FontFace(`jav-upload-${++previewSeq}`, data);
            await face.load();
            document.fonts.add(face);
            faces.push(face);
            preview = face.family;
          } catch {
            // El navegador no la pudo leer: queda la reserva en la vista previa.
          }
        }
        return { ...base, ...proposal, error, data, preview };
      }),
    ).then((loaded) => alive && setEntries(loaded), (err) => alive && showError(err instanceof Error ? err.message : String(err)));
    return () => {
      alive = false;
      for (const f of faces) document.fonts.delete(f);
    };
  }, [files]);

  const errors = entries?.map((_, i) => uploadError(entries, i, existing)) ?? [];
  const valid = entries?.filter((_, i) => !errors[i]) ?? [];
  const limit = uploadLimitError(existing, valid.map((e) => e.bytes));
  const canAdd = !!entries && valid.length > 0 && !limit && !sending;

  const update = (i: number, patch: Partial<Loaded>) => setEntries((prev) => prev && prev.map((e, k) => (k === i ? { ...e, ...patch } : e)));

  const submit = async () => {
    if (!canAdd) return;
    setSending(true);
    try {
      await addFonts(
        valid.map((e) => ({ family: e.family.trim(), weight: e.weight, style: e.italic ? "italic" : "normal", file: e.name, data: encodeBase64(e.data!) })),
      );
      const family = valid[0].family.trim();
      onAdded(family, valid.filter((e) => e.family.trim().toLowerCase() === family.toLowerCase()).map((e) => e.weight));
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
      setSending(false);
    }
  };

  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!entries ? (
          <p role="status" className="px-3 py-6 text-center text-[12px] text-muted">
            Leyendo {files.length === 1 ? "el archivo" : `${files.length} archivos`}…
          </p>
        ) : (
          entries.map((e, i) => (
            <fieldset key={i} className="flex flex-col gap-2 border-b border-line p-3 last:border-b-0">
              <legend className="sr-only">{e.name}</legend>
              <p className="truncate font-mono text-[11px] text-muted" data-tip={e.name}>
                {e.name}
              </p>
              {!e.error && (
                <p
                  aria-hidden
                  className="truncate text-[20px] leading-tight text-fg"
                  style={e.preview ? { fontFamily: `"${e.preview}", "Inter Variable", sans-serif`, fontWeight: e.weight, fontStyle: e.italic ? "italic" : "normal" } : undefined}
                >
                  Aa Bb Cc 123
                </p>
              )}
              {!e.error && (
                <>
                  <label className="flex min-w-0 items-center gap-1.5">
                    <span className="w-12 shrink-0 text-[11px] text-muted">Familia</span>
                    <input
                      value={e.family}
                      onChange={(ev) => update(i, { family: ev.target.value })}
                      aria-invalid={errors[i] === undefined || !errors[i]?.startsWith("Familia") ? undefined : true}
                      className={`h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus:border-accent motion-reduce:transition-none ${
                        errors[i]?.startsWith("Familia") ? "ring-2 ring-danger/60" : ""
                      }`}
                    />
                  </label>
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="w-12 shrink-0 text-[11px] text-muted">Peso</span>
                    <div className="min-w-0 flex-1">
                      <SelectInput label="Peso" value={String(e.weight)} options={WEIGHTS} onChange={(v) => update(i, { weight: Number(v) })} />
                    </div>
                  </div>
                  <Switch label="Cursiva" checked={e.italic} onChange={(v) => update(i, { italic: v })} />
                </>
              )}
              {errors[i] && (
                <p role="alert" className="text-[11px] leading-snug text-danger">
                  {errors[i]}
                </p>
              )}
            </fieldset>
          ))
        )}
      </div>
      <div className="flex flex-col gap-2 border-t border-line p-2">
        {limit && (
          <p role="alert" className="text-[11px] leading-snug text-danger">
            {limit}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="h-7 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={!canAdd}
            data-tip={!entries || sending ? undefined : valid.length === 0 ? "Ningún archivo se puede añadir" : (limit ?? undefined)}
            className="h-7 rounded-md bg-accent px-3 text-[12px] font-medium text-white transition-colors duration-150 hover:bg-accent-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-accent motion-reduce:transition-none"
          >
            {sending ? "Añadiendo…" : addButtonLabel(valid.length)}
          </button>
        </div>
      </div>
    </form>
  );
}
