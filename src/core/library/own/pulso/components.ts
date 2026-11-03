import type { ComponentPropDef, JavNode } from "../../../model/types.ts";
import { col, iconComponent, row, variant, variantSet } from "../parts.ts";
import { caps, mt, TOAST_SHADOW, ut } from "./tokens.ts";

/** Componentes de Pulso (spec 033 · D13 · inventario 1–10). Iconos Material Symbols (snake_case). */

// ── 2 · Iconos (componentes para los intercambios) ──────────────────────
export const PULSO_ICONS: [id: string, name: string, icon: string][] = [
  ["pu-icon-rocket", "Pulso/Icono/Desplegar", "rocket_launch"],
  ["pu-icon-play", "Pulso/Icono/Ejecutar", "play_arrow"],
  ["pu-icon-undo", "Pulso/Icono/Revertir", "undo"],
  ["pu-icon-search", "Pulso/Icono/Buscar", "search"],
  ["pu-icon-more", "Pulso/Icono/Más", "more_horiz"],
  ["pu-icon-terminal", "Pulso/Icono/Terminal", "terminal"],
  ["pu-icon-chart", "Pulso/Icono/Métricas", "monitoring"],
  ["pu-icon-server", "Pulso/Icono/Servidor", "dns"],
  ["pu-icon-check", "Pulso/Icono/Correcto", "check_circle"],
];
export const ICONS: JavNode[] = PULSO_ICONS.map(([id, name, icon]) => iconComponent(id, name, icon, "material", 18, "$pu.fg"));

/** Icono suelto (no intercambiable) de Material: admite color propio. */
export const glyph = (id: string, icon: string, size: number, color: string): JavNode => ({
  id,
  type: "icon",
  name: "Icono",
  icon,
  iconSet: "material",
  width: size,
  height: size,
  color,
});

/** Instancia de un componente de icono a otro tamaño; `color` cambia el del glifo con un override. */
export const iconUse = (id: string, ref: string, size: number, color?: string): JavNode => ({
  id,
  type: "instance",
  name: "Icono",
  ref,
  width: size,
  height: size,
  ...(color ? { overrides: { [`${ref}-glyph`]: { color } } } : {}),
});

// ── 1 · Pulso/Botón ─────────────────────────────────────────────────────
const BUTTON_PROPS: ComponentPropDef[] = [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Desplegar" },
  { id: "conIcono", name: "Con icono", type: "boolean", default: true },
  { id: "icono", name: "Icono", type: "swap", default: "pu-icon-rocket", preferred: ["pu-icon-rocket", "pu-icon-play", "pu-icon-undo"] },
];
/**
 * Icono a la izquierda y etiqueta. En el sólido el icono va en una pastilla `surface` (el intercambiable pinta en
 * `fg` y no admite color propio · 031 D3); en contorno y fantasma va suelto sobre su fondo claro.
 */
const BUTTON_TONES = {
  solido: { fill: "$pu.accent", label: "$pu.on-accent", tile: true },
  contorno: { fill: "$pu.surface", label: "$pu.fg", tile: false },
  fantasma: { label: "$pu.fg", tile: false },
} as const;
const BUTTON_SIZES = {
  sm: { h: 24, pad: 8, holder: 16, icon: 12, plain: 14, text: "$pu.text.size.sm" },
  md: { h: 28, pad: 10, holder: 20, icon: 14, plain: 16, text: "$pu.text.size.body" },
} as const;
type ButtonTone = keyof typeof BUTTON_TONES;
type ButtonSize = keyof typeof BUTTON_SIZES;

