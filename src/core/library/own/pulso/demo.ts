import type { JavNode } from "../../../model/types.ts";
import { col, row } from "../parts.ts";
import { serviceRow, type ServiceRowData } from "./components.ts";
import { caps, mt, ut } from "./tokens.ts";

/** Demo de Pulso (spec 033 · D13): «Pulso · Despliegues», panel de operaciones de 1280 px. */

const inst = (id: string, ref: string, extra: Partial<JavNode> = {}): JavNode => ({ id, type: "instance", ref, ...extra });

// ── Barra lateral ───────────────────────────────────────────────────────
const NAV: [key: string, label: string, icon: string][] = [
  ["overview", "Resumen", "pu-icon-chart"],
  ["deploys", "Despliegues", "pu-icon-rocket"],
  ["services", "Servicios", "pu-icon-server"],
  ["logs", "Registros", "pu-icon-terminal"],
  ["rollbacks", "Reversiones", "pu-icon-undo"],
];
const SIDEBAR: JavNode = col(
  "pu-demo-side",
  [
    row(
      "pu-demo-brand",
      [
        row("pu-demo-brand-mark", [mt("pu-demo-brand-letter", "P", { name: "Inicial", fontWeight: 500, lineHeight: 1, color: "$pu.on-accent" })], 0, {
          name: "Marca",
          width: 24,
          height: 24,
          justify: "center",
          radius: "$pu.radius.sm",
          fill: "$pu.accent",
        }),
        col(
          "pu-demo-brand-text",
          [
            ut("pu-demo-brand-name", "Pulso", { name: "Nombre", fontSize: "$pu.text.size.h3", fontWeight: 600, lineHeight: 1 }),
            mt("pu-demo-brand-env", "prod · eu-west-1", { name: "Entorno", fontSize: "$pu.text.size.xs", lineHeight: 1, color: "$pu.muted" }),
          ],
          4,
          { name: "Texto" },
        ),
      ],
      10,
      { name: "Marca", padding: [4, 10, 16, 10] },
    ),
    caps("pu-demo-side-label", "Operaciones", { name: "Grupo", padding: [8, 10, 4, 10] }),
    ...NAV.map(([key, label, icon]) =>
      inst(`pu-demo-nav-${key}`, key === "deploys" ? "pu-nav-item-si" : "pu-nav-item-no", {
        name: label,
        width: "fill",
        propValues: { etiqueta: label, icono: icon },
      }),
    ),
    { id: "pu-demo-side-spacer", type: "frame", name: "Espacio", width: "fill", height: "fill" },
    row(
      "pu-demo-autodeploy",
      [
        ut("pu-demo-autodeploy-label", "Auto-despliegue", { name: "Etiqueta", width: "fill", fontWeight: 500, lineHeight: 1 }),
        inst("pu-demo-autodeploy-switch", "pu-switch-si", { name: "Interruptor" }),
      ],
      8,
      { name: "Auto-despliegue", width: "fill", height: 36, padding: [0, 10], radius: "$pu.radius.sm", stroke: { color: "$pu.line", width: 1 } },
    ),
  ],
  2,
  { name: "Barra lateral", width: 232, height: "fill", padding: 12, fill: "$pu.surface", stroke: { color: "$pu.line", width: 1, sides: ["right"] } },
);

// ── Cabecera, pestañas y métricas ───────────────────────────────────────
const HEADER: JavNode = row(
  "pu-demo-header",
  [
    col(
      "pu-demo-title",
      [
        ut("pu-demo-title-text", "Despliegues", {
          name: "Título",
          fontSize: "$pu.text.size.h1",
          fontWeight: 600,
          lineHeight: "$pu.text.leading.tight",
          letterSpacing: "$pu.text.tracking.title",
        }),
        mt("pu-demo-title-meta", "prod-eu-1 · 14 servicios · actualizado hace 12 s", { name: "Contexto", color: "$pu.muted" }),
      ],
      4,
      { name: "Título", width: "fill" },
    ),
    inst("pu-demo-search", "pu-search", { name: "Buscar" }),
    inst("pu-demo-log", "pu-button-contorno-md", { name: "Ver registro", propValues: { etiqueta: "Ver registro", icono: "pu-icon-terminal" } }),
    inst("pu-demo-deploy", "pu-button-solido-md", { name: "Desplegar" }),
  ],
  8,
  { name: "Cabecera", width: "fill" },
);

