import type { JavNode } from "../../model/types.ts";
import type { Kit } from "../kits.ts";
import { MODE_THEMES } from "../starter.ts";
import { DATA_TABLE, EMPTY_STATE, LANDING_HERO } from "./content.ts";
import { DASHBOARD, PRICING, SETTINGS } from "./desktop.ts";
import { MOBILE_LIST, MOBILE_LOGIN } from "./mobile.ts";
import { C, col, LEADING, muted, R, REF_VARIABLES, row, S, t, title, W } from "./parts.ts";

/**
 * Kit «Referencias»: ocho composiciones canónicas para que los agentes vean, antes de componer, cómo se resuelve
 * una pantalla de un tipo conocido con los tokens `$jav.*` y las escalas de `designScale.ts`. No trae componentes:
 * cada referencia es una raíz propia (las reglas móviles y de escala tipográfica de la auditoría van por raíz).
 * La guía `referencias` (server/api/guidelines.ts) describe qué aprender de cada una; `designEval` las exige limpias.
 */

export interface ReferenceEntry { node: JavNode; title: string; size: string; lesson: string }

export const REFERENCE_ENTRIES: ReferenceEntry[] = [
  { node: DASHBOARD, title: "Cabecera de dashboard", size: "1440", lesson: "Título 24 a la izquierda, dos acciones a la derecha; 4 KPIs fill con uno destacado." },
  { node: PRICING, title: "Precios", size: "1440", lesson: "Tres planes alineados; el recomendado solo cambia borde, insignia y CTA primaria." },
  { node: SETTINGS, title: "Ajustes", size: "1280", lesson: "Navegación lateral y secciones de dos columnas: descripción 280 y campos fill." },
  { node: MOBILE_LOGIN, title: "Acceso móvil", size: "390×844", lesson: "Campos de 48, botones de 52 y enlaces de 44; alta anclada abajo." },
  { node: EMPTY_STATE, title: "Estado vacío", size: "960", lesson: "Explica qué es, da la acción principal y una alternativa; un icono del tema, no una ilustración genérica." },
  { node: DATA_TABLE, title: "Tabla de datos", size: "1280", lesson: "Barra con búsqueda y filtros, filas de 56, importes a la derecha y paginación." },
  { node: LANDING_HERO, title: "Hero de landing", size: "1440", lesson: "Titular concreto, una CTA y la vista del producto en lugar de decoración." },
  { node: MOBILE_LIST, title: "Lista móvil", size: "390×844", lesson: "Filas de 72, chips y pestañas de ≥ 44, una pestaña activa con el acento." },
];

const GAP = 120;
const INDEX_WIDTH = 480;

const entry = (e: ReferenceEntry, i: number): JavNode => {
  const id = `rf-index-${i + 1}`;
  return row(id, `Entrada · ${e.title}`, [
    row(`${id}-n`, "Número", [t(`${id}-n-text`, String(i + 1), "Número", { fontWeight: W.semibold })], { width: 32, height: 32, justify: "center", radius: R.pill, fill: C.accentSoft }),
    col(`${id}-text`, "Texto", [
      row(`${id}-head`, "Nombre y tamaño", [
        t(`${id}-name`, e.title, "Nombre", { fontWeight: W.semibold }),
        muted(`${id}-size`, `${e.size} · ${e.node.id}`, "Tamaño e id", { fontSize: S.xs }),
      ], { width: "fill", gap: 8, align: "baseline" }),
      muted(`${id}-lesson`, e.lesson, "Qué aprender", { width: "fill", lineHeight: LEADING.relaxed }),
    ], { width: "fill", gap: 4 }),
  ], { width: "fill", gap: 16, align: "start" });
};

const INDEX: JavNode = col("rf-index", "Referencias · Índice", [
  col("rf-index-head", "Cabecera", [
    title("rf-index-title", "Referencias", S.h3, "Título"),
    muted("rf-index-sub", "Ocho composiciones con tokens $jav.* y la escala canónica. Míralas con jav_screenshot antes de componer una pantalla del mismo tipo.", "Subtítulo", { width: "fill", lineHeight: LEADING.relaxed }),
  ], { width: "fill", gap: 8 }),
  ...REFERENCE_ENTRIES.map(entry),
], { x: 0, y: 0, width: INDEX_WIDTH, height: "hug", gap: 24, padding: 32, radius: R.lg, fill: C.surface, stroke: { color: C.line, width: 1 } });

/** Cada referencia a la derecha de la anterior, con la separación de `importKit`/`kitDocument`. */
const placed: JavNode[] = [];
let x = INDEX_WIDTH + GAP;
for (const { node } of REFERENCE_ENTRIES) {
  placed.push({ ...node, x, y: 0 });
  x += (typeof node.width === "number" ? node.width : 400) + GAP;
}

export const REFERENCE_FRAMES: readonly JavNode[] = placed;

export const REFERENCES_KIT: Kit = {
  id: "referencias",
  name: "Referencias",
  description:
    "Ocho composiciones canónicas (few-shot visual), solo con tokens $jav.* y la escala de ui-craft: cabecera de dashboard con KPIs, precios con plan recomendado, ajustes por secciones, acceso móvil, estado vacío, tabla con barra y paginación, hero de landing y lista móvil con pestañas. Claro y Oscuro. Sin componentes: impórtalo con la demo y mira cada frame con jav_screenshot.",
  variables: REF_VARIABLES,
  themes: MODE_THEMES,
  kit: INDEX,
  demo: placed[0]!,
  screens: placed.slice(1),
};