function button(tone: ButtonTone, size: ButtonSize): JavNode {
  const id = `pu-button-${tone}-${size}`;
  const t = BUTTON_TONES[tone];
  const s = BUTTON_SIZES[size];
  const icon = t.tile ? s.icon : s.plain;
  return variant(id, `Pulso/Botón ${tone} ${size}`, { variante: tone, tamano: size }, {
    type: "frame",
    width: "hug",
    height: s.h,
    layout: "horizontal",
    align: "center",
    gap: 6,
    padding: t.tile ? [0, s.pad, 0, (s.h - s.holder) / 2] : [0, s.pad],
    radius: "$pu.radius.sm",
    ...("fill" in t ? { fill: t.fill } : {}),
    ...(tone === "contorno" ? { stroke: { color: "$pu.line", width: 1 } } : {}),
    children: [
      row(
        `${id}-holder`,
        [{ id: `${id}-icon`, type: "instance", name: "Icono", ref: "pu-icon-rocket", width: icon, height: icon, bind: { ref: "icono" } }],
        0,
        {
          name: "Icono",
          width: t.tile ? s.holder : icon,
          height: t.tile ? s.holder : icon,
          justify: "center",
          ...(t.tile ? { fill: "$pu.surface", radius: "$pu.radius.xs" } : {}),
          bind: { visible: "conIcono" },
        },
      ),
      ut(`${id}-label`, "Desplegar", { name: "Etiqueta", fontSize: s.text, fontWeight: 500, lineHeight: 1, color: t.label, bind: { text: "etiqueta" } }),
    ],
  });
}
const TONES: ButtonTone[] = ["solido", "contorno", "fantasma"];
const SIZES: ButtonSize[] = ["sm", "md"];
export const BUTTON_SET: JavNode = variantSet(
  "pu-button-set",
  "Pulso/Botón",
  [
    { id: "variante", name: "Variante", values: TONES },
    { id: "tamano", name: "Tamaño", values: SIZES },
  ],
  // solido-md primero: es la predeterminada.
  (["md", "sm"] as const).flatMap((size) => TONES.map((tone) => button(tone, size))),
  BUTTON_PROPS,
);

// ── 3 · Pulso/Estado ────────────────────────────────────────────────────
export type StatusState = "ok" | "aviso" | "error" | "inactivo";
const STATUS_DOT: Record<StatusState, string> = { ok: "$pu.ok", aviso: "$pu.warn", error: "$pu.err", inactivo: "$pu.muted" };
const status = (state: StatusState): JavNode => {
  const id = `pu-status-${state}`;
  return variant(id, `Pulso/Estado ${state}`, { estado: state }, {
    type: "frame",
    width: "hug",
    height: 20,
    layout: "horizontal",
    align: "center",
    gap: 6,
    children: [
      { id: `${id}-dot`, type: "frame", name: "Punto", width: 6, height: 6, radius: 3, fill: STATUS_DOT[state] },
      mt(`${id}-text`, "Operativo", { name: "Texto", lineHeight: 1, color: state === "inactivo" ? "$pu.muted" : "$pu.fg", bind: { text: "texto" } }),
    ],
  });
};
const STATES: StatusState[] = ["ok", "aviso", "error", "inactivo"];
export const STATUS_SET: JavNode = variantSet("pu-status-set", "Pulso/Estado", [{ id: "estado", name: "Estado", values: STATES }], STATES.map(status), [
  { id: "texto", name: "Texto", type: "text", default: "Operativo" },
]);

// ── 4 · Pulso/Interruptor ───────────────────────────────────────────────
const toggle = (on: boolean): JavNode => {
  const id = `pu-switch-${on ? "si" : "no"}`;
  return variant(id, `Pulso/Interruptor ${on ? "activo" : "inactivo"}`, { activo: on ? "si" : "no" }, {
    type: "frame",
    width: 28,
    height: 16,
    layout: "horizontal",
    align: "center",
    justify: on ? "end" : "start",
    padding: 2,
    radius: 8,
    ...(on ? { fill: "$pu.accent" } : { fill: "$pu.surface-2", stroke: { color: "$pu.muted", width: 1 } }),
    children: [{ id: `${id}-knob`, type: "frame", name: "Mando", width: 12, height: 12, radius: 6, fill: on ? "$pu.on-accent" : "$pu.muted" }],
  });
};
export const SWITCH_SET: JavNode = variantSet("pu-switch-set", "Pulso/Interruptor", [{ id: "activo", name: "Activo", values: ["si", "no"] }], [toggle(true), toggle(false)]);

// ── 5 · Pulso/Pestaña ───────────────────────────────────────────────────
const tab = (selected: boolean): JavNode => {
  const id = `pu-tab-${selected ? "si" : "no"}`;
  return variant(id, `Pulso/Pestaña ${selected ? "seleccionada" : "normal"}`, { seleccionada: selected ? "si" : "no" }, {
    type: "frame",
    width: "hug",
    height: 32,
    layout: "horizontal",
    align: "center",
    padding: [0, 12],
    ...(selected ? { stroke: { color: "$pu.accent", width: 2, sides: ["bottom"] } } : {}),
    children: [
      ut(`${id}-label`, "Resumen", { name: "Etiqueta", fontWeight: selected ? 600 : 500, lineHeight: 1, color: selected ? "$pu.fg" : "$pu.muted", bind: { text: "etiqueta" } }),
    ],
  });
};
export const TAB_SET: JavNode = variantSet("pu-tab-set", "Pulso/Pestaña", [{ id: "seleccionada", name: "Seleccionada", values: ["si", "no"] }], [tab(true), tab(false)], [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Resumen" },
]);

