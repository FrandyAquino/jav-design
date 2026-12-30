import { CircleDot, Grip, Image as ImageIcon, ImagePlus, MoveDownRight, RotateCw, Square, Upload, Waves } from "lucide-react";
import { lazy, Suspense, useRef, useState, type ClipboardEvent, type DragEvent, type ReactElement } from "react";
import { isCssGradient } from "../../../core/model/paints.ts";
import { isSafeColor, typedColor } from "../../../core/model/safe.ts";
import { paintPreviewCss } from "../../../core/render/paint.ts";
import { resolveValue } from "../../../core/render/resolve.ts";
import type { BlendMode, GradientPaint, ImageFit, ImagePaint, NumValue, Paint, ThemeModes } from "../../../core/model/types.ts";
import { showError } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { ColorInput, NumberInput, Segmented, SelectInput, useDraft } from "../../ui/fields.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { parseCssGradient } from "./gradientModel.ts";
import { BLEND_OPTIONS, convertPaint, DEFAULT_PAINT_COLOR, FIT_OPTIONS, IMAGE_ERRORS, imageError, imageMime, PAINT_TYPE_LABELS, type PaintType } from "./paintModel.ts";

/** Se descargan al abrir la primera capa de su tipo: no pesan en el arranque. */
const GradientEditor = lazy(() => import("./GradientEditor.tsx").then((m) => ({ default: m.GradientEditor })));
const TextureBody = lazy(() => import("./TextureBody.tsx").then((m) => ({ default: m.TextureBody })));
const ShaderBody = lazy(() => import("./ShaderBody.tsx"));

export type PaintChange = (p: Paint, opts?: { preview?: boolean }) => void;

const TYPE_ICONS: Record<PaintType, ReactElement> = {
  solid: <Square size={12} aria-hidden />,
  linear: <MoveDownRight size={12} aria-hidden />,
  radial: <CircleDot size={12} aria-hidden />,
  angular: <RotateCw size={12} aria-hidden />,
  texture: <Grip size={12} aria-hidden />,
  shader: <Waves size={12} aria-hidden />,
  image: <ImageIcon size={12} aria-hidden />,
};
const TYPE_OPTIONS = (Object.keys(PAINT_TYPE_LABELS) as PaintType[]).map((t) => ({ value: t, label: TYPE_ICONS[t], title: PAINT_TYPE_LABELS[t] }));
const FIT_SEGMENTS = FIT_OPTIONS.map((f) => ({ value: f.value, label: f.label, title: f.tip }));
const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif";

const inputClass =
  "h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] text-fg outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus motion-reduce:transition-none";

const pct = (o: number | undefined) => Math.round(Math.min(1, Math.max(0, o ?? 1)) * 100);
/** Opacidad (%) de un campo: se ajusta a 0–100; 100 se compacta fuera (D9). */
const withOpacity = (p: Paint, v: NumValue | null): Paint | null =>
  typeof v === "number" && Number.isFinite(v) ? ({ ...p, opacity: Math.round(Math.min(100, Math.max(0, v))) / 100 } as Paint) : null;

/** Opacidad, fusión y ojo de una capa (se conservan al pasar a imagen). */
const baseOf = (p: Paint | null) => (p ? { ...(p.opacity !== undefined && { opacity: p.opacity }), ...(p.blendMode && { blendMode: p.blendMode }), ...(p.visible !== undefined && { visible: p.visible }) } : {});

function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/**
 * Editor de una capa de relleno (spec 012 · B): diálogo anclado a la muestra de la fila con el tipo (sólido,
 * degradados, imagen), el cuerpo de cada tipo y el modo de fusión. Cada cambio llama a `onChange` con la capa
 * entera (FillSection la compacta y la envía en un lote «Relleno»); los arrastres del degradado llegan con
 * `preview: true`. Pasar a imagen no envía nada hasta que haya una imagen válida.
 *
 * `paint = null`: capa aún sin imagen (se muestra el cuerpo de imagen vacío). `otherImages`: imágenes que ya
 * tiene la capa sin contar esta (tope de 4). `trigger`: la muestra de la fila.
 */
export function PaintPopover({
  paint,
  index,
  modes,
  onChange,
  trigger,
  otherImages = 0,
}: {
  paint: Paint | null;
  index: number;
  modes?: ThemeModes;
  onChange: PaintChange;
  trigger: (open: boolean) => ReactElement<Record<string, unknown>>;
  otherImages?: number;
}) {
  return (
    <Popover role="dialog" label={`Relleno ${index + 1}`} align="left" className="w-[308px] max-w-[calc(100vw-16px)] p-0" trigger={trigger}>
      {() => <PaintBody key={index} paint={paint} modes={modes} onChange={onChange} otherImages={otherImages} />}
    </Popover>
  );
}

