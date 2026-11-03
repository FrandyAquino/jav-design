import type { JavNode } from "../../../model/types.ts";
import type { Kit } from "../../kits.ts";
import { MODE_THEMES } from "../../starter.ts";
import { col, kitFrame, row, section } from "../parts.ts";
import { BADGE, BUTTON_SET, CHECK_SET, CHIP_SET, EMPTY_STATE, FIELD, GREETING, HABIT_CARD, ICONS, PROGRESS, SECTION_HEADING, STEP_SET, TAB_BAR } from "./components.ts";
import { bh, BROTE_VARIABLES, BROTE_VARS } from "./tokens.ts";

/** Brote (spec 033 · D13): kit amable para móvil con iconos Lucide. */

const V = BROTE_VARS;
const wrapRow = (id: string, children: JavNode[]) => row(id, children, 16, { width: "fill", wrap: true, align: "start" });

const KIT: JavNode = kitFrame(
  "br-kit",
  "Brote",
  720,
  [
    section("br-kit-heading", "Encabezado de sección", [SECTION_HEADING], V),
    section("br-kit-icons", "Iconos (Lucide)", [wrapRow("br-kit-icons-row", ICONS)], V),
    section("br-kit-buttons", "Botón", [BUTTON_SET], V),
    section("br-kit-chips", "Chip y Casilla", [wrapRow("br-kit-chips-row", [{ ...CHIP_SET, width: "hug" }, { ...CHECK_SET, width: "hug" }])], V),
    section("br-kit-steps", "Paso", [STEP_SET], V),
    section("br-kit-cards", "Tarjeta de hábito, Insignia y Progreso", [HABIT_CARD, BADGE, PROGRESS], V),
    section("br-kit-forms", "Campo y Saludo", [FIELD, GREETING], V),
    section("br-kit-empty", "Estado vacío", [EMPTY_STATE], V),
    section("br-kit-nav", "Barra inferior", [TAB_BAR], V),
  ],
  V,
);

const inst = (id: string, ref: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra });

const DEMO: JavNode = {
  id: "br-demo",
  type: "frame",
  name: "Brote · Tu día",
  x: 840,
  y: 0,
  width: 390,
  height: 844,
  layout: "vertical",
  fill: "$br.bg",
  radius: 32,
  clip: true,
  children: [
    col(
      "br-demo-body",
      [
        inst("br-demo-greeting", "br-greeting", { name: "Saludo" }),
        inst("br-demo-progress", "br-progress", { name: "Progreso", width: "fill" }),
        row(
          "br-demo-chips",
          [
            inst("br-demo-chip-morning", "br-chip-si", { name: "Mañana" }),
            inst("br-demo-chip-afternoon", "br-chip-no", { name: "Tarde", propValues: { texto: "Tarde" } }),
            inst("br-demo-chip-night", "br-chip-no", { name: "Noche", propValues: { texto: "Noche" } }),
          ],
          8,
          { name: "Filtros" },
        ),
        bh("br-demo-habits-title", "Tus hábitos", "$br.text.size.h3", { name: "Tus hábitos" }),
        col(
          "br-demo-habits",
          [
            inst("br-demo-habit-walk", "br-habit-card", { name: "Caminar", width: "fill" }),
            inst("br-demo-habit-read", "br-habit-card", { name: "Leer", width: "fill", propValues: { titulo: "Leer 10 páginas", racha: "2 días", mostrarInsignia: false } }),
            inst("br-demo-habit-breathe", "br-habit-card", { name: "Respirar", width: "fill", propValues: { titulo: "Respirar 3 min", racha: "¡Llevas 12 días!" } }),
          ],
          12,
          { name: "Hábitos", width: "fill" },
        ),
        col(
          "br-demo-checks",
          [
            inst("br-demo-check-water", "br-check-si", { name: "Beber agua" }),
            inst("br-demo-check-stretch", "br-check-no", { name: "Estirar", propValues: { etiqueta: "Estirar 5 min" } }),
          ],
          0,
          { name: "Casillas", width: "fill" },
        ),
        inst("br-demo-add", "br-button-primario-lg", { name: "Añadir hábito", width: "fill", propValues: { etiqueta: "Añadir hábito", icono: "br-icon-sparkles" } }),
      ],
      16,
      { name: "Contenido", width: "fill", height: "fill", padding: [24, 24, 16, 24], clip: true },
    ),
    inst("br-demo-tabbar", "br-tabbar", { name: "Barra inferior", width: "fill" }),
  ],
};

export const BROTE_KIT: Kit = {
  id: "brote",
  name: "Brote",
  description:
    "Brote: amable y redondeado, para móvil. Bricolage Grotesque y Figtree, verde bosque y melocotón sobre crema, radios grandes y objetivos de 44 px. Botón, Chip, Casilla y Paso con variantes y propiedades; Tarjeta de hábito, Progreso, Campo, Saludo, Insignia, Estado vacío y Barra inferior. Iconos Lucide. Con una pantalla de ejemplo.",
  variables: BROTE_VARIABLES,
  themes: MODE_THEMES,
  kit: KIT,
  demo: DEMO,
};
