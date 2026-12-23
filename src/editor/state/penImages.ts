import { treeIndex } from "../../core/model/treeIndex.ts";
import { paintsOf } from "../../core/model/paints.ts";
import type { NodeInput } from "../../core/model/schema.ts";
import { oneLine } from "../../core/model/text.ts";
import type { JavDocument } from "../../core/model/types.ts";
import type { Op } from "../../core/operations/ops.ts";
import { prepareImage, FIG_IMAGE_LIMITS } from "../services/figImages.ts";
import { PEN_IMAGE_LIMITS, penImageName, type PreparedPenImage } from "../services/penPaste.ts";

/**
 * Imágenes de un pegado de Pen (spec 064 · Imágenes). Los bytes no viajan en el portapapeles: tras pegar, la
 * persona elige la carpeta donde están (o la del .pen: se miran sus subcarpetas) y aquí se emparejan por **nombre
 * de archivo** (último segmento de la `url`; las carpetas solo desempatan, nunca se abre una ruta), se comprueban por bytes (`prepareImage`: `sniffImage`, ≤ 32 MB, ≤ 3 MB o recomprimida)
 * y se colocan en un único lote. Este módulo es puro (sin store ni socket); el flujo con el editor está en
 * `importPen.ts`.
 */

export const PEN_FOLDER_LIMITS = {
  /** Entradas que se miran entre la carpeta y sus subcarpetas (archivos y carpetas). */
  maxEntries: 2000,
  /** Niveles de subcarpetas bajo la elegida (Pen guarda las imágenes en `./images/` o similares). */
  maxDepth: 4,
  /** Archivo más grande que se lee. */
  maxFileBytes: FIG_IMAGE_LIMITS.maxFileBytes,
  /** `data:` sumados de todas las imágenes leídas. */
  maxTotalChars: PEN_IMAGE_LIMITS.budgetChars,
} as const;

/** Lo mínimo de un `File`. */
export interface PenFileLike {
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}
/**
 * Lo mínimo de una entrada de `FileSystemDirectoryHandle.values()` (los enlaces simbólicos no se exponen). Una
 * subcarpeta es a su vez un `PenDirHandle` (sin `values`, no se recorre).
 */
export type PenDirEntry = { kind: "file"; name: string; getFile(): Promise<PenFileLike> } | { kind: "directory"; name: string; values?(): AsyncIterable<PenDirEntry> };
export interface PenDirHandle {
  values(): AsyncIterable<PenDirEntry>;
}

export interface PenFolderResult {
  /** Nombre de archivo en minúsculas → imagen preparada. */
  images: Map<string, PreparedPenImage>;
  /** Nombres pedidos que no están en la carpeta. */
  missing: string[];
  /** Están, pero no son PNG/JPEG/WebP/GIF, no se pudieron leer o reducir, o pasan de los topes. */
  rejected: string[];
}

export type PrepareImage = (bytes: Uint8Array) => Promise<PreparedPenImage | null>;

/** Carpetas de una `url` de Pen en minúsculas, de dentro afuera (`./images/a/x.png` → `["a", "images"]`). */
function urlDirs(url: string): string[] {
  let end = url.length;
  for (const c of ["?", "#"]) {
    const i = url.indexOf(c);
    if (i >= 0 && i < end) end = i;
  }
  const parts = url.slice(0, Math.min(end, PEN_IMAGE_LIMITS.maxUrlChars)).split(/[/\\]/);
  parts.pop();
  return parts.reverse().slice(0, PEN_FOLDER_LIMITS.maxDepth).map((p) => penImageName(p) ?? "");
}

/** Cuántas carpetas finales de la ruta del archivo coinciden con las de la `url` (desempate entre homónimos). */
function suffixScore(fileDirs: readonly string[], wantDirs: readonly string[]): number {
  let n = 0;
  while (n < fileDirs.length && n < wantDirs.length && fileDirs[fileDirs.length - 1 - n] === wantDirs[n]) n++;
  return n;
}

type Candidate = { dirs: string[]; getFile(): Promise<PenFileLike> };

/**
 * Lee de `dir` y de sus subcarpetas (≤ `maxDepth` niveles, ≤ `maxEntries` entradas en total, en anchura) las
 * imágenes cuyo nombre de archivo coincide con el de alguna `url`. Con varios archivos del mismo nombre gana el
 * cuya ruta comparte más carpetas finales con la `url` (y, a igualdad, el menos profundo). El tamaño se comprueba
 * antes de leer; el tipo, por los bytes.
 */
