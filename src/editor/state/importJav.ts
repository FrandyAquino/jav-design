import { importDocumentText, showError, type ImportedDocument } from "../services/net.ts";
import type { FileLike } from "./importFiles.ts";
import { useEditor } from "./store.ts";
import { dismissToast, pushToast } from "./toasts.ts";

/**
 * Importar `.jav` desde el editor web (spec 024 · D2–D4): «Importar…» del menú de documento y soltar/pegar
 * sobre el canvas. El editor no parsea el documento (es dato hostil): solo mira la cabecera para decidir y
 * manda el texto al servidor, que valida, repara y crea un documento nuevo sin pisar ninguno.
 */

export const MAX_JAV_FILES = 10;
/** El mismo tope que el escritorio (`MAX_IMPORT`): se comprueba con `file.size` antes de leer nada. */
export const MAX_JAV_FILE_BYTES = 20 * 1024 * 1024;
export const JAV_HEAD_BYTES = 4096;
export const IMPORT_TOAST_GROUP = "jav-import";
/** Aparte del de progreso/resultado: si no, el resultado lo sustituiría antes de poder leerlo. */
const IGNORED_TOAST_GROUP = "jav-import-ignored";
const PROGRESS_DELAY_MS = 300;
const NAME_MAX = 120;
/** Motivos del servidor: una línea y acotados (el aviso rojo los recorta igualmente). */
const REASON_MAX = 300;
/** Valores descartados que caben en el `tip` del aviso. */
const TIP_VALUES = 20;

export const TOO_MANY_JAV = `Importa como mucho ${MAX_JAV_FILES} documentos a la vez`;
export const IMPORT_BUSY = "Espera a que termine la importación en curso";
export const FALLBACK_NAME = "Importado";

/** Motivos (en minúscula: van tras los dos puntos del aviso). Los del envío salen de `importDocumentText`. */
export const REASON_TOO_BIG = "pesa más de 20 MB";
export const REASON_NOT_JAV = "no es un documento .jav";
export const REASON_UNREADABLE = "no se pudo leer el archivo";
export const REASON_OFFLINE = "no hay conexión con el servidor";

const BOM = "\uFEFF";
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;

