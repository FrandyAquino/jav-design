import type { JavNode } from "../../model/types.ts";
import { button, C, col, divider, field, icon, LEADING, muted, R, row, S, t, title, W } from "./parts.ts";

/** Referencias de escritorio: cabecera de dashboard, trío de precios y ajustes con secciones. */

// ─── 1 · Cabecera de dashboard con KPIs (1440) ───────────────────────────────

type Kpi = { key: string; label: string; value: string; delta: string; up: boolean; good: boolean; note: string };
const KPIS: Kpi[] = [
  { key: "ingresos", label: "Ingresos de noviembre", value: "184.320 €", delta: "12,4 % frente a octubre", up: true, good: true, note: "Objetivo del mes: 200.000 € · 92 %" },
  { key: "envios", label: "Envíos entregados", value: "12.480", delta: "3,1 % frente a octubre", up: true, good: true, note: "98,2 % a tiempo" },
  { key: "plazo", label: "Plazo medio de entrega", value: "1,8 días", delta: "0,2 días menos", up: false, good: true, note: "Compromiso: 2 días" },
  { key: "incidencias", label: "Incidencias abiertas", value: "37", delta: "9 más que ayer", up: true, good: false, note: "12 llevan más de 48 h" },
];

function kpiCard(k: Kpi, featured: boolean): JavNode {
  const id = `rf-dash-kpi-${k.key}`;
  const tone = k.good ? C.positive : C.negative;
  // Solo el KPI destacado lleva barra; todos cierran con una nota para que las tarjetas pesen parecido.
  const extra: JavNode[] = [
    ...(featured ? [row(`${id}-track`, "Progreso del objetivo", [{ id: `${id}-bar`, type: "rect", name: "Avance 92 %", width: 254, height: 8, radius: R.pill, fill: C.accent }], { width: "fill", height: 8, radius: R.pill, fill: C.line, clip: true })] : []),
    muted(`${id}-note`, k.note, "Nota", { fontSize: S.xs }),
  ];
  return col(id, `KPI · ${k.label}`, [
    muted(`${id}-label`, k.label, "Etiqueta"),
    title(`${id}-value`, k.value, featured ? S.h1 : S.h2, "Valor"),
    row(`${id}-delta`, "Variación", [
      icon(`${id}-delta-icon`, k.up ? "arrow-up-right" : "arrow-down-right", 16, tone),
      t(`${id}-delta-text`, k.delta, "Texto de la variación", { fontSize: S.xs, fontWeight: W.semibold, color: tone }),
    ], { gap: 4 }),
    ...extra,
  ], {
    width: "fill",
    height: "fill",
    gap: 8,
    padding: 24,
    radius: R.md,
    fill: C.surface,
    stroke: { color: featured ? C.accent : C.line, width: 1 },
  });
}

export const DASHBOARD: JavNode = col("rf-dash", "Referencia · Cabecera de dashboard", [
  row("rf-dash-head", "Cabecera", [
    col("rf-dash-head-text", "Título y contexto", [
      title("rf-dash-title", "Operaciones · noviembre 2026", S.h3, "Título"),
      muted("rf-dash-sub", "Todas las sedes · actualizado hace 4 min", "Subtítulo"),
    ], { gap: 4 }),
    row("rf-dash-actions", "Acciones", [
      button("rf-dash-export", "Exportar", "secondary", { icon: "download" }),
      button("rf-dash-new", "Nuevo informe", "primary", { icon: "plus" }),
    ], { gap: 12 }),
  ], { width: "fill", justify: "between" }),
  row("rf-dash-kpis", "KPIs", KPIS.map((k, i) => kpiCard(k, i === 0)), { width: "fill", gap: 16, align: "stretch" }),
], { x: 520, y: 0, width: 1440, height: "hug", gap: 32, padding: [32, 48, 48, 48], fill: C.paper });

// ─── 2 · Trío de precios con un plan recomendado (sección de 1440) ───────────

