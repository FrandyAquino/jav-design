import { DOCUMENT_FILE_ID_RE } from "../../core/model/documentName.ts";
import { createHash, randomBytes } from "node:crypto";
import { constants as fsConstants, type Stats } from "node:fs";
import { chmod, link, lstat, mkdir, open, readdir, rename, rm, unlink } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";
import { gunzip, gunzipSync, gzip } from "node:zlib";
import { SNAPSHOT_HASH_RE } from "../../core/model/history.ts";
import type { JavDocument } from "../../core/model/types.ts";
import { COMPACT_SNAPSHOT_MARK, compactSnapshotText, docText } from "./docSerializer.ts";
import { parseHistoryIndex, type HistoryIndex } from "./historyIndex.ts";
import { readCapped, readCappedSync } from "./regularFile.ts";

/**
 * Sprint 7 · archivos del historial persistente (`<documentos>/.jav-history/<id>/`), privados (carpetas 0700,
 * archivos 0600):
 *
 * - `index.json`: pilas de deshacer/rehacer, versiones y avisos (`historyIndex.ts`).
 * - `snap/<sha256>.json.gz`: instantáneas completas, inmutables y direccionadas por contenido. Un paso repetido
 *   (deshacer/rehacer/versión del mismo estado) se guarda una vez; una instantánea dañada solo afecta a su paso.
 *   La huella es siempre la del texto del `.jav` (indentado). Fase 5: las de Jav se guardan en JSON compacto con la
 *   cabecera `COMPACT_SNAPSHOT_MARK` (≈ 1/3 del texto, 0,67× comprimidas); al leerlas se reconstruye el texto
 *   indentado y se comprueba su huella. Las antiguas (texto indentado tal cual) y los cambios externos (bytes del
 *   archivo tal cual, que no tienen por qué ser canónicos) se leen y se escriben como siempre.
 * - `damaged/*.jav`: copias de archivos de documento dañados que se sustituyeron por la última versión buena.
 * - `<n>.hold`: enlace duro al `.jav` que una publicación desplaza (`publish`); vive solo durante la publicación, salvo
 *   que contenga un cambio externo desplazado o se corte el proceso (al abrir se conserva como versión).
 *
 * Nada aquí sigue enlaces simbólicos: carpetas comprobadas con `lstat`, archivos abiertos con `O_NOFOLLOW` y con
 * tope de bytes antes y después de descomprimir. Escrituras atómicas (temporal + `sync` + `rename` + `sync` de la
 * carpeta cuando la plataforma lo permite).
 */

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

export const HISTORY_DIR = ".jav-history";
const SNAP_FILE_RE = /^([0-9a-f]{64})\.json\.gz$/;
/** Enlace del `.jav` desplazado durante una publicación (`publish`). */
const HOLD_RE = /^[0-9a-f]{12}\.hold$/;
/** Tope del índice: 160 entradas cortas caben de sobra. */
const MAX_INDEX_BYTES = 4 * 1024 * 1024;
/** Copias de archivos dañados por documento. */
const MAX_DAMAGED = 3;
const NOFOLLOW = fsConstants.O_NOFOLLOW ?? 0;

export const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * Contenido de una instantánea nueva: `raw` = texto tal cual (cambios externos: sus bytes no tienen por qué ser los
 * canónicos y la huella es la suya); `gz` = ya comprimida en formato compacto (`DocumentSerializer`); `doc` = se
 * comprime aquí en formato compacto (fuera del hilo principal).
 */
export type SnapshotSource = { raw: string } | { gz: Uint8Array } | { doc: JavDocument };

/** Texto del `.jav` a partir del contenido descomprimido de una instantánea (compacta o antigua). */
function snapshotText(buf: Buffer, max: number): string {
  const text = buf.toString("utf8");
  if (!text.startsWith(COMPACT_SNAPSHOT_MARK)) return text;
  // El texto indentado nunca es más corto que el compacto: si este ya pasa el tope, ni se parsea ni se reindenta.
  if (buf.length > max) throw new Error("instantánea demasiado grande");
  const full = docText(JSON.parse(text.slice(COMPACT_SNAPSHOT_MARK.length)) as JavDocument);
  // Mismo tope que una instantánea antigua (que lo daba `maxOutputLength` sobre el texto indentado).
  if (Buffer.byteLength(full, "utf8") > max) throw new Error("instantánea demasiado grande");
  return full;
}