const TABS = ["Resumen", "Servicios", "Registros", "Ajustes"];
const TAB_BAR: JavNode = row(
  "pu-demo-tabs",
  TABS.map((label, i) => inst(`pu-demo-tab-${i + 1}`, i === 0 ? "pu-tab-si" : "pu-tab-no", { name: label, ...(i === 0 ? {} : { propValues: { etiqueta: label } }) })),
  0,
  { name: "Pestañas", width: "fill", stroke: { color: "$pu.line", width: 1, sides: ["bottom"] } },
);

const METRICS: JavNode = row(
  "pu-demo-metrics",
  [
    inst("pu-demo-metric-latency", "pu-metric", { name: "Latencia", width: "fill" }),
    inst("pu-demo-metric-errors", "pu-metric", {
      name: "Errores",
      width: "fill",
      propValues: { etiqueta: "Tasa de error", valor: "0,42 %", tendencia: "+0,08 pp" },
      overrides: { "pu-metric-trend-value": { color: "$pu.err" } },
    }),
    inst("pu-demo-metric-rpm", "pu-metric", { name: "Peticiones", width: "fill", propValues: { etiqueta: "Peticiones/min", valor: "12,4 k", tendencia: "+4 %" } }),
    inst("pu-demo-metric-uptime", "pu-metric", { name: "Disponibilidad", width: "fill", propValues: { etiqueta: "Disponibilidad 30 d", valor: "99,98 %", mostrarTendencia: false } }),
  ],
  12,
  { name: "Métricas", width: "fill", align: "start" },
);

// ── Tabla de servicios ──────────────────────────────────────────────────
const SERVICES: ServiceRowData[] = [
  { servicio: "api-gateway", estado: "ok", estadoTexto: "Operativo", region: "eu-west-1", latencia: "182 ms" },
  { servicio: "auth-service", estado: "ok", estadoTexto: "Operativo", region: "eu-west-1", latencia: "64 ms" },
  { servicio: "billing-worker", estado: "aviso", estadoTexto: "Degradado", region: "eu-central-1", latencia: "740 ms" },
  { servicio: "search-index", estado: "error", estadoTexto: "Caído", region: "eu-west-1", latencia: "—" },
  { servicio: "media-cdn", estado: "ok", estadoTexto: "Operativo", region: "global", latencia: "21 ms" },
  { servicio: "legacy-reports", estado: "inactivo", estadoTexto: "Inactivo", region: "us-east-1", latencia: "—" },
];
const TABLE: JavNode = col(
  "pu-demo-table",
  [
    inst("pu-demo-table-head", "pu-table-head", { name: "Cabecera", width: "fill" }),
    ...SERVICES.map((d, i) => {
      const r = serviceRow(`pu-demo-row-${i + 1}`, d, false);
      // La última fila no lleva divisor: el borde de la tabla ya cierra.
      if (i === SERVICES.length - 1) delete r.stroke;
      return r;
    }),
  ],
  0,
  { name: "Servicios", width: "fill", radius: "$pu.radius.md", stroke: { color: "$pu.line", width: 1 }, clip: true },
);

