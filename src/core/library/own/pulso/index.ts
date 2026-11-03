import type { JavNode } from "../../../model/types.ts";
import type { Kit } from "../../kits.ts";
import { MODE_THEMES } from "../../starter.ts";
import { col, kitFrame, row, section } from "../parts.ts";
import {
  BUTTON_SET,
  ICONS,
  KBD,
  LOG_LINE,
  METRIC,
  NAV_ITEM_SET,
  SEARCH,
  SECTION_HEADING,
  SERVICE_ROW,
  STATUS_SET,
  SWITCH_SET,
  TAB_SET,
  TABLE_HEAD,
  TOAST,
} from "./components.ts";
import { DEMO } from "./demo.ts";
import { PULSO_VARIABLES, PULSO_VARS } from "./tokens.ts";

/** Pulso (spec 033 · D13): kit técnico y denso para paneles de operaciones, con iconos Material Symbols. */

const V = PULSO_VARS;
const wrapRow = (id: string, children: JavNode[], gap = 16) => row(id, children, gap, { width: "fill", wrap: true, align: "start" });
const hug = (n: JavNode): JavNode => ({ ...n, width: "hug" });

const KIT: JavNode = kitFrame(
  "pu-kit",
  "Pulso",
  760,
  [
    section("pu-kit-heading", "Encabezado de sección", [SECTION_HEADING], V),
    section("pu-kit-icons", "Iconos (Material Symbols)", [wrapRow("pu-kit-icons-row", ICONS, 12)], V),
    section("pu-kit-buttons", "Botón", [BUTTON_SET], V),
    section("pu-kit-states", "Estado, Interruptor y Tecla", [wrapRow("pu-kit-states-row", [hug(STATUS_SET), hug(SWITCH_SET), KBD], 24)], V),
    section("pu-kit-nav", "Pestaña y Elemento lateral", [wrapRow("pu-kit-nav-row", [hug(TAB_SET), hug(NAV_ITEM_SET)], 24)], V),
    section("pu-kit-data", "Métrica y Campo de búsqueda", [wrapRow("pu-kit-data-row", [METRIC, SEARCH])], V),
    section("pu-kit-table", "Cabecera de tabla y Fila de servicio", [col("pu-kit-table-stack", [TABLE_HEAD, SERVICE_ROW], 0, { name: "Tabla" })], V),
    section("pu-kit-feedback", "Línea de registro y Toast", [LOG_LINE, TOAST], V),
  ],
  V,
);

export const PULSO_KIT: Kit = {
  id: "pulso",
  name: "Pulso",
  description:
    "Pulso: técnico y denso. Space Grotesk y JetBrains Mono, grafito y lima, radios de 2–6 px y controles de 28 px. Botón, Estado, Interruptor, Pestaña y Elemento lateral con variantes y propiedades; Métrica, búsqueda, tabla, registro, tecla y toast. Iconos Material Symbols. Con un panel de despliegues de ejemplo.",
  variables: PULSO_VARIABLES,
  themes: MODE_THEMES,
  kit: KIT,
  demo: DEMO,
};