type Plan = { key: string; name: string; pitch: string; price: string; unit: string; cta: string; features: string[]; recommended?: boolean };
const PLANS: Plan[] = [
  { key: "inicial", name: "Inicial", pitch: "Para probar Jav con un proyecto real.", price: "0 €", unit: "para siempre", cta: "Empezar gratis",
    features: ["Hasta 3 personas", "2 proyectos activos", "Historial de 30 días", "Exportación a PNG y PDF", "Soporte por correo"] },
  { key: "equipo", name: "Equipo", pitch: "Para estudios y equipos de producto.", price: "29 €", unit: "/mes por persona", cta: "Probar 14 días", recommended: true,
    features: ["Hasta 25 personas", "Proyectos ilimitados", "Historial de 1 año", "Librerías compartidas", "Soporte prioritario en 24 h"] },
  { key: "empresa", name: "Empresa", pitch: "Para organizaciones con SSO y auditorías.", price: "A medida", unit: "facturación anual", cta: "Hablar con ventas",
    features: ["Personas ilimitadas", "SSO y SCIM", "Historial sin límite", "Revisión de seguridad", "Gestor de cuenta dedicado"] },
];

function planCard(p: Plan): JavNode {
  const id = `rf-price-${p.key}`;
  const head: JavNode[] = [t(`${id}-name`, p.name, "Plan", { fontSize: S.lg, fontWeight: W.semibold })];
  if (p.recommended) {
    head.push(row(`${id}-badge`, "Insignia · Recomendado", [t(`${id}-badge-text`, "Recomendado", "Texto", { fontSize: S.xs, fontWeight: W.semibold, color: C.onAccent })], { padding: [4, 12], radius: R.pill, fill: C.accent }));
  }
  return col(id, `Plan · ${p.name}`, [
    col(`${id}-intro`, "Presentación", [
      row(`${id}-head`, "Nombre", head, { width: "fill", height: 28, justify: "between" }),
      muted(`${id}-pitch`, p.pitch, "Descripción", { width: "fill" }),
    ], { width: "fill", gap: 8 }),
    row(`${id}-price`, "Precio", [
      title(`${id}-amount`, p.price, S.h1, "Importe"),
      muted(`${id}-unit`, p.unit, "Unidad"),
    ], { gap: 8, align: "baseline" }),
    button(`${id}-cta`, p.cta, p.recommended ? "primary" : "secondary", { height: 44, width: "fill" }),
    divider(`${id}-rule`),
    col(`${id}-features`, "Ventajas", p.features.map((f, i) => row(`${id}-f${i}`, "Ventaja", [
      icon(`${id}-f${i}-icon`, "check", 16, p.recommended ? C.accent : C.muted),
      t(`${id}-f${i}-text`, f, "Texto"),
    ], { gap: 12 })), { width: "fill", gap: 12 }),
  ], {
    width: "fill",
    gap: 24,
    padding: 32,
    radius: R.lg,
    fill: C.surface,
    stroke: { color: p.recommended ? C.accent : C.line, width: p.recommended ? 2 : 1 },
  });
}

export const PRICING: JavNode = col("rf-price", "Referencia · Precios", [
  col("rf-price-heading", "Encabezado", [
    title("rf-price-title", "Elige cómo trabaja tu equipo", S.h1, "Título", { textAlign: "center" }),
    muted("rf-price-sub", "Precios por espacio de trabajo, IVA no incluido. Cambia de plan o cancela cuando quieras.", "Subtítulo", { fontSize: S.lg, textAlign: "center", lineHeight: LEADING.relaxed }),
  ], { gap: 12, align: "center" }),
  row("rf-price-plans", "Planes", PLANS.map(planCard), { width: "fill", gap: 24, align: "stretch" }),
  muted("rf-price-note", "Todos los planes incluyen modo oscuro, exportación a React y cifrado en reposo.", "Nota"),
], { x: 2080, y: 0, width: 1440, height: "hug", gap: 48, padding: [96, 128], align: "center", fill: C.paper });

// ─── 3 · Formulario de ajustes con secciones (1280) ──────────────────────────

const NAV = [
  ["general", "settings", "General"],
  ["miembros", "users", "Miembros"],
  ["facturacion", "credit-card", "Facturación"],
  ["integraciones", "plug", "Integraciones"],
  ["seguridad", "shield", "Seguridad"],
] as const;

const navItem = (key: string, glyph: string, label: string, active: boolean): JavNode => row(`rf-set-nav-${key}`, `Navegación · ${label}`, [
  icon(`rf-set-nav-${key}-icon`, glyph, 16, active ? C.accent : C.muted),
  t(`rf-set-nav-${key}-label`, label, "Etiqueta", active ? { fontWeight: W.semibold } : { color: C.muted }),
], { width: "fill", height: 40, gap: 12, padding: [0, 12], radius: R.sm, ...(active ? { fill: C.accentSoft } : {}) });

