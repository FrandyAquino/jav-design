// Lógica pura de la sección «Texto» del Inspector (spec 011 · A). Sin catálogo de Google: recibe los datos ya resueltos.
import { isSafeHref } from "../../../core/model/safe.ts";
import type { NodeProps } from "../../../core/model/types.ts";

/** Nombres de los pesos (copia de `WEIGHT_NAMES` de typography.ts, que arrastra el catálogo de Google). */
const WEIGHT_NAMES: Readonly<Record<number, string>> = {
  100: "Fina",
  200: "Extraligera",
  300: "Ligera",
  400: "Normal",
  500: "Media",
  600: "Seminegrita",
  700: "Negrita",
  800: "Extranegrita",
  900: "Ultranegrita",
};

/** «400 · Normal»; un peso fuera de la escala (450) sale solo con su número. */
export function weightLabel(weight: number): string {
  const name = WEIGHT_NAMES[weight];
  return name ? `${weight} · ${name}` : String(weight);
}

/**
 * Opciones del menú «Peso de la fuente»: los pesos que tiene la familia y, si el guardado no está entre
 * ellos, también ese con «(sintética)» (el navegador lo simula).
 */
export function weightOptions(available: readonly number[], current: number): { value: string; label: string }[] {
  const weights = [...new Set(available)].sort((a, b) => a - b);
  const synthetic = Number.isFinite(current) && !weights.includes(current);
  const all = synthetic ? [...weights, current].sort((a, b) => a - b) : weights;
  return all.map((w) => ({ value: String(w), label: w === current && synthetic ? `${weightLabel(w)} (sintética)` : weightLabel(w) }));
}

/** Peso disponible más cercano (empate: el más pesado). Sin pesos, el mismo. */
export function nearestWeight(available: readonly number[], current: number): number {
  if (available.length === 0 || available.includes(current)) return current;
  return available.reduce((best, w) => {
    const d = Math.abs(w - current);
    const bd = Math.abs(best - current);
    return d < bd || (d === bd && w > best) ? w : best;
  });
}

export type Decoration = "underline" | "line-through";

/** Subrayado y tachado se excluyen: activar uno apaga el otro; pulsar el activo lo quita (`null` borra la clave). */
export function toggleDecoration(current: NodeProps["textDecoration"], which: Decoration): Decoration | null {
  return current === which ? null : which;
}

export type TextSizingMode = "auto-width" | "auto-height" | "fixed";

/**
 * Líneas que caben al encender «Truncar con …»: `floor(alto / (tamaño × interlineado))`, entre 1 y 20.
 * En alto automático el alto crece con el texto, así que se proponen 2.
 */
export function fitLines(mode: TextSizingMode, height: number, fontSize: number, lineHeight: number): number {
  if (mode !== "fixed") return 2;
  const line = fontSize * lineHeight;
  if (!(line > 0) || !(height > 0)) return 1;
  return clampLines(Math.floor(height / line + 1e-6));
}

/** Ajusta un número de líneas al rango 1–20 (entero). */
export function clampLines(n: number): number {
  if (!Number.isFinite(n)) return 1;
  return Math.min(20, Math.max(1, Math.round(n)));
}

export const HREF_ERROR = "Usa https://, mailto:, tel:, #ancla o una ruta que empiece por /";

/** Error del campo «Enlace» o `null` si se puede guardar (vacío = quitar el enlace). */
export function hrefError(value: string): string | null {
  const v = value.trim();
  if (v === "") return null;
  return isSafeHref(v) ? null : HREF_ERROR;
}

/** Estados de carga de una familia (contrato de `services/fonts.ts`, T10). */
export type FontStatusKind = "ready" | "loading" | "offline" | "missing" | "unknown" | "default";

export interface StatusLine {
  tone: "muted" | "muted-hi" | "danger";
  /** Icono `WifiOff` delante del texto. */
  offline?: boolean;
  text: string;
}

/**
 * Línea de estado bajo el disparador de la fuente (A.3). «Cargando» solo la pinta el componente si
 * tarda más de 300 ms; aquí solo se decide el texto.
 */
export function statusLine(status: FontStatusKind, family: string): StatusLine | null {
  switch (status) {
    case "loading":
      return { tone: "muted", text: `Cargando «${family}»…` };
    case "offline":
      return { tone: "muted-hi", offline: true, text: `Sin conexión: «${family}» se ve con la fuente de reserva hasta que se pueda descargar.` };
    case "unknown":
      return { tone: "muted-hi", text: `«${family}» no está en Google Fonts ni en el documento: solo se verá si está instalada.` };
    case "missing":
      return { tone: "danger", text: `Falta «${family}»: se quitó del documento. Elige otra o vuelve a subirla.` };
    default:
      return null;
  }
}

export type FontSourceKind = "default" | "document" | "google" | "system";

/** Etiqueta pequeña del disparador de la fuente. Inter (la de siempre) también viene de Google. */
export function sourceTag(source: FontSourceKind): string {
  return source === "document" ? "Propia" : source === "system" ? "Sistema" : "Google";
}