/**
 * Escritura atómica y duradera: temporal único (`O_EXCL`), `FileHandle.sync()`, `rename` sobre el destino y `sync`
 * de la carpeta. Node documenta `sync` (fsync) pero no garantiza que `rename` sea duradero ante un corte de luz:
 * el `sync` de la carpeta es lo que lo hace en Linux/macOS; en Windows abrir una carpeta falla y se omite.
 */
export async function writeFileDurable(file: string, data: string | Uint8Array, mode = 0o666): Promise<void> {
  const tmp = await writeTemp(file, data, mode);
  try {
    await rename(tmp, file);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
  await syncDir(dirname(file));
}

/** Temporal único junto a `file`, ya sincronizado (`O_EXCL`, sin seguir enlaces). Devuelve su ruta. */
async function writeTemp(file: string, data: string | Uint8Array, mode: number): Promise<string> {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  const handle = await open(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | NOFOLLOW, mode);
  try {
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
  return tmp;
}

/** Crea un archivo completo sin sustituir un archivo que otro proceso haya creado mientras tanto. */
export async function publishNewDocument(file: string, text: string, guard: () => void): Promise<string> {
  const temp = await writeTemp(file, text, 0o666);
  let written: Stats;
  try {
    written = await lstat(temp);
    guard();
    await link(temp, file);
  } finally {
    await unlink(temp).catch(() => {});
  }
  await syncDir(dirname(file));
  const current = await lstat(file).catch(() => null);
  // El enlace cambia el ctime. Si el archivo ya no es el nuestro, nunca se adopta la firma ajena.
  return current && current.ino === written.ino && current.size === written.size && current.mtimeMs === written.mtimeMs
    ? statSig(current) : statSig(written);
}

/** Firma barata de un archivo (`lstat`): `ino:size:mtimeMs:ctimeMs`. */
export const statSig = (info: { ino: number; size: number; mtimeMs: number; ctimeMs: number }): string =>
  `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;

/**
 * ¿Es el mismo contenido sin leerlo? Inodo, tamaño y `mtime`; sin `ctime`, porque enlazar o desenlazar el archivo
 * (lo que hace `publish` para apartarlo) cambia el `ctime` sin cambiar el contenido. Ante la duda se lee y se compara
 * la huella: esto solo evita lecturas.
 */
function sameContentSig(info: { ino: number; size: number; mtimeMs: number }, sig: string): boolean {
  const [ino, size, mtime] = sig.split(":");
  return String(info.ino) === ino && String(info.size) === size && String(info.mtimeMs) === mtime;
}

/** Lo que Jav sabe del `.jav` antes de sustituirlo (lo último que leyó o escribió, o el cambio externo ya guardado). */
export interface FileIdentity {
  hash: string;
  sig: string;
}

/** Contenido de un archivo observado durante la publicación (`raw` = `null` si no se pudo leer: no regular o enorme). */
export interface Observed {
  raw: Buffer | null;
  hash: string | null;
  sig: string | null;
}

export type PublishOutcome =
  /** Publicado. `displaced`: lo que había en el archivo justo antes ya no era lo esperado (se escribió en el hueco). */
  | { kind: "published"; sig: string | null; displaced: (Observed & { hold: string }) | null }
  /** No se publicó: el archivo ya no es el esperado. No se tocó. */
  | { kind: "conflict"; current: Observed };

async function syncDir(dir: string): Promise<void> {
  try {
    const handle = await open(dir, fsConstants.O_RDONLY);
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  } catch {
    // Windows (o un sistema de archivos que no lo admite): sin garantía extra.
  }
}

/** Lee (con tope y sin seguir enlaces) y resume un archivo; nunca lanza. */
async function observe(file: string, max: number): Promise<Observed> {
  const info = await lstat(file).catch(() => null);
  const raw = info?.isFile() ? await readCapped(file, max).catch(() => null) : null;
  return { raw, hash: raw ? createHash("sha256").update(raw).digest("hex") : null, sig: info?.isFile() ? statSig(info) : null };
}

export type IndexRead = { kind: "none" } | { kind: "ok"; index: HistoryIndex } | { kind: "corrupt" };

export class HistoryFiles {
  readonly root: string;

  /** `maxSnapshotBytes`: tope del texto de una instantánea (el mismo que el de un `.jav`) y de su forma comprimida. */
  constructor(docsDir: string, private maxSnapshotBytes: () => number) {
    this.root = join(docsDir, HISTORY_DIR);
  }

  private dirOf(id: string): string {
    if (!DOCUMENT_FILE_ID_RE.test(id)) throw new Error(`id de documento inválido: "${id}"`);
    return join(this.root, id);
  }

  private snapPath(id: string, hash: string): string {
    if (!SNAPSHOT_HASH_RE.test(hash)) throw new Error("huella de instantánea inválida");
    return join(this.dirOf(id), "snap", `${hash}.json.gz`);
  }

  /** Crea (o comprueba) una carpeta privada que no sea un enlace. */
  private async privateDir(path: string): Promise<void> {
    await mkdir(path, { mode: 0o700 }).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "EEXIST") throw err;
    });
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("la carpeta del historial no es una carpeta normal");
    if ((info.mode & 0o077) !== 0) await chmod(path, 0o700).catch(() => {});
  }

  async ensure(id: string): Promise<void> {
    await this.privateDir(this.root);
    await this.privateDir(this.dirOf(id));
    await this.privateDir(join(this.dirOf(id), "snap"));
  }

  /** ¿Hay carpeta de historial (de verdad, no un enlace) para `id`? */
  async exists(id: string): Promise<boolean> {
    const root = await lstat(this.root).catch(() => null);
    if (!root?.isDirectory()) return false;
    const info = await lstat(this.dirOf(id)).catch(() => null);
    return !!info?.isDirectory();
  }

  async readIndex(id: string): Promise<IndexRead> {
    if (!(await this.exists(id))) return { kind: "none" };
    const file = join(this.dirOf(id), "index.json");
    const info = await lstat(file).catch(() => null);
    if (!info) return { kind: "none" };
    const raw = await readCapped(file, MAX_INDEX_BYTES);
    const index = raw ? parseHistoryIndex(raw.toString("utf8"), id) : null;
    return index ? { kind: "ok", index } : { kind: "corrupt" };
  }

  async writeIndex(id: string, index: HistoryIndex): Promise<void> {
    await writeFileDurable(join(this.dirOf(id), "index.json"), JSON.stringify(index) + "\n", 0o600);
  }

  /** Instantáneas presentes (huella → bytes comprimidos). */
  async snapshots(id: string): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    const dir = join(this.dirOf(id), "snap");
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const name of names) {
      const m = SNAP_FILE_RE.exec(name);
      if (!m) continue;
      const info = await lstat(join(dir, name)).catch(() => null);
      if (info?.isFile()) out.set(m[1]!, info.size);
    }
    return out;
  }

  /** Guarda la instantánea si falta (comprimida). Devuelve sus bytes en disco. */
  async putSnapshot(id: string, hash: string, source: SnapshotSource, known: Map<string, number>): Promise<number> {
    const have = known.get(hash);
    if (have !== undefined) return have;
    const gz = "gz" in source
      ? source.gz
      : await gzipAsync(Buffer.from("raw" in source ? source.raw : compactSnapshotText(source.doc), "utf8"), { level: 6 });
    await writeFileDurable(this.snapPath(id, hash), gz, 0o600);
    known.set(hash, gz.length);
    return gz.length;
  }

  /** Texto de una instantánea, comprobado contra su huella; lanza si falta, pasa de tope o no coincide. */
  async readSnapshot(id: string, hash: string, maxBytes = this.maxSnapshotBytes()): Promise<string> {
    const max = Math.min(maxBytes, this.maxSnapshotBytes());
    const gz = await readCapped(this.snapPath(id, hash), max);
    if (!gz) throw new Error("instantánea ausente");
    const text = snapshotText(await gunzipAsync(gz, { maxOutputLength: max }), max);
    if (sha256(text) !== hash) throw new Error("instantánea alterada");
    return text;
  }

  /** Igual, síncrona: solo para deshacer/rehacer cuando la precarga aún no llegó (mantienen su contrato síncrono). */
  readSnapshotSync(id: string, hash: string): string {
    const max = this.maxSnapshotBytes();
    const gz = readCappedSync(this.snapPath(id, hash), max);
    if (!gz) throw new Error("instantánea ausente");
    const text = snapshotText(gunzipSync(gz, { maxOutputLength: max }), max);
    if (sha256(text) !== hash) throw new Error("instantánea alterada");
    return text;
  }

  async removeSnapshot(id: string, hash: string): Promise<void> {
    await unlink(this.snapPath(id, hash)).catch(() => {});
  }

  /** Copia privada de un archivo de documento dañado (se conservan las `MAX_DAMAGED` más recientes). */
  async keepDamaged(id: string, raw: Buffer | string): Promise<void> {
    await this.ensure(id);
    const dir = join(this.dirOf(id), "damaged");
    await this.privateDir(dir);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await writeFileDurable(join(dir, `${stamp}-${randomBytes(3).toString("hex")}.jav`), raw, 0o600);
    const names = (await readdir(dir)).filter((n) => n.endsWith(".jav")).sort();
    for (const old of names.slice(0, Math.max(0, names.length - MAX_DAMAGED))) await unlink(join(dir, old)).catch(() => {});
  }

  /**
   * Aparta la carpeta del historial (índice dañado): queda como `<id>.reset-<fecha>` (solo la más reciente) para
   * poder revisarla a mano; el documento empieza un historial nuevo.
   */
  async setAside(id: string): Promise<void> {
    const dir = this.dirOf(id);
    const names = await readdir(this.root).catch(() => [] as string[]);
    for (const n of names) if (n.startsWith(`${id}.reset-`)) await rm(join(this.root, n), { recursive: true, force: true }).catch(() => {});
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    await rename(dir, join(this.root, `${id}.reset-${stamp}`));
  }

  /** Borra todo lo del documento (historial, versiones, copias apartadas). `rm` no sigue enlaces. */
  async removeAll(id: string): Promise<void> {
    const dir = this.dirOf(id);
    const root = await lstat(this.root).catch(() => null);
    if (!root?.isDirectory()) return;
    await rm(dir, { recursive: true, force: true });
    const names = await readdir(this.root).catch(() => [] as string[]);
    for (const n of names) if (n.startsWith(`${id}.reset-`)) await rm(join(this.root, n), { recursive: true, force: true }).catch(() => {});
  }

  /**
   * Al arrancar: borra el historial de documentos que ya no existen (un borrado que cayó entre quitar el `.jav` y
   * su historial). Así un documento nuevo con el mismo id nunca hereda pasos ni versiones ajenos.
   */
  async sweep(live: ReadonlySet<string>): Promise<void> {
    const root = await lstat(this.root).catch(() => null);
    if (!root?.isDirectory()) return;
    for (const name of await readdir(this.root).catch(() => [] as string[])) {
      const id = name.includes(".reset-") ? name.slice(0, name.indexOf(".reset-")) : name;
      if (name.endsWith(".tmp")) {
        await unlink(join(this.root, name)).catch(() => {});
        continue;
      }
      if (!DOCUMENT_FILE_ID_RE.test(id) || live.has(id)) continue;
      await rm(join(this.root, name), { recursive: true, force: true }).catch(() => {});
    }
  }

  /**
   * Solo pruebas: se llama justo antes del `rename` que sustituye el `.jav`, con todas las comprobaciones hechas.
   * Permite simular un escritor externo en el hueco que ninguna comprobación portable cierra.
   */
  beforeReplace?: (file: string) => Promise<void> | void;

  /**
   * Sustituye `<id>.jav` por `data` **solo si** sigue siendo `expected` (o no existe), comprobado después de preparar
   * todo lo demás (instantáneas e índice). Pasos:
   *
   * 1. Temporal con `data`, sincronizado.
   * 2. Enlace duro del archivo actual en la carpeta privada del historial (`<n>.hold`, carpeta sincronizada): así el
   *    inodo que se va a desplazar sigue existiendo después del `rename`.
   * 3. Identidad del inodo enlazado contra `expected` (firma; si no cuadra, huella del contenido). Si cambió:
   *    `conflict`, sin tocar el archivo.
   * 4. El nombre sigue apuntando a ese inodo → `rename`.
   * 5. Si el inodo apartado cambió entre (3) y (5) (un escritor que reescribe en sitio), se devuelve `displaced` con
   *    la ruta de su copia: quien llama lo conserva y luego llama a `dropHold`. Si se cae antes, la copia sigue en
   *    disco y `holds()` la encuentra al abrir.
   *
   * No es exclusión mutua frente a otro proceso: un escritor que **sustituye** el nombre (`rename` propio) entre (4) y
   * el `rename` de Jav no queda apartado. Node no expone `RENAME_EXCHANGE`/`renamex_np`; ese hueco es de microsegundos
   * y es el límite residual documentado. Sin enlaces duros (otro volumen, sistema sin soporte) solo se hace (3).
   */
  async publish(id: string, file: string, data: string | Uint8Array, expected: FileIdentity | null, max: number): Promise<PublishOutcome> {
    let tmp: string | null = await writeTemp(file, data, 0o666);
    let hold: string | null = null;
    let keepHold = false;
    try {
      // Esta identidad corresponde a los bytes conocidos. Leer el nombre después del rename podría
      // observar ya otro escritor y asociar por error su firma con nuestra huella.
      const written = await lstat(tmp);
      let held: { ino: number; size: number; mtimeMs: number } | null = null;
      if (expected) {
        const current = await lstat(file).catch(() => null);
        if (current?.isFile()) {
          hold = await this.holdCopy(id, file);
          const seen = hold ?? file;
          const info = await lstat(seen).catch(() => null);
          if (!info?.isFile()) return { kind: "conflict", current: await observe(file, max) };
          if (!sameContentSig(info, expected.sig)) {
            const now = await observe(seen, max);
            if (now.hash !== expected.hash) return { kind: "conflict", current: hold ? await observe(file, max) : now };
          }
          held = info;
          // El nombre sigue siendo ese inodo justo antes de sustituirlo (estrecha el hueco; no lo cierra).
          const again = await lstat(file).catch(() => null);
          if (!again || again.ino !== info.ino) return { kind: "conflict", current: await observe(file, max) };
        }
      }
      await this.beforeReplace?.(file);
      await rename(tmp, file);
      tmp = null;
      await syncDir(dirname(file));
      // `rename` cambia el `ctime` del inodo (macOS, Linux): con la firma de antes, el guardado siguiente lo veía
      // como «quizá externo» y releía y resumía el archivo entero en el hilo principal. Solo se adopta la firma de
      // después si sigue siendo nuestro inodo con el mismo tamaño y `mtime` que escribimos; si no, la de antes (y el
      // guardado siguiente lee y compara la huella, como siempre).
      let sig = statSig(written);
      const after = await lstat(file).catch(() => null);
      if (after?.isFile() && after.ino === written.ino && after.size === written.size && after.mtimeMs === written.mtimeMs) sig = statSig(after);
      let displaced: (Observed & { hold: string }) | null = null;
      if (hold && held && expected) {
        const info = await lstat(hold).catch(() => null);
        if (!info || info.ino !== held.ino || info.size !== held.size || info.mtimeMs !== held.mtimeMs) {
          const now = await observe(hold, max);
          if (now.hash !== expected.hash) {
            displaced = { ...now, hold };
            keepHold = true;
          }
        }
      }
      return { kind: "published", sig, displaced };
    } finally {
      if (tmp) await unlink(tmp).catch(() => {});
      if (hold && !keepHold) await unlink(hold).catch(() => {});
    }
  }

  /** Enlace duro privado del archivo actual; `null` si no se puede (sin carpeta, otro volumen, sin soporte). */
  private async holdCopy(id: string, file: string): Promise<string | null> {
    if (!(await this.exists(id))) return null;
    const hold = join(this.dirOf(id), `${randomBytes(6).toString("hex")}.hold`);
    try {
      await link(file, hold);
    } catch {
      return null;
    }
    await syncDir(this.dirOf(id));
    return hold;
  }

  /** Copias apartadas que quedaron de una publicación cortada (o con un cambio desplazado aún sin conservar). */
  async holds(id: string): Promise<string[]> {
    if (!(await this.exists(id))) return [];
    const names = await readdir(this.dirOf(id)).catch(() => [] as string[]);
    return names.filter((n) => HOLD_RE.test(n)).map((n) => join(this.dirOf(id), n));
  }

  async readHold(path: string, max: number): Promise<Observed> {
    return observe(path, max);
  }

  async dropHold(path: string): Promise<void> {
    if (!HOLD_RE.test(basename(path))) return;
    await unlink(path).catch(() => {});
  }

  /** Temporales huérfanos de escrituras cortadas (dentro de la carpeta del documento). */
  async cleanTemps(id: string): Promise<void> {
    for (const sub of ["", "snap"]) {
      const dir = sub ? join(this.dirOf(id), sub) : this.dirOf(id);
      for (const name of await readdir(dir).catch(() => [] as string[])) {
        if (name.endsWith(".tmp")) await unlink(join(dir, name)).catch(() => {});
      }
    }
  }
}
