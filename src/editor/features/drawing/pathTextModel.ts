import type { JavNode } from "../../../core/model/types.ts";

export type PathText = NonNullable<JavNode["pathText"]>;

export const PATH_TEXT_MAX = 2000;
/** Lo que aparece al añadirlo: con contenido, para que se vea en el trazado y se sepa qué se edita. */
export const PATH_TEXT_START: PathText = { text: "Texto en trayecto", size: 24, font: "Inter", color: "#172033", offset: 0 };

/** El valor completo con el cambio aplicado, o `null` si no cambia nada. */
export function pathTextPatch(value: PathText, patch: Partial<PathText>): PathText | null {
  const next = { ...value, ...patch, text: (patch.text ?? value.text).slice(0, PATH_TEXT_MAX) };
  return (Object.keys(next) as (keyof PathText)[]).some((key) => next[key] !== value[key]) ? next : null;
}

/** Mismo valor, mismo texto: el servidor puede devolver las claves en otro orden. */
export const pathTextKey = (value: PathText | null | undefined): string =>
  JSON.stringify(value ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : null);

/** Lo enviado que sigue sin verse cuando el documento muestra `stored`: el eco retira ese envío y los anteriores; un valor que no salió de aquí, todos. */
export function afterEcho(sent: readonly (PathText | null)[], stored: string): (PathText | null)[] {
  const at = sent.findIndex((v) => pathTextKey(v) === stored);
  return at < 0 ? [] : sent.slice(at + 1);
}

/** ¿Alguien cambió, desde que se empezó a editar (`started`), justo lo que este cambio va a escribir? */
export const editedMeanwhile = (started: PathText | null, now: PathText, patch: Partial<PathText>): boolean =>
  !!started && (Object.keys(patch) as (keyof PathText)[]).some((key) => started[key] !== now[key]);
