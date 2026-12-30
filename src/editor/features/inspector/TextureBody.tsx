import { maxTextureSize, TEXTURE_DEFAULTS } from "../../../core/model/paints.ts";
import { isSafeColor } from "../../../core/model/safe.ts";
import { TEXTURES, type NumValue, type TexturePaint, type ThemeModes } from "../../../core/model/types.ts";
import { textureCss } from "../../../core/render/paint.ts";
import { showError } from "../../services/net.ts";
import { ColorInput, NumberInput } from "../../ui/fields.tsx";
import { TEXTURE_LABELS, withTexture } from "./paintModel.ts";

const FIXED_COLOR = /^#[0-9a-f]{6}$/i;
const clamped = (v: NumValue | null, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v * 100) / 100)) : null;

/** Cuerpo del editor de una trama: qué trama, su color y sus medidas. Vaciar una medida vuelve a la de fábrica. */
export function TextureBody({ paint, modes, onChange }: { paint: TexturePaint; modes?: ThemeModes; onChange: (p: TexturePaint) => void }) {
  const base = TEXTURE_DEFAULTS[paint.texture];
  const grain = paint.texture === "grain";
  const turns = paint.texture === "lines" || paint.texture === "rays";
  const unit = paint.texture === "rays" ? "grados" : "px";
  const measure = (key: "size" | "weight", min: number) => (v: NumValue | null) => {
    if (v === null) return onChange({ ...paint, [key]: undefined });
    const n = clamped(v, min, key === "size" ? maxTextureSize(paint.texture) : 400);
    return n === null ? false : onChange({ ...paint, [key]: n });
  };
  return (
    <>
      <div role="radiogroup" aria-label="Trama" className="grid grid-cols-4 gap-1.5">
        {TEXTURES.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={t === paint.texture}
            aria-label={TEXTURE_LABELS[t]}
            data-tip={TEXTURE_LABELS[t]}
            onClick={() => { if (t !== paint.texture) onChange(withTexture(paint, t)); }}
            className={`h-10 rounded-md border bg-white transition-colors duration-150 motion-reduce:transition-none ${t === paint.texture ? "border-accent" : "border-line hover:border-muted"}`}
            // La muestra es más tupida que la trama real: a su paso normal no cabría ni una repetición.
            style={{ background: `${textureCss({ type: "texture", texture: t, size: SAMPLE_SIZE[t], opacity: 1 }, (c) => c)}, #ffffff` }}
          />
        ))}
      </div>
      <ColorInput
        value={paint.color ?? "#000000"}
        allowEmpty={false}
        modes={modes}
        onCommit={(v) => {
          const c = (v ?? "").trim();
          if (!c || c === paint.color) return;
          if (!isSafeColor(c) || /gradient\(/i.test(c)) return showError(`«${c}» no es un color válido: usa un hex (#FF7A45), rgb() o una $variable.`);
          if (grain && !FIXED_COLOR.test(c)) return showError("El grano solo admite un color #RRGGBB, sin variables.");
          onChange({ ...paint, color: c });
        }}
      />
      <NumberInput label={grain ? "Grano" : "Paso"} title={grain ? "Tamaño del grano" : `Distancia entre repeticiones (${unit})`} value={paint.size ?? base.size} min={1} max={maxTextureSize(paint.texture)} clearable onCommit={measure("size", 1)} />
      {!grain && paint.texture !== "checker" && (
        <NumberInput label="Grosor" title={paint.texture === "dots" ? "Diámetro del punto (px)" : `Grosor de la marca (${unit})`} value={paint.weight ?? base.weight} min={0.5} max={400} clearable onCommit={measure("weight", 0.5)} />
      )}
      {turns && (
        <NumberInput
          label="Ángulo"
          title={paint.texture === "lines" ? "Dirección en grados" : "Giro en grados"}
          value={paint.angle ?? (paint.texture === "lines" ? 45 : 0)}
          onCommit={(v) => {
            const n = clamped(v, -3600, 3600);
            return n === null ? false : onChange({ ...paint, angle: n });
          }}
        />
      )}
    </>
  );
}

const SAMPLE_SIZE = { grain: 1, dots: 8, grid: 10, lines: 7, checker: 8, rays: 30, rings: 8 } as const;