function PaintBody({ paint, modes, onChange, otherImages }: { paint: Paint | null; modes?: ThemeModes; onChange: PaintChange; otherImages: number }) {
  const doc = useEditor((s) => s.doc)!;
  // Pasar a «Imagen» desde otro tipo solo cambia la vista: no se envía nada hasta tener una imagen.
  const [pendingImage, setPendingImage] = useState(paint === null);
  const [pendingFit, setPendingFit] = useState<ImageFit>("cover");
  const [error, setError] = useState<string | null>(null);
  const showImage = pendingImage || paint?.type === "image";
  const type: PaintType = showImage ? "image" : (paint?.type ?? "solid");

  const onType = (t: PaintType) => {
    setError(null);
    if (t === "image") {
      setPendingImage(paint?.type !== "image");
      return;
    }
    setPendingImage(false);
    if (!paint) return onChange({ type: t, ...(t === "solid" ? { color: DEFAULT_PAINT_COLOR } : t === "texture" ? { texture: "dots" } : t === "shader" ? { shader: "mesh" } : { stops: [{ color: DEFAULT_PAINT_COLOR, position: 0 }, { color: "transparent", position: 1 }] }) } as Paint);
    const next = convertPaint(paint, t);
    if (next && next !== paint) onChange(next);
  };

  return (
    <div className="flex flex-col">
      <div className="border-b border-line p-2">
        <Segmented<PaintType> label="Tipo de relleno" value={type} options={TYPE_OPTIONS} onChange={onType} />
      </div>
      <div className="flex flex-col gap-2 p-2">
        {showImage ? (
          <ImageBody
            paint={paint?.type === "image" ? paint : null}
            fit={paint?.type === "image" ? (paint.fit ?? "cover") : pendingFit}
            otherImages={otherImages}
            error={error}
            setError={setError}
            onFit={(fit) => (paint?.type === "image" ? onChange({ ...paint, fit }) : setPendingFit(fit))}
            onImage={(src) => {
              setPendingImage(false);
              const prev = paint?.type === "image" ? paint : null;
              onChange({ ...baseOf(paint), ...prev, type: "image", src, fit: prev?.fit ?? pendingFit } as ImagePaint);
            }}
            modes={modes}
          />
        ) : paint?.type === "solid" && solidIsCss(doc, paint.color, modes) ? (
          <CssBody paint={paint} modes={modes} onChange={onChange} />
        ) : paint?.type === "solid" ? (
          <ColorInput
            value={paint.color}
            allowEmpty={false}
            modes={modes}
            onCommit={(v) => {
              const c = v ?? "";
              if (!c || c === paint.color) return;
              if (isSafeColor(c)) onChange({ ...paint, color: c });
              else showError(`«${c}» no es un color válido: usa un hex (#FF7A45), rgb() o una $variable.`);
            }}
          />
        ) : paint?.type === "texture" ? (
          <Suspense fallback={<div className="h-40" aria-busy="true" />}><TextureBody paint={paint} modes={modes} onChange={onChange} /></Suspense>
        ) : paint?.type === "shader" ? (
          <Suspense fallback={<div className="h-72" aria-busy="true" />}><ShaderBody paint={paint} onChange={onChange} /></Suspense>
        ) : paint ? (
          <Suspense fallback={<div className="h-40" aria-busy="true" />}><GradientEditor paint={paint as GradientPaint} modes={modes} onChange={(p, opts) => onChange(p, opts)} /></Suspense>
        ) : null}
        {paint && !(paint.type === "solid" && solidIsCss(doc, paint.color, modes)) && !(pendingImage && paint.type !== "image") && (
          <NumberInput
            label="Opacidad"
            title="Opacidad de la capa en %"
            percent
            value={pct(paint.opacity)}
            onCommit={(v) => {
              const next = withOpacity(paint, v);
              if (next) onChange(next);
            }}
          />
        )}
      </div>
      {paint && !(pendingImage && paint.type !== "image") && (
        <div className="border-t border-line p-2">
          <SelectInput<BlendMode>
            label="Modo de fusión"
            value={paint.blendMode ?? "normal"}
            options={[...BLEND_OPTIONS]}
            onChange={(blendMode) => onChange({ ...paint, blendMode })}
          />
        </div>
      )}
    </div>
  );
}

/** ¿Una sólida es un degradado escrito como CSS (directo o por su variable)? */
function solidIsCss(doc: Parameters<typeof resolveValue>[0], color: string, modes?: ThemeModes) {
  if (isCssGradient(color)) return true;
  if (!color.startsWith("$")) return false;
  const v = resolveValue(doc, color, modes);
  return typeof v === "string" && isCssGradient(v);
}