/** Una línea, sin controles y ≤ `max` caracteres (con «…» si se recorta). */
function oneLine(text: string, max = NAME_MAX): string {
  const line = text.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Cabecera de un `.jav`: tras BOM y espacios empieza por `{` y declara `"format": "jav"` en los primeros 4 KB. */
export function looksLikeJav(head: string): boolean {
  const text = (head.startsWith(BOM) ? head.slice(1) : head).slice(0, JAV_HEAD_BYTES).trimStart();
  // Acotada a 4 KB y sin cuantificadores anidados: sin riesgo de ReDoS.
  return text.startsWith("{") && /"format"\s*:\s*"jav"/.test(text);
}

/** «proyecto.jav» → «proyecto»; sin extensión, igual; una línea, ≤ 120; vacío → «Importado». */
export function javName(fileName: string): string {
  const name = oneLine(fileName.replace(/\.[^./\\]+$/, ""));
  return name || FALLBACK_NAME;
}

/** Nombre del archivo tal como se muestra en los avisos. */
const shownFile = (fileName: string): string => oneLine(fileName) || "sin nombre";

/** Separa por cabecera (como `splitSvgFiles`); usa `FileLike` de importFiles.ts. */
export async function splitJavFiles<F extends FileLike>(files: readonly F[]): Promise<{ javs: F[]; others: F[] }> {
  const out: { javs: F[]; others: F[] } = { javs: [], others: [] };
  for (const file of files) {
    let head = "";
    try {
      head = await file.slice(0, JAV_HEAD_BYTES).text();
    } catch {
      head = "";
    }
    (looksLikeJav(head) ? out.javs : out.others).push(file);
  }
  return out;
}

export interface JavFailure {
  file: string;
  reason: string;
}

/**
 * Comprueba y lee un archivo: tamaño (sin leer), cabecera (si `checkHead`) y conexión antes de leerlo entero.
 * Devuelve el texto sin BOM o el motivo del fallo.
 */
export async function readJavFile(file: FileLike, checkHead: boolean): Promise<{ text: string } | { reason: string }> {
  if (file.size > MAX_JAV_FILE_BYTES) return { reason: REASON_TOO_BIG };
  if (checkHead) {
    let head = "";
    try {
      head = await file.slice(0, JAV_HEAD_BYTES).text();
    } catch {
      return { reason: REASON_UNREADABLE };
    }
    if (!looksLikeJav(head)) return { reason: REASON_NOT_JAV };
  }
  // Sin conexión no tiene sentido leer 20 MB que no se van a poder enviar.
  if (!useEditor.getState().connected) return { reason: REASON_OFFLINE };
  try {
    const text = await file.text();
    return { text: text.startsWith(BOM) ? text.slice(1) : text };
  } catch {
    return { reason: REASON_UNREADABLE };
  }
}

const valuesWord = (n: number) => (n === 1 ? "1 valor no válido descartado" : `${n} valores no válidos descartados`);
const droppedWord = (n: number) => (n === 1 ? "1 valor descartado" : `${n} valores descartados`);

/** Lista del `tip`: máx. 20 valores en total; con varios documentos, una cabecera por documento. */
function droppedTip(done: readonly ImportedDocument[]): string | undefined {
  const withDrops = done.filter((d) => d.droppedCount > 0);
  if (withDrops.length === 0) return undefined;
  const lines = ["Valores descartados:"];
  let budget = TIP_VALUES;
  for (const doc of withDrops) {
    if (done.length > 1) lines.push(`${oneLine(doc.name)}: ${droppedWord(doc.droppedCount)}`);
    const shown = doc.dropped.slice(0, budget);
    budget -= shown.length;
    lines.push(...shown.map((v) => oneLine(v)));
    const rest = doc.droppedCount - shown.length;
    if (rest > 0) lines.push(`y ${rest} más`);
  }
  return lines.join("\n");
}

/** Mensaje y tip del aviso de éxito (o null si no entró ninguno), con duración 4000/8000. */
export function importSummary(done: readonly ImportedDocument[]): { message: string; tip?: string; duration: number } | null {
  const last = done[done.length - 1];
  if (!last) return null;
  const dropped = done.reduce((n, d) => n + d.droppedCount, 0);
  const head = done.length === 1 ? `Documento importado: «${oneLine(last.name)}»` : `${done.length} documentos importados · abierto «${oneLine(last.name)}»`;
  const message = dropped > 0 ? `${head} · ${valuesWord(dropped)}` : head;
  const tip = droppedTip(done);
  return tip ? { message, tip, duration: 8000 } : { message, duration: 4000 };
}

/** Texto del aviso rojo (o null sin errores). */
export function failureSummary(failures: readonly JavFailure[]): string | null {
  if (failures.length === 0) return null;
  if (failures.length === 1) return `No se pudo importar «${shownFile(failures[0]!.file)}»: ${oneLine(failures[0]!.reason, REASON_MAX)}`;
  const list = failures.map((f) => `«${shownFile(f.file)}» (${oneLine(f.reason, REASON_MAX)})`).join(" · ");
  return `No se pudieron importar ${failures.length} archivos: ${list}`;
}

export function ignoredMessage(count: number): string {
  return count === 1
    ? "Se ignoró 1 archivo que no es .jav. Suéltalo por separado."
    : `Se ignoraron ${count} archivos que no son .jav. Suéltalos por separado.`;
}

/** Texto del aviso de progreso. */
export function progressMessage(index: number, total: number, fileName: string): string {
  const name = `«${shownFile(fileName)}»`;
  return total > 1 ? `Importando ${index + 1} de ${total}: ${name}…` : `Importando ${name}…`;
}

let importing = false;
const importingListeners = new Set<() => void>();

function setImporting(value: boolean) {
  if (importing === value) return;
  importing = value;
  importingListeners.forEach((fn) => fn());
}

/** Estado «importando» para el menú (sin tocar store.ts). */
export function isImportingJav(): boolean {
  return importing;
}

export function onImportingJav(fn: () => void): () => void {
  importingListeners.add(fn);
  return () => void importingListeners.delete(fn);
}

/**
 * Flujo completo de D3: topes, lectura de uno en uno, progreso a los 300 ms, `importDocumentText`, avisos.
 * `source: "menu"` da «no es un documento .jav» a lo que no lo parece; `"drop"` solo recibe los ya separados.
 */
export async function importJavFiles(files: readonly File[], source: "menu" | "drop"): Promise<void> {
  if (files.length === 0) return;
  if (importing) {
    showError(IMPORT_BUSY);
    return;
  }
  if (files.length > MAX_JAV_FILES) {
    showError(TOO_MANY_JAV);
    return;
  }
  setImporting(true);
  const done: ImportedDocument[] = [];
  const failures: JavFailure[] = [];
  let current = progressMessage(0, files.length, files[0]!.name);
  // Objeto, no `let`: el temporizador lo escribe y TypeScript no sigue asignaciones dentro de callbacks.
  const progress: { id: string | null } = { id: null };
  const showProgress = () => {
    progress.id = pushToast({ message: current, tone: "info", actions: [], duration: 0, group: IMPORT_TOAST_GROUP });
  };
  const timer = setTimeout(showProgress, PROGRESS_DELAY_MS);
  try {
    for (const [i, file] of files.entries()) {
      current = progressMessage(i, files.length, file.name);
      if (progress.id) showProgress();
      const read = await readJavFile(file, source === "menu");
      if ("reason" in read) {
        failures.push({ file: file.name, reason: read.reason });
        continue;
      }
      try {
        done.push(await importDocumentText(read.text, javName(file.name)));
      } catch (err) {
        failures.push({ file: file.name, reason: err instanceof Error && err.message ? err.message : String(err) });
      }
    }
  } finally {
    clearTimeout(timer);
    setImporting(false);
  }
  const summary = importSummary(done);
  if (summary) pushToast({ ...summary, tone: "info", actions: [], group: IMPORT_TOAST_GROUP });
  else if (progress.id) dismissToast(progress.id);
  // Uno solo al final con todos: `showError` muestra un aviso rojo cada vez.
  const failed = failureSummary(failures);
  if (failed) showError(failed);
}

/** Aviso de «Se ignoró N archivos…» al soltar `.jav` junto con otros archivos. */
export function showIgnored(count: number): void {
  if (count > 0) pushToast({ message: ignoredMessage(count), tone: "info", actions: [], duration: 6000, group: IGNORED_TOAST_GROUP });
}