const section = (key: string, heading: string, description: string, body: JavNode[]): JavNode => row(`rf-set-${key}`, `Sección · ${heading}`, [
  col(`rf-set-${key}-intro`, "Descripción", [
    t(`rf-set-${key}-title`, heading, "Título de sección", { fontSize: S.lg, fontWeight: W.semibold }),
    muted(`rf-set-${key}-desc`, description, "Descripción", { width: "fill", lineHeight: LEADING.relaxed }),
  ], { width: 280, gap: 4 }),
  col(`rf-set-${key}-fields`, "Campos", body, { width: "fill", gap: 24 }),
], { width: "fill", gap: 48, align: "start" });

const toggle = (key: string, label: string, help: string, on: boolean): JavNode => row(`rf-set-tg-${key}`, `Preferencia · ${label}`, [
  col(`rf-set-tg-${key}-text`, "Texto", [
    t(`rf-set-tg-${key}-label`, label, "Etiqueta", { fontWeight: W.semibold }),
    muted(`rf-set-tg-${key}-help`, help, "Ayuda", { fontSize: S.xs }),
  ], { width: "fill", gap: 4 }),
  row(`rf-set-tg-${key}-switch`, `Switch · ${on ? "activado" : "desactivado"}`, [
    { id: `rf-set-tg-${key}-knob`, type: "ellipse", name: "Mando", width: 16, height: 16, fill: on ? C.onAccent : C.surface },
  ], { width: 36, height: 20, padding: 2, radius: R.pill, justify: on ? "end" : "start", fill: on ? C.accent : C.line }),
], { width: "fill", gap: 24 });

export const SETTINGS: JavNode = row("rf-set", "Referencia · Ajustes", [
  col("rf-set-nav", "Navegación lateral", [
    muted("rf-set-nav-title", "Espacio de trabajo", "Grupo", { fontSize: S.xs, fontWeight: W.semibold }),
    ...NAV.map(([key, glyph, label], i) => navItem(key, glyph, label, i === 0)),
  ], { width: 256, height: "fill", gap: 4, padding: [32, 16], fill: C.surface, stroke: { color: C.line, width: 1, sides: ["right"] } }),
  col("rf-set-main", "Contenido", [
    col("rf-set-head", "Cabecera", [
      title("rf-set-title", "Ajustes generales", S.h3, "Título"),
      muted("rf-set-sub", "Cambia cómo se presenta el espacio Atelier Norte y qué avisos recibe tu equipo.", "Subtítulo"),
    ], { width: "fill", gap: 4 }),
    divider("rf-set-rule-1"),
    section("perfil", "Perfil del espacio", "Lo ven las personas a las que invitas y quien abre un enlace compartido.", [
      field("rf-set-name", "Nombre del espacio", "Atelier Norte"),
      field("rf-set-url", "Dirección pública", "atelier-norte", { prefix: "jav.app/", help: "Solo letras minúsculas, números y guiones." }),
      field("rf-set-desc", "Descripción", "Estudio de diseño de producto en Bilbao. Interfaces para salud y movilidad.", { height: 88 }),
    ]),
    divider("rf-set-rule-2"),
    section("avisos", "Notificaciones", "Elige qué te avisa por correo. Los avisos dentro de la app no se pueden desactivar.", [
      toggle("comentarios", "Comentarios en mis diseños", "Un correo por conversación, como mucho cada hora.", true),
      toggle("resumen", "Resumen semanal", "Los lunes a las 9:00, con la actividad de la semana anterior.", true),
      toggle("librerias", "Cambios en librerías compartidas", "Cuando alguien publica una versión nueva de un componente que usas.", false),
    ]),
    divider("rf-set-rule-3"),
    section("region", "Región y formato", "Afecta a fechas, números y al horario del resumen semanal.", [
      row("rf-set-region-row", "Campos de región", [
        field("rf-set-lang", "Idioma", "Español (España)", { trailing: icon("rf-set-lang-chev", "chevron-down", 16, C.muted) }),
        field("rf-set-tz", "Zona horaria", "Europa/Madrid (UTC+1)", { trailing: icon("rf-set-tz-chev", "chevron-down", 16, C.muted) }),
      ], { width: "fill", gap: 16, align: "start" }),
    ]),
    divider("rf-set-rule-4"),
    row("rf-set-footer", "Pie de acciones", [
      button("rf-set-cancel", "Descartar", "ghost"),
      button("rf-set-save", "Guardar cambios", "primary"),
    ], { width: "fill", gap: 12, justify: "end" }),
  ], { width: "fill", gap: 32, padding: [48, 64] }),
], { x: 3640, y: 0, width: 1280, height: "hug", align: "stretch", fill: C.paper });