// ── 6 · Pulso/Elemento lateral ──────────────────────────────────────────
const navItem = (active: boolean): JavNode => {
  const id = `pu-nav-item-${active ? "si" : "no"}`;
  return variant(id, `Pulso/Elemento lateral ${active ? "activo" : "normal"}`, { activo: active ? "si" : "no" }, {
    type: "frame",
    width: 208,
    height: 32,
    layout: "horizontal",
    align: "center",
    gap: 10,
    padding: [0, 10],
    radius: "$pu.radius.sm",
    ...(active ? { fill: "$pu.surface-2" } : {}),
    children: [
      { id: `${id}-icon`, type: "instance", name: "Icono", ref: "pu-icon-rocket", width: 16, height: 16, bind: { ref: "icono" } },
      ut(`${id}-label`, "Despliegues", { name: "Etiqueta", width: "fill", fontWeight: active ? 600 : 500, lineHeight: 1, color: active ? "$pu.fg" : "$pu.muted", bind: { text: "etiqueta" } }),
      ...(active ? [{ id: `${id}-mark`, type: "frame" as const, name: "Marca", width: 6, height: 6, radius: 3, fill: "$pu.accent" }] : []),
    ],
  });
};
export const NAV_ITEM_SET: JavNode = variantSet("pu-nav-item-set", "Pulso/Elemento lateral", [{ id: "activo", name: "Activo", values: ["si", "no"] }], [navItem(true), navItem(false)], [
  { id: "etiqueta", name: "Etiqueta", type: "text", default: "Despliegues" },
  { id: "icono", name: "Icono", type: "swap", default: "pu-icon-rocket", preferred: ["pu-icon-rocket", "pu-icon-chart", "pu-icon-server", "pu-icon-terminal"] },
]);

// ── 10 · Pulso/Tecla ────────────────────────────────────────────────────
export const KBD: JavNode = row("pu-kbd", [mt("pu-kbd-text", "⌘K", { name: "Tecla", fontSize: "$pu.text.size.xs", fontWeight: 500, lineHeight: 1, bind: { text: "texto" } })], 0, {
  name: "Pulso/Tecla",
  reusable: true,
  width: "hug",
  height: 20,
  minWidth: 20,
  justify: "center",
  padding: [0, 6],
  radius: "$pu.radius.xs",
  fill: "$pu.surface-2",
  stroke: { color: "$pu.line", width: 1 },
  componentProps: [{ id: "texto", name: "Texto", type: "text", default: "⌘K" }],
});

// ── 7 · Pulso/Métrica ───────────────────────────────────────────────────
export const METRIC: JavNode = col(
  "pu-metric",
  [
    caps("pu-metric-label", "Latencia p95", { name: "Etiqueta", bind: { text: "etiqueta" } }),
    ut("pu-metric-value", "182 ms", {
      name: "Valor",
      fontSize: "$pu.text.size.metric",
      fontWeight: 600,
      lineHeight: "$pu.text.leading.tight",
      letterSpacing: "$pu.text.tracking.title",
      bind: { text: "valor" },
    }),
    row(
      "pu-metric-trend",
      [
        mt("pu-metric-trend-value", "−12 %", { name: "Tendencia", fontSize: "$pu.text.size.xs", fontWeight: 500, color: "$pu.ok", bind: { text: "tendencia" } }),
        mt("pu-metric-trend-caption", "vs. 24 h", { name: "Referencia", fontSize: "$pu.text.size.xs", color: "$pu.muted" }),
      ],
      6,
      { name: "Tendencia", bind: { visible: "mostrarTendencia" } },
    ),
  ],
  6,
  {
    name: "Pulso/Métrica",
    reusable: true,
    width: 232,
    padding: 12,
    radius: "$pu.radius.md",
    fill: "$pu.surface",
    stroke: { color: "$pu.line", width: 1 },
    componentProps: [
      { id: "etiqueta", name: "Etiqueta", type: "text", default: "Latencia p95" },
      { id: "valor", name: "Valor", type: "text", default: "182 ms" },
      { id: "mostrarTendencia", name: "Mostrar tendencia", type: "boolean", default: true },
      { id: "tendencia", name: "Tendencia", type: "text", default: "−12 %" },
    ],
  },
);

