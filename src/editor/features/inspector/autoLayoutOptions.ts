import type { Align, Justify, Layout } from "../../../core/model/types.ts";

// Opciones de «Alinear» y «Justificar» del auto layout (spec 015 · D5).

// «Justificar: …» completo en el menú, el tooltip y el nombre accesible. En el disparador (caja de 143 px a 320, Pen ha4WG)
// solo se abrevia lo que no cabe: «inicio» y «final» van enteros, como el diseño.
export const JUSTIFY_OPTIONS: readonly { value: Justify; label: string; short?: string }[] = [
  { value: "start", label: "Justificar: inicio" },
  { value: "center", label: "Justificar: centro", short: "Justif.: centro" },
  { value: "end", label: "Justificar: final" },
  { value: "between", label: "Justificar: separar", short: "Justif.: separar" },
  { value: "around", label: "Justificar: alrededor", short: "Justif.: alrededor" },
];

const ALIGN_BASE: readonly { value: Align; label: string }[] = [
  { value: "start", label: "Alinear: inicio" },
  { value: "center", label: "Alinear: centro" },
  { value: "end", label: "Alinear: final" },
  { value: "stretch", label: "Alinear: estirar" },
];
const BASELINE = { value: "baseline", label: "Alinear: línea base" } as const;

/**
 * «Alinear: línea base» solo en horizontal: en vertical CSS la trata como inicio. Si el valor actual ya es `baseline`
 * (lo escribió un agente) se mantiene para que el disparador muestre su texto.
 */
export function alignOptions(layout: Layout, current: Align | undefined): readonly { value: Align; label: string }[] {
  return layout === "horizontal" || current === "baseline" ? [...ALIGN_BASE, BASELINE] : ALIGN_BASE;
}