// ── Registro y avisos ───────────────────────────────────────────────────
const LOGS: [time: string, level: string, color: string, message: string][] = [
  ["12:04:31", "INFO", "$pu.info", "deploy api-gateway v2.14.0 iniciado por ana"],
  ["12:04:39", "INFO", "$pu.info", "imagen verificada sha256:9f2c…e41a"],
  ["12:04:52", "WARN", "$pu.warn", "billing-worker p95 740 ms > umbral 500 ms"],
  ["12:05:03", "ERROR", "$pu.err", "search-index: 3/3 réplicas sin respuesta"],
  ["12:05:10", "INFO", "$pu.info", "tráfico 25 % → v2.14.0 (canary)"],
  ["12:05:19", "OK", "$pu.ok", "deploy api-gateway v2.14.0 completado en 48 s"],
];
const LOG_PANEL: JavNode = col(
  "pu-demo-logs",
  [
    row(
      "pu-demo-logs-head",
      [
        ut("pu-demo-logs-title", "Registro", { name: "Título", width: "fill", fontWeight: 600, lineHeight: 1 }),
        inst("pu-demo-logs-follow", "pu-button-fantasma-sm", { name: "Seguir", propValues: { etiqueta: "Seguir", icono: "pu-icon-play" } }),
      ],
      8,
      { name: "Cabecera", width: "fill", height: 40, padding: [0, 8, 0, 12], stroke: { color: "$pu.line", width: 1, sides: ["bottom"] } },
    ),
    col(
      "pu-demo-logs-lines",
      LOGS.map(([hora, nivel, color, mensaje], i) =>
        inst(`pu-demo-log-${i + 1}`, "pu-log-line", {
          name: `${hora} ${nivel}`,
          width: "fill",
          propValues: { hora, nivel, mensaje },
          ...(color !== "$pu.info" ? { overrides: { "pu-log-line-level": { color } } } : {}),
        }),
      ),
      0,
      { name: "Líneas", width: "fill", padding: [6, 0] },
    ),
  ],
  0,
  { name: "Registro", width: "fill", radius: "$pu.radius.md", fill: "$pu.surface", stroke: { color: "$pu.line", width: 1 } },
);

const SHORTCUTS: [key: string, label: string][] = [
  ["⌘K", "Buscar en todo"],
  ["D", "Desplegar"],
  ["R", "Revertir el último"],
];
const ASIDE: JavNode = col(
  "pu-demo-aside",
  [
    inst("pu-demo-toast", "pu-toast", { name: "Toast", width: "fill" }),
    col(
      "pu-demo-keys",
      [
        caps("pu-demo-keys-title", "Atajos", { name: "Título" }),
        ...SHORTCUTS.map(([key, label], i) =>
          row(
            `pu-demo-key-${i + 1}`,
            [
              ut(`pu-demo-key-${i + 1}-label`, label, { name: "Acción", width: "fill", lineHeight: 1, color: "$pu.muted" }),
              inst(`pu-demo-key-${i + 1}-kbd`, "pu-kbd", { name: "Tecla", ...(key === "⌘K" ? {} : { propValues: { texto: key } }) }),
            ],
            8,
            { name: label, width: "fill", height: 28 },
          ),
        ),
      ],
      4,
      { name: "Atajos", width: "fill", padding: 12, radius: "$pu.radius.md", fill: "$pu.surface", stroke: { color: "$pu.line", width: 1 } },
    ),
  ],
  12,
  { name: "Avisos", width: 360 },
);

export const DEMO: JavNode = {
  id: "pu-demo",
  type: "frame",
  name: "Pulso · Despliegues",
  x: 880,
  y: 0,
  width: 1280,
  height: 820,
  layout: "horizontal",
  fill: "$pu.bg",
  radius: "$pu.radius.md",
  stroke: { color: "$pu.line", width: 1 },
  clip: true,
  children: [
    SIDEBAR,
    col("pu-demo-main", [HEADER, TAB_BAR, METRICS, TABLE, row("pu-demo-bottom", [LOG_PANEL, ASIDE], 16, { name: "Registro y avisos", width: "fill", align: "start" })], 16, {
      name: "Contenido",
      width: "fill",
      height: "fill",
      padding: 24,
    }),
  ],
};