/** Degradado de la forma simple (`fill: "linear-gradient(…)"`): se edita como texto o se convierte en editable. */
function CssBody({ paint, modes, onChange }: { paint: Extract<Paint, { type: "solid" }>; modes?: ThemeModes; onChange: PaintChange }) {
  const doc = useEditor((s) => s.doc)!;
  const [invalid, setInvalid] = useState(false);
  const css = paint.color.startsWith("$") ? String(resolveValue(doc, paint.color, modes) ?? "") : paint.color;
  const parsed = parseCssGradient(css);
  const draft = useDraft(paint.color, (v) => {
    const c = typedColor(v);
    if (!c) return;
    if (!isSafeColor(c)) return setInvalid(true);
    setInvalid(false);
    onChange({ ...paint, color: c });
  });
  const blocked = parsed ? null : "No se puede convertir: edítalo como texto";
  return (
    <>
      <input
        aria-label="Degradado CSS"
        aria-invalid={invalid || undefined}
        spellCheck={false}
        className={`${inputClass} font-mono text-[11.5px] ${invalid ? "ring-2 ring-danger/60" : ""}`}
        {...draft}
        onChange={(e) => {
          setInvalid(false);
          draft.onChange(e);
        }}
      />
      {invalid && (
        <p role="alert" className="text-[11px] text-danger">
          No es un degradado válido. Escribe linear-, radial- o conic-gradient(…).
        </p>
      )}
      <p className="text-[11px] text-muted">Degradado escrito como CSS.</p>
      {paint.opacity !== undefined && paint.opacity < 1 && <p className="text-[11px] text-muted">La opacidad no se aplica a un degradado escrito como CSS.</p>}
      <button
        type="button"
        aria-disabled={blocked ? true : undefined}
        data-tip={blocked ?? undefined}
        onClick={() => {
          if (!parsed) return;
          const { visible, opacity, blendMode } = paint;
          onChange({ ...parsed, ...(visible !== undefined && { visible }), ...(opacity !== undefined && { opacity }), ...(blendMode && { blendMode }) });
        }}
        className={`flex h-7 items-center justify-center rounded-md bg-field px-2 text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${
          blocked ? "cursor-not-allowed opacity-50" : "hover:bg-panel-hi"
        }`}
      >
        Convertir en editable
      </button>
    </>
  );
}

function ImageBody({
  paint,
  fit,
  otherImages,
  error,
  setError,
  onFit,
  onImage,
  modes,
}: {
  paint: ImagePaint | null;
  fit: ImageFit;
  otherImages: number;
  error: string | null;
  setError: (e: string | null) => void;
  onFit: (f: ImageFit) => void;
  onImage: (src: string) => void;
  modes?: ThemeModes;
}) {
  const doc = useEditor((s) => s.doc)!;
  const fileInput = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const preview = paint ? paintPreviewCss(doc, { ...paint, fit, opacity: undefined, blendMode: undefined }, modes) : null;
  const url = paint && /^https?:\/\//i.test(paint.src) ? paint.src : "";

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const err = imageError({ bytes }, otherImages);
    const mime = imageMime(bytes);
    if (err || !mime) return setError(err ?? IMAGE_ERRORS.notImage);
    setError(null);
    onImage(bytesToDataUrl(bytes, mime));
  };

  const urlDraft = useDraft(url, (v) => {
    const u = v.trim();
    if (!u) return;
    const err = imageError({ url: u }, otherImages);
    if (err) return setError(err);
    setError(null);
    onImage(u);
  });

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setOver(false);
    void readFile(e.dataTransfer.files[0]);
  };
  const onPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    const file = e.clipboardData.files[0];
    if (!file) return;
    // No llega al pegar de capas del canvas (App.tsx escucha en window).
    e.preventDefault();
    e.stopPropagation();
    void readFile(file);
  };

  return (
    <div className="flex flex-col gap-2" onPaste={onPaste}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`grid h-[120px] w-full place-items-center overflow-hidden rounded-md ${preview ? "bg-checker" : "bg-field"} ${over ? "ring-2 ring-accent" : ""}`}
      >
        {preview ? (
          <div role="img" aria-label="Vista previa de la imagen" className="size-full" style={{ background: preview }} />
        ) : (
          <div className="flex flex-col items-center gap-1.5 px-3 text-center">
            <ImagePlus size={16} aria-hidden className="text-muted" />
            <span className="text-[11px] text-muted">Arrastra una imagen aquí</span>
          </div>
        )}
      </div>
      {error && (
        <p role="alert" className="text-[11px] text-danger">
          {error}
        </p>
      )}
      <button
        type="button"
        onClick={() => fileInput.current?.click()}
        className="flex h-7 items-center justify-center gap-1.5 rounded-md bg-field px-2 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none"
      >
        <Upload size={13} aria-hidden /> Elegir imagen…
      </button>
      <input
        ref={fileInput}
        type="file"
        accept={ACCEPT}
        tabIndex={-1}
        aria-hidden
        className="sr-only"
        onChange={(e) => {
          void readFile(e.target.files?.[0]);
          e.target.value = "";
        }}
      />
      <input aria-label="Dirección de la imagen" placeholder="https://…" spellCheck={false} className={`${inputClass} font-mono text-[11.5px]`} {...urlDraft} />
      <Segmented<ImageFit> label="Ajuste de la imagen" value={fit} options={FIT_SEGMENTS} onChange={onFit} />
    </div>
  );
}