// ── 8 · Pulso/Campo de búsqueda ─────────────────────────────────────────
export const SEARCH: JavNode = row(
  "pu-search",
  [
    iconUse("pu-search-icon", "pu-icon-search", 16, "$pu.muted"),
    mt("pu-search-placeholder", "Filtrar servicios…", { name: "Marcador", width: "fill", lineHeight: 1, color: "$pu.muted", bind: { text: "marcador" } }),
    { id: "pu-search-kbd", type: "instance", name: "Tecla", ref: "pu-kbd", propValues: { texto: "/" } },
  ],
  6,
  {
    name: "Pulso/Campo de búsqueda",
    reusable: true,
    width: 280,
    height: 28,
    padding: [0, 4, 0, 8],
    radius: "$pu.radius.sm",
    fill: "$pu.surface",
    stroke: { color: "$pu.line", width: 1 },
    componentProps: [{ id: "marcador", name: "Marcador", type: "text", default: "Filtrar servicios…" }],
  },
);

// ── 9 · Pulso/Cabecera de tabla y Pulso/Fila de servicio ────────────────
/** Anchos de columna compartidos por la cabecera y las filas (servicio ocupa el resto). */
export const COLS = { status: 140, region: 120, latency: 96, actions: 28 } as const;

export const TABLE_HEAD: JavNode = row(
  "pu-table-head",
  [
    caps("pu-table-head-service", "Servicio", { name: "Servicio", width: "fill" }),
    caps("pu-table-head-status", "Estado", { name: "Estado", width: COLS.status }),
    caps("pu-table-head-region", "Región", { name: "Región", width: COLS.region }),
    caps("pu-table-head-latency", "p95", { name: "Latencia", width: COLS.latency, textAlign: "right" }),
    { id: "pu-table-head-actions", type: "frame", name: "Acciones", width: COLS.actions, height: 1 },
  ],
  12,
  { name: "Pulso/Cabecera de tabla", reusable: true, width: 640, height: 32, padding: [0, 12], fill: "$pu.surface-2", stroke: { color: "$pu.line", width: 1, sides: ["bottom"] } },
);

export interface ServiceRowData {
  servicio: string;
  estado: StatusState;
  estadoTexto: string;
  region: string;
  latencia: string;
}

/**
 * Fila de servicio: la del kit (componente con propiedades) y las de la demo salen de aquí. La demo pinta capas
 * propias y no instancias porque el texto del Estado anidado es del Estado (su `propValues`), no de la fila.
 */
export function serviceRow(id: string, d: ServiceRowData, component: boolean, extra: Partial<JavNode> = {}): JavNode {
  const b = (text: string) => (component ? { bind: { text } } : {});
  return row(
    id,
    [
      ut(`${id}-service`, d.servicio, { name: "Servicio", width: "fill", fontWeight: 500, lineHeight: 1, ...b("servicio") }),
      row(
        `${id}-status-cell`,
        [{ id: `${id}-status`, type: "instance", name: "Estado", ref: `pu-status-${d.estado}`, ...(d.estadoTexto !== "Operativo" ? { propValues: { texto: d.estadoTexto } } : {}) }],
        0,
        { name: "Estado", width: COLS.status },
      ),
      mt(`${id}-region`, d.region, { name: "Región", width: COLS.region, lineHeight: 1, color: "$pu.muted", ...b("region") }),
      mt(`${id}-latency`, d.latencia, { name: "Latencia", width: COLS.latency, lineHeight: 1, textAlign: "right", ...b("latencia") }),
      row(`${id}-more`, [iconUse(`${id}-more-icon`, "pu-icon-more", 16, "$pu.muted")], 0, {
        name: "Más acciones",
        width: COLS.actions,
        height: 24,
        justify: "center",
        radius: "$pu.radius.xs",
      }),
    ],
    12,
    {
      name: component ? "Pulso/Fila de servicio" : d.servicio,
      width: component ? 640 : "fill",
      height: 32,
      padding: [0, 12],
      fill: "$pu.surface",
      stroke: { color: "$pu.line", width: 1, sides: ["bottom"] },
      ...(component
        ? {
            reusable: true,
            componentProps: [
              { id: "servicio", name: "Servicio", type: "text", default: d.servicio },
              { id: "region", name: "Región", type: "text", default: d.region },
              { id: "latencia", name: "Latencia", type: "text", default: d.latencia },
            ],
          }
        : {}),
      ...extra,
    },
  );
}
export const SERVICE_ROW: JavNode = serviceRow("pu-service-row", { servicio: "api-gateway", estado: "ok", estadoTexto: "Operativo", region: "eu-west-1", latencia: "182 ms" }, true);