export async function readPenImageFolder(dir: PenDirHandle, urls: readonly string[], prepare: PrepareImage = (b) => prepareImage(b)): Promise<PenFolderResult> {
  const wanted = new Map<string, string[]>();
  for (const url of urls) {
    const name = penImageName(url);
    if (name && !wanted.has(name) && wanted.size < PEN_IMAGE_LIMITS.maxImages) wanted.set(name, urlDirs(url));
  }
  const best = new Map<string, Candidate & { score: number }>();
  let entries = 0;
  const queue: { handle: PenDirHandle; dirs: string[] }[] = [{ handle: dir, dirs: [] }];
  walk: for (let q = 0; q < queue.length; q++) {
    const { handle, dirs } = queue[q]!;
    for await (const entry of handle.values()) {
      if (++entries > PEN_FOLDER_LIMITS.maxEntries) break walk;
      if (typeof entry.name !== "string") continue;
      // El nombre pasa por el mismo filtro que el de la `url`: nunca una ruta ni `..`.
      const name = penImageName(entry.name);
      if (!name) continue;
      if (entry.kind === "directory") {
        const values = entry.values;
        if (typeof values === "function" && dirs.length < PEN_FOLDER_LIMITS.maxDepth) queue.push({ handle: { values: () => values.call(entry) }, dirs: [...dirs, name] });
        continue;
      }
      if (entry.kind !== "file" || !wanted.has(name)) continue;
      const score = suffixScore(dirs, wanted.get(name)!);
      const prev = best.get(name);
      // La anchura garantiza que, a igual puntuación, el primero visto es el menos profundo.
      if (!prev || score > prev.score) best.set(name, { dirs, getFile: () => entry.getFile(), score });
    }
  }
  const images = new Map<string, PreparedPenImage>();
  const rejected: string[] = [];
  let total = 0;
  for (const [name, c] of best) {
    let prepared: PreparedPenImage | null = null;
    try {
      const file = await c.getFile();
      if (file.size <= PEN_FOLDER_LIMITS.maxFileBytes) prepared = await prepare(new Uint8Array(await file.arrayBuffer()));
    } catch {
      prepared = null;
    }
    if (!prepared || total + prepared.src.length > PEN_FOLDER_LIMITS.maxTotalChars) {
      rejected.push(name);
      continue;
    }
    total += prepared.src.length;
    images.set(name, prepared);
  }
  const missing = [...wanted.keys()].filter((n) => !images.has(n) && !rejected.includes(n));
  return { images, missing, rejected };
}

/** Lo mínimo de un `File` elegido con `<input webkitdirectory>` (respaldo sin `showDirectoryPicker`). */
export interface PenPickedFile extends PenFileLike {
  name: string;
  /** `carpeta/sub/archivo.png`, relativo a la carpeta elegida. */
  webkitRelativePath: string;
}

/**
 * Archivos de `<input webkitdirectory>` → el mismo `PenDirHandle` que da `showDirectoryPicker`, para leerlos con
 * `readPenImageFolder` (mismos topes y filtros). El primer segmento de la ruta es la carpeta elegida.
 */
export function penDirFromFiles(files: readonly PenPickedFile[]): PenDirHandle {
  type Node = { dirs: Map<string, Node>; files: PenPickedFile[] };
  const root: Node = { dirs: new Map(), files: [] };
  for (const f of files.slice(0, PEN_FOLDER_LIMITS.maxEntries)) {
    const parts = (typeof f.webkitRelativePath === "string" && f.webkitRelativePath ? f.webkitRelativePath : f.name).split("/").slice(1, -1);
    let node = root;
    for (const p of parts.slice(0, PEN_FOLDER_LIMITS.maxDepth)) {
      let next = node.dirs.get(p);
      if (!next) node.dirs.set(p, (next = { dirs: new Map(), files: [] }));
      node = next;
    }
    if (parts.length <= PEN_FOLDER_LIMITS.maxDepth) node.files.push(f);
  }
  const handle = (node: Node): PenDirHandle => ({
    async *values() {
      for (const f of node.files) yield { kind: "file", name: f.name, getFile: async () => f };
      for (const [name, sub] of node.dirs) yield { kind: "directory", name, values: () => handle(sub).values() };
    },
  });
  return handle(root);
}

