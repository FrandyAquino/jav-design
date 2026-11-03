import type { IconGlyph as IconGlyphData } from "../../core/render/iconSets.ts";

/**
 * Pinta un glifo de icono de cualquier familia (spec 033 · D8): un `<svg>` con un `<path>` por subtrayecto.
 * Lucide va en trazo de 2 (como lucide-react); Material y Phosphor, en relleno. El color es `currentColor`.
 */
export function IconGlyph({ glyph, size = "100%", className }: { glyph: IconGlyphData; size?: number | string; className?: string }) {
  const stroke = glyph.mode === "stroke";
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={glyph.viewBox}
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      fill={stroke ? "none" : "currentColor"}
      stroke={stroke ? "currentColor" : undefined}
      strokeWidth={stroke ? 2 : undefined}
      strokeLinecap={stroke ? "round" : undefined}
      strokeLinejoin={stroke ? "round" : undefined}
    >
      {glyph.paths.map((d, i) => (
        <path key={i} d={d} />
      ))}
    </svg>
  );
}
