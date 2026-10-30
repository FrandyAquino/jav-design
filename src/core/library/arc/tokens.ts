import type { ThemeAxis, Variable } from "../../model/types.ts";
import { MODE_THEMES } from "../starter.ts";

/**
 * Tokens de Arc (uiarc.dev, `foundation.css`) pasados de oklch a hex. Los `color-mix()` de los componentes
 * van precalculados como variables propias (`arc.success-subtle`, `arc.accent-tint`…). Todo lleva el prefijo
 * `arc.` para no chocar con shadcn, que usa los mismos nombres (`accent`, `border`) con otro significado.
 */

/** Los 8 acentos de Arc (`data-accent`). Junto con Claro/Oscuro deciden los colores de marca y de los controles. */
export const ARC_ACCENT_AXIS: ThemeAxis = {
  id: "acento",
  name: "Acento",
  modes: [{ id: "neutro", name: "Neutro" }, { id: "violeta", name: "Violeta" }, { id: "azul", name: "Azul" }, { id: "verde", name: "Verde" }, { id: "ambar", name: "Ámbar" }, { id: "naranja", name: "Naranja" }, { id: "coral", name: "Coral" }, { id: "rosa", name: "Rosa" }],
};

export const ARC_THEMES: ThemeAxis[] = [...MODE_THEMES, ARC_ACCENT_AXIS];

const mode = (claro: string, oscuro: string): Variable => ({ type: "color", value: claro, axis: "modo", values: { oscuro } });
const accent = (values: string[]): Variable => ({
  type: "color",
  value: values[0],
  axis: "acento",
  values: Object.fromEntries(ARC_ACCENT_AXIS.modes.slice(1).map((m, i) => [m.id, values[i + 1]])),
});

/**
 * Color que depende del modo y del acento: `arc.<nombre>` es un alias de `arc.claro.<nombre>` o de
 * `arc.oscuro.<nombre>`, y cada uno de esos varía por acento.
 */
function byModeAndAccent(name: string, claro: string[], oscuro: string[]): Record<string, Variable> {
  return {
    [`arc.${name}`]: { type: "color", value: `$arc.claro.${name}`, axis: "modo", values: { oscuro: `$arc.oscuro.${name}` } },
    [`arc.claro.${name}`]: accent(claro),
    [`arc.oscuro.${name}`]: accent(oscuro),
  };
}