/** JSON con las claves ordenadas: el servidor puede devolver las mismas pinturas con otro orden de claves. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (typeof v === "object" && v !== null) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableJson(o[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

const fillKey = (fill: NodeInput["fill"]): string => stableJson(paintsOf(fill));
const hasImage = (fill: NodeInput["fill"]): boolean => paintsOf(fill).some((p) => p.type === "image");
/** Props de un nodo `image` que dependen de la imagen. */
const IMAGE_NODE_KEYS = ["src", "fit", "crop"] as const;

export interface PenImagePlan {
  ops: Op[];
  /** Capas que ahora llevan imagen. */
  applied: number;
  /** Capas que se borraron o cambiaron de relleno desde el pegado (no se pisan). */
  stale: number;
}

/**
 * Compara el árbol pegado (con los ids que puso el editor) con la misma conversión hecha con las imágenes y
 * devuelve un `update` por capa cuyo relleno ganó una imagen. Solo se toca lo que sigue como se pegó: si la
 * persona cambió el relleno (o borró la capa), esa capa se cuenta en `stale` y no se pisa.
 */
export function planPenImageUpdates(pasted: NodeInput, withImages: NodeInput, doc: JavDocument): PenImagePlan {
  const plan: PenImagePlan = { ops: [], applied: 0, stale: 0 };
  const current = treeIndex(doc);
  const stack: [NodeInput, NodeInput][] = [[pasted, withImages]];
  while (stack.length > 0) {
    const [a, b] = stack.pop()!;
    // La estructura no depende de las imágenes; si no coincide, ese subárbol no se toca.
    if (a.type !== b.type) continue;
    const props: Record<string, unknown> = {};
    const expected: Record<string, string> = {};
    if (hasImage(b.fill) && fillKey(a.fill) !== fillKey(b.fill)) {
      props.fill = b.fill;
      expected.fill = fillKey(a.fill);
    }
    if (a.type === "image") {
      for (const k of IMAGE_NODE_KEYS) {
        if (b[k] !== undefined && stableJson(a[k]) !== stableJson(b[k])) {
          props[k] = b[k];
          expected[k] = stableJson(a[k]);
        }
      }
      // Un rectángulo recortado pegado sin carpeta lleva el marcador gris como `fill`; con su imagen, la
      // reconversión ya no lo trae: se quita (`null`) para que no asome detrás de una imagen con transparencia.
      if (props.src !== undefined && props.fill === undefined && fillKey(a.fill) !== fillKey(b.fill)) {
        props.fill = b.fill ?? null;
        expected.fill = fillKey(a.fill);
      }
    }
    if (Object.keys(props).length > 0 && typeof a.id === "string") {
      const cur = current.node(a.id);
      const same =
        !!cur &&
        cur.type === a.type &&
        Object.entries(expected).every(([k, v]) => (k === "fill" ? fillKey(cur.fill) : stableJson(cur[k as keyof typeof cur])) === v);
      if (same) {
        plan.ops.push({ op: "update", id: a.id, props });
        plan.applied++;
      } else plan.stale++;
    }
    const ka = a.children ?? [];
    const kb = b.children ?? [];
    if (ka.length === kb.length) for (let i = 0; i < ka.length; i++) stack.push([ka[i]!, kb[i]!]);
  }
  return plan;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** Resumen tras aplicar: «Imágenes de Pen: 3 capas con imagen · 1 no encontrada…», con los nombres en el `tip`. */
export function penImagesSummary(plan: Pick<PenImagePlan, "applied" | "stale">, folder: Pick<PenFolderResult, "missing" | "rejected">): { message: string; tip?: string } {
  const parts = [`Imágenes de Pen: ${count(plan.applied, "capa con imagen", "capas con imagen")}`];
  if (folder.missing.length) parts.push(`${count(folder.missing.length, "no encontrada", "no encontradas")} en la carpeta`);
  if (folder.rejected.length) parts.push(`${count(folder.rejected.length, "no válida o demasiado grande", "no válidas o demasiado grandes")}`);
  if (plan.stale) parts.push(`${count(plan.stale, "capa cambió", "capas cambiaron")} desde el pegado y no se tocó`);
  const tips: string[] = [];
  if (folder.missing.length) tips.push(`No encontradas: ${folder.missing.slice(0, 20).map((n) => oneLine(n, 80)).join(", ")}`);
  if (folder.rejected.length) tips.push(`No válidas: ${folder.rejected.slice(0, 20).map((n) => oneLine(n, 80)).join(", ")}`);
  return tips.length ? { message: parts.join(" · "), tip: tips.join("\n") } : { message: parts.join(" · ") };
}
