import { Dices, Minus, Plus } from "lucide-react";
import { effectiveColors, MAX_SHADER_SEED, maxColorsOf, MIN_SHADER_COLORS, SHADER_DEFAULTS } from "../../../core/model/shaders.ts";
import { SHADERS, type NumValue, type Shader, type ShaderPaint } from "../../../core/model/types.ts";
import { shaderCss } from "../../../core/render/shader.ts";
import { showError } from "../../services/net.ts";
import { ColorInput, NumberInput } from "../../ui/fields.tsx";
import { SHADER_LABELS } from "./paintModel.ts";

const HEX6 = /^#[0-9a-f]{6}$/i;
const within = (v: NumValue | null, min: number, max: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v * 100) / 100)) : null;
const iconButton = "grid size-7 shrink-0 place-items-center rounded-md bg-field text-muted-hi transition-colors duration-150 hover:bg-panel-hi hover:text-fg motion-reduce:transition-none";

/** Cuerpo del editor de un sombreador: cuál, su paleta y sus ajustes. «Otra variante» solo cambia la semilla. */
export default function ShaderBody({ paint, onChange }: { paint: ShaderPaint; onChange: (p: ShaderPaint) => void }) {
  const colors = effectiveColors(paint.shader, paint.colors ?? SHADER_DEFAULTS[paint.shader]);
  const choose = (shader: Shader) => { if (shader !== paint.shader) onChange({ ...paint, shader }); };
  const setColors = (next: string[]) => onChange({ ...paint, colors: next });
  const setNumber = (key: "scale" | "intensity" | "angle", min: number, max: number, by = 1) => (v: NumValue | null) => {
    if (v === null) return onChange({ ...paint, [key]: undefined });
    const n = within(v, min, max);
    return n === null ? false : onChange({ ...paint, [key]: Math.round((n / by) * 1000) / 1000 });
  };
  return (
    <>
      <div role="radiogroup" aria-label="Sombreador" className="grid grid-cols-4 gap-1.5" onKeyDown={(e) => {
        // Una sola parada de Tab; las flechas (también por filas), Inicio y Fin eligen.
        const at = SHADERS.indexOf(paint.shader), last = SHADERS.length - 1;
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 4, ArrowUp: -4 }[e.key];
        const next = e.key === "Home" ? 0 : e.key === "End" ? last : step === undefined ? -1 : (at + step + SHADERS.length) % SHADERS.length;
        if (next < 0) return;
        e.preventDefault();
        choose(SHADERS[next]!);
        (e.currentTarget.children[next] as HTMLElement).focus();
      }}>
        {SHADERS.map((shader) => (
          <button
            key={shader}
            type="button"
            role="radio"
            aria-checked={shader === paint.shader}
            aria-label={SHADER_LABELS[shader]}
            data-tip={SHADER_LABELS[shader]}
            tabIndex={shader === paint.shader ? 0 : -1}
            onClick={() => choose(shader)}
            className={`h-11 rounded-md border transition-colors duration-150 motion-reduce:transition-none ${shader === paint.shader ? "border-accent" : "border-line hover:border-muted"}`}
            style={{ background: shaderCss({ type: "shader", shader, scale: 1.6, ...(paint.colors && { colors: paint.colors }) }) ?? undefined }}
          />
        ))}
      </div>
      <div className="flex flex-col gap-1.5" role="group" aria-label="Colores del sombreador">
        {colors.map((color, i) => (
          <div key={i} className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              <ColorInput
                value={color}
                allowEmpty={false}
                binding={`${paint.shader}:${i}`}
                onCommit={(v) => {
                  if (!v || v === color) return;
                  if (!HEX6.test(v)) return showError("Un sombreador solo admite colores #RRGGBB, sin variables ni transparencia.");
                  setColors(colors.map((c, j) => (j === i ? v : c)));
                }}
              />
            </div>
            {colors.length > MIN_SHADER_COLORS && (
              <button type="button" aria-label={`Quitar color ${i + 1}`} className={iconButton} onClick={() => setColors(colors.filter((_, j) => j !== i))}>
                <Minus size={12} aria-hidden />
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="flex gap-1.5">
        {colors.length < maxColorsOf(paint.shader) && (
          <button type="button" className="flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md bg-field px-2 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none" onClick={() => setColors([...colors, colors.at(-1)!])}>
            <Plus size={12} aria-hidden /> Color
          </button>
        )}
        <button type="button" className="flex h-7 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md bg-field px-2 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none" onClick={() => onChange({ ...paint, seed: Math.floor(Math.random() * (MAX_SHADER_SEED + 1)) })}>
          <Dices size={13} aria-hidden /> Otra variante
        </button>
      </div>
      <NumberInput label="Escala" title="Tamaño del dibujo en %" percent value={Math.round((paint.scale ?? 1) * 100)} min={25} max={400} clearable onCommit={setNumber("scale", 25, 400, 100)} />
      <NumberInput label="Fuerza" title="Contraste, deformación o número de líneas en %" percent value={Math.round((paint.intensity ?? 0.5) * 100)} min={0} max={100} clearable onCommit={setNumber("intensity", 0, 100, 100)} />
      <NumberInput label="Ángulo" title="Giro en grados" value={paint.angle ?? (paint.shader === "halftone" ? 45 : 0)} min={-360} max={360} clearable onCommit={setNumber("angle", -360, 360)} />
    </>
  );
}