// ── 10 · Pulso/Línea de registro ────────────────────────────────────────
export const LOG_LINE: JavNode = row(
  "pu-log-line",
  [
    mt("pu-log-line-time", "12:04:31", { name: "Hora", fontSize: "$pu.text.size.xs", color: "$pu.muted", bind: { text: "hora" } }),
    mt("pu-log-line-level", "INFO", { name: "Nivel", width: 40, fontSize: "$pu.text.size.xs", fontWeight: 500, color: "$pu.info", bind: { text: "nivel" } }),
    mt("pu-log-line-message", "deploy api-gateway v2.14.0 iniciado", { name: "Mensaje", width: "fill", fontSize: "$pu.text.size.xs", maxLines: 1, bind: { text: "mensaje" } }),
  ],
  12,
  {
    name: "Pulso/Línea de registro",
    reusable: true,
    width: 520,
    padding: [4, 12],
    componentProps: [
      { id: "hora", name: "Hora", type: "text", default: "12:04:31" },
      { id: "nivel", name: "Nivel", type: "text", default: "INFO" },
      { id: "mensaje", name: "Mensaje", type: "text", default: "deploy api-gateway v2.14.0 iniciado" },
    ],
  },
);

// ── 10 · Pulso/Toast ────────────────────────────────────────────────────
export const TOAST: JavNode = row(
  "pu-toast",
  [
    glyph("pu-toast-icon", "check_circle", 18, "$pu.ok"),
    col(
      "pu-toast-body",
      [
        ut("pu-toast-title", "Despliegue completado", { name: "Título", width: "fill", fontWeight: 600, lineHeight: "$pu.text.leading.tight", bind: { text: "titulo" } }),
        mt("pu-toast-message", "api-gateway · v2.14.0 · 48 s", { name: "Mensaje", width: "fill", fontSize: "$pu.text.size.xs", color: "$pu.muted", bind: { text: "mensaje" } }),
      ],
      2,
      { name: "Texto", width: "fill" },
    ),
    { id: "pu-toast-action", type: "instance", name: "Deshacer", ref: "pu-button-fantasma-sm", propValues: { etiqueta: "Revertir", icono: "pu-icon-undo" } },
  ],
  10,
  {
    name: "Pulso/Toast",
    reusable: true,
    width: 360,
    align: "start",
    padding: 12,
    radius: "$pu.radius.md",
    fill: "$pu.surface",
    stroke: { color: "$pu.line", width: 1 },
    shadow: TOAST_SHADOW,
    componentProps: [
      { id: "titulo", name: "Título", type: "text", default: "Despliegue completado" },
      { id: "mensaje", name: "Mensaje", type: "text", default: "api-gateway · v2.14.0 · 48 s" },
    ],
  },
);

// ── Encabezado de sección ──────────────────────────────────────────────
export const SECTION_HEADING: JavNode = col(
  "pu-section-heading",
  [
    caps("pu-sechead-eyebrow", "Antetítulo", { name: "Antetítulo", color: "$pu.accent" }),
    ut("pu-sechead-title", "Título de la sección", {
      name: "Título",
      width: "fill",
      fontSize: "$pu.text.size.h2",
      fontWeight: 600,
      lineHeight: "$pu.text.leading.tight",
      letterSpacing: "$pu.text.tracking.title",
    }),
    ut("pu-sechead-description", "Una o dos frases que explican qué mide esta sección y cuándo actuar.", { name: "Descripción", width: "fill", color: "$pu.muted" }),
  ],
  8,
  { name: "Pulso/Encabezado de sección", reusable: true, width: "fill" },
);