export const ARC_VARIABLES: Record<string, Variable> = {
  "arc.background": mode("#FFFFFF", "#141414"),
  "arc.surface": mode("#FFFFFF", "#191919"),
  "arc.surface-raised": mode("#FFFFFF", "#1F1F1F"),
  "arc.surface-muted": mode("#F8F8F8", "#242424"),
  "arc.foreground": mode("#0B0B0B", "#F2F2F2"),
  "arc.text-secondary": mode("#585858", "#B4B4B4"),
  "arc.text-muted": mode("#7D7D7D", "#8C8C8C"),
  "arc.border": mode("#E9E9E9", "#2B2B2B"),
  "arc.border-subtle": mode("#F3F3F3", "#222222"),
  "arc.border-strong": mode("#C4C4C4", "#484848"),
  "arc.success": mode("#007B12", "#4CD676"),
  "arc.warning": mode("#B66400", "#FFB90E"),
  "arc.danger": mode("#CD1526", "#FF736D"),
  "arc.control-track": mode("#DCDCDC", "#353535"),
  "arc.control-track-hover": mode("#D1D1D1", "#404040"),
  "arc.control-thumb": mode("#FFFFFF", "#F5F5F5"),
  "arc.shadow.resting": mode("rgba(0,0,0,0.035)", "rgba(0,0,0,0.18)"),
  "arc.shadow.raised": mode("rgba(0,0,0,0.065)", "rgba(0,0,0,0.22)"),
  "arc.shadow.raised-2": mode("rgba(0,0,0,0.035)", "rgba(0,0,0,0)"),
  "arc.shadow.floating": mode("rgba(0,0,0,0.105)", "rgba(0,0,0,0.34)"),
  "arc.shadow.floating-2": mode("rgba(0,0,0,0.045)", "rgba(0,0,0,0)"),
  "arc.shadow.thumb": mode("rgba(0,0,0,0.14)", "rgba(0,0,0,0.35)"),
  "arc.shadow.thumb-2": mode("rgba(0,0,0,0.06)", "rgba(0,0,0,0.2)"),
  "arc.success-subtle": mode("#E6F2E8", "#212922"),
  "arc.success-border": mode("#B0CFB5", "#39523E"),
  "arc.warning-subtle": mode("#F8EEE2", "#2E291F"),
  "arc.warning-border": mode("#DDC6A8", "#5F4F34"),
  "arc.danger-subtle": mode("#FEEBE9", "#302321"),
  "arc.danger-border": mode("#EABBB6", "#64403D"),
  "arc.inverse-border": mode("#2E2E2E", "#C4C4C4"),
  "arc.track": mode("#EBEBEB", "#262626"),
  "arc.code.string": mode("#006B2D", "#64CF80"),
  "arc.code.number": mode("#9D4700", "#F2AF48"),
  "arc.code.keyword": mode("#584CAD", "#AEA7FF"),
  "arc.code.type": mode("#006292", "#4FC9FE"),
  "arc.code.function": mode("#852E2C", "#FF9B93"),
  "arc.code.property": mode("#704B00", "#DEB459"),
  "arc.gradient-from": mode("#E2D8F8", "#463C59"),
  "arc.gradient-to": mode("#FADFC6", "#5A422F"),
  "arc.gradient-foreground": mode("#1B1A1F", "#F2F1F5"),
  "arc.gradient-soft-from": mode("#F8F5FF", "#1F1C25"),
  "arc.gradient-soft-to": mode("#FFF7EE", "#241E18"),
  ...byModeAndAccent("accent", ["#353535", "#7747FF", "#0562EF", "#0DB879", "#F3AD20", "#F48120", "#F15F55", "#ED4E9D"], ["#BEBEBE", "#A78BFF", "#6BA3FF", "#53DCA6", "#FFCB62", "#FFAD5E", "#FF9386", "#FF8BC5"]),
  ...byModeAndAccent("accent-strong", ["#1F1F1F", "#5528CE", "#074DB7", "#087C54", "#9C6300", "#AA4700", "#B92C27", "#AE2570"], ["#E1E1E1", "#C7B7FF", "#A4C7FF", "#93EFD0", "#FFE0A1", "#FFD0A0", "#FFC1BA", "#FFC0DF"]),
  ...byModeAndAccent("accent-subtle", ["rgba(53,53,53,0.1)", "rgba(119,71,255,0.13)", "rgba(5,98,239,0.12)", "rgba(13,184,121,0.13)", "rgba(243,173,32,0.16)", "rgba(244,129,32,0.13)", "rgba(241,95,85,0.14)", "rgba(237,78,157,0.14)"], ["rgba(190,190,190,0.13)", "rgba(119,71,255,0.22)", "rgba(5,98,239,0.22)", "rgba(13,184,121,0.2)", "rgba(243,173,32,0.2)", "rgba(244,129,32,0.2)", "rgba(241,95,85,0.2)", "rgba(237,78,157,0.2)"]),
  ...byModeAndAccent("accent-foreground", ["#FFFFFF", "#FFFFFF", "#FFFFFF", "#102016", "#20190D", "#17130F", "#21110F", "#250F1B"], ["#141414", "#141414", "#141414", "#102016", "#20190D", "#17130F", "#21110F", "#250F1B"]),
  ...byModeAndAccent("accent-tint", ["#E6E6E6", "#EDEDFF", "#E5EFFF", "#EBF8F0", "#FEF6EB", "#FFF2E9", "#FFEEEC", "#FFEDF4"], ["#292929", "#26252F", "#22272F", "#222B27", "#2E2A22", "#2F2822", "#2F2524", "#2F2529"]),
  ...byModeAndAccent("accent-tint-border", ["#989898", "#B3ADF8", "#92B5F1", "#A4D6BA", "#EFD1A5", "#F2C0A0", "#F3B3AB", "#F2ADC9"], ["#646464", "#5B527E", "#465B7E", "#43705C", "#7D6A46", "#7D5F43", "#7E5550", "#7E5367"]),
  ...byModeAndAccent("info-border", ["#BABABA", "#C9C7F3", "#B7CCEF", "#C2DECE", "#EDDCC3", "#EFD2C0", "#F0CBC6", "#F0C7D7"], ["#4B4B4B", "#464259", "#3B4659", "#3A5146", "#584E3B", "#59483A", "#5A4340", "#5A424C"]),
  ...byModeAndAccent("control-on", ["#1D1D1D", "#7747FF", "#0562EF", "#10A870", "#EDA11A", "#F07818", "#EC564B", "#E64494"], ["#E8E8E8", "#8A66FF", "#3B82F6", "#1FAE78", "#E8A52A", "#EF873A", "#EC6A60", "#E457A0"]),
  ...byModeAndAccent("control-on-tint", ["#F2F2F2", "#F7F7FF", "#F3F8FF", "#F5FBF8", "#FEFAF6", "#FFF9F5", "#FFF7F6", "#FFF6F9"], ["#222222", "#1E1D23", "#1C1E23", "#1C201E", "#221F1C", "#221E1C", "#231D1D", "#221D1F"]),
  ...byModeAndAccent("control-thumb-on", ["#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF"], ["#141414", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF"]),
  ...byModeAndAccent("control-glyph", ["#FFFFFF", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#2A1C03", "#FFFFFF", "#FFFFFF", "#FFFFFF"], ["#141414", "#FFFFFF", "#FFFFFF", "#FFFFFF", "#241803", "#FFFFFF", "#FFFFFF", "#FFFFFF"]),
  ...byModeAndAccent("control-fill", ["#1D1D1D", "#7747FF", "#0562EF", "#10A870", "#EDA11A", "#F07818", "#EC564B", "#E64494"], ["#868686", "#8A66FF", "#3B82F6", "#1FAE78", "#E8A52A", "#EF873A", "#EC6A60", "#E457A0"]),
  ...byModeAndAccent("meter-2", ["#7B7B7B", "#A396FF", "#70A3FA", "#88D4AB", "#F9CD8A", "#FCB384", "#FDA095", "#FB97C1"], ["#797979", "#6C5D9F", "#4B6B9F", "#428B6C", "#9F8148", "#9F7145", "#A0625A", "#A05D7E"]),
  ...byModeAndAccent("meter-3", ["#B0B0B0", "#C7C3FF", "#ABCAFF", "#BCE6CE", "#FCE3BC", "#FFD3B8", "#FFC8C1", "#FFC4DB"], ["#4E4E4E", "#474063", "#364763", "#335847", "#635335", "#634A33", "#64423E", "#644051"]),
  ...byModeAndAccent("meter-4", ["#CECECE", "#DCDBFF", "#CBDFFF", "#D6F0E1", "#FDEED7", "#FFE4D4", "#FFDED9", "#FFDBE9"], ["#393939", "#343145", "#2A3545", "#2A3F35", "#443C2B", "#45362A", "#45322F", "#46313A"]),
  // Series de gráficas (`--series-1…4` de foundation.css).
  "arc.series-1": mode("#1F7DCF", "#55ADFF"),
  "arc.series-2": mode("#7128A5", "#9C37BE"),
  "arc.series-3": mode("#E58F00", "#E66E00"),
  "arc.series-4": mode("#009E84", "#00A861"),
  "arc.font.display": { type: "string", value: "Geist" },
  "arc.font.body": { type: "string", value: "Inter" },
  "arc.font.mono": { type: "string", value: "Geist Mono" },
  "arc.radius.control": { type: "number", value: 18 },
  "arc.radius.panel": { type: "number", value: 26 },
  "arc.radius.surface": { type: "number", value: 34 },
  "arc.radius.pill": { type: "number", value: 9999 },
  "arc.space.1": { type: "number", value: 4 },
  "arc.space.2": { type: "number", value: 8 },
  "arc.space.3": { type: "number", value: 12 },
  "arc.space.4": { type: "number", value: 16 },
  "arc.space.5": { type: "number", value: 20 },
  "arc.space.6": { type: "number", value: 24 },
  "arc.space.8": { type: "number", value: 32 },
  "arc.space.10": { type: "number", value: 40 },
  "arc.space.12": { type: "number", value: 48 },
  "arc.space.16": { type: "number", value: 64 },
  "arc.text.size.xs": { type: "number", value: 12 },
  "arc.text.size.sm": { type: "number", value: 14 },
  "arc.text.size.base": { type: "number", value: 16 },
  "arc.text.size.lg": { type: "number", value: 18 },
  "arc.text.size.xl": { type: "number", value: 22 },
  "arc.text.size.2xl": { type: "number", value: 28 },
  "arc.text.size.3xl": { type: "number", value: 36 },
  "arc.text.size.4xl": { type: "number", value: 52 },
  "arc.text.size.5xl": { type: "number", value: 72 },
  "arc.text.weight.regular": { type: "number", value: 400 },
  "arc.text.weight.medium": { type: "number", value: 500 },
  "arc.text.leading.display": { type: "number", value: 1.1 },
  "arc.text.leading.body": { type: "number", value: 1.4 },
  // `--tracking-body` (-0.01em) y `--tracking-display` (-0.03em) en px, a 14px y a 36px.
  "arc.text.tracking.body": { type: "number", value: -0.14 },
  "arc.text.tracking.display": { type: "number", value: -1.08 },
};
