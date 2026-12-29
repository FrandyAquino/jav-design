import { HISTORY_WARNING_TEXT } from "./history.ts";
import { oneLine } from "./text.ts";

/**
 * Aviso de proyecto dañado (#24): el servidor lo manda por el WS del editor (`doc:notice`) y lo pintan Inicio y el
 * editor. Solo lleva el id del proyecto, una causa de un catálogo cerrado o el nombre ya guardado: nunca rutas ni
 * contenido del archivo.
 */
export type UnreadableCause = "json" | "schema" | "read";

export const UNREADABLE_CAUSES: readonly UnreadableCause[] = ["json", "schema", "read"];

export const UNREADABLE_REASONS: Record<UnreadableCause, string> = {
  json: "el archivo no es JSON válido",
  schema: "el contenido no es un documento Jav válido",
  read: "el archivo no se pudo leer",
};

export type DamagedNotice =
  | { kind: "unreadable"; id: string; cause: UnreadableCause }
  | { kind: "recovered"; id: string; name: string };

const MAX_ID = 128;
const MAX_NAME = 120;

/** Lee un `doc:notice` hostil campo a campo; cualquier otra forma se descarta. */
export function parseDamagedNotice(raw: unknown): DamagedNotice | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || r.id.length > MAX_ID) return null;
  const id = oneLine(r.id, MAX_ID);
  if (!id || id !== r.id) return null;
  if (r.kind === "unreadable") {
    const cause = UNREADABLE_CAUSES.find((c) => c === r.cause);
    return cause ? { kind: "unreadable", id, cause } : null;
  }
  if (r.kind === "recovered") {
    const name = typeof r.name === "string" ? oneLine(r.name, MAX_NAME) : "";
    return { kind: "recovered", id, name: name || id };
  }
  return null;
}

/** Clave estable: el mismo aviso recibido otra vez (reconexión) no reaparece si la persona ya lo cerró. */
export const damagedNoticeKey = (n: DamagedNotice) => `${n.kind}:${n.id}`;

/** Título y explicación con redacción fija. */
export function damagedNoticeText(n: DamagedNotice): { title: string; body: string } {
  if (n.kind === "unreadable") {
    return {
      title: `No se pudo abrir «${n.id}»`,
      body: `Motivo: ${UNREADABLE_REASONS[n.cause]}. Se abrió otro proyecto y el archivo no se modificó. Para recuperarlo, sustitúyelo por una copia de seguridad o repáralo y vuelve a abrirlo.`,
    };
  }
  return {
    title: `«${n.name}» se restauró desde el historial`,
    body: `${HISTORY_WARNING_TEXT.recovered} Revisa los últimos cambios en Historial.`,
  };
}
