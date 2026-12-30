import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { RECEIPT_LIMITS, ReceiptSchema, type HandoffReceipt } from "../../core/handoff/receipts.ts";

/**
 * Historial privado de recibos de entrega por documento (U3 · KTD9), fuera del `.jav` y de `server/storage`.
 * Un archivo 0600 por documento (nombre = huella del id) en una carpeta 0700; escritura atómica y en serie.
 * La vigencia no se guarda: la decide quien consulta comparando con la revisión actual, que cambia con cada
 * commit, deshacer y reinicio. Así un recibo antiguo nunca vuelve a ser vigente.
 */
export interface ReceiptStoreOptions {
  dir: string;
  now?: () => number;
  log?: (message: string) => void;
}

const FileSchema = z.object({ version: z.literal(1), receipts: z.array(z.unknown()).max(RECEIPT_LIMITS.perDocument * 2) });

export function createReceiptStore({ dir, now = Date.now, log = console.warn }: ReceiptStoreOptions) {
  const queues = new Map<string, Promise<unknown>>();
  const fileOf = (docId: string) => join(dir, `${createHash("sha256").update(docId).digest("hex")}.json`);

  async function read(docId: string): Promise<HandoffReceipt[]> {
    const path = fileOf(docId);
    let handle;
    try {
      const st = await lstat(path);
      if (!st.isFile() || st.size > RECEIPT_LIMITS.fileBytes) return [];
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const parsed = FileSchema.safeParse(JSON.parse(await handle.readFile("utf8")));
      if (!parsed.success) return [];
      // Entradas ajenas o de otro documento se descartan una a una: el archivo es dato, no autoridad.
      return parsed.data.receipts.flatMap((raw) => {
        const entry = ReceiptSchema.safeParse(raw);
        return entry.success && entry.data.docId === docId ? [entry.data] : [];
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log("[jav] recibos de entrega ignorados (archivo ilegible)");
      return [];
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  async function write(docId: string, receipts: HandoffReceipt[]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error("La carpeta privada de recibos no es válida.");
    await chmod(dir, 0o700);
    const tmp = join(dir, `.${randomBytes(6).toString("hex")}.tmp`);
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await handle.writeFile(JSON.stringify({ version: 1, receipts }) + "\n", "utf8");
      await handle.sync();
      await handle.close();
      await rename(tmp, fileOf(docId));
    } catch (error) {
      await handle.close().catch(() => {});
      await unlink(tmp).catch(() => {});
      throw error;
    }
  }

  /** Cada documento se modifica en serie: leer, cambiar y escribir sin carreras entre recibos y aceptaciones. */
  function serial<T>(docId: string, work: () => Promise<T>): Promise<T> {
    const run = (queues.get(docId) ?? Promise.resolve()).catch(() => {}).then(work);
    const tail = run.catch(() => {});
    queues.set(docId, tail);
    void tail.then(() => { if (queues.get(docId) === tail) queues.delete(docId); });
    return run;
  }

  return {
    list: (docId: string) => read(docId),
    record(entry: Omit<HandoffReceipt, "version" | "id" | "at" | "accepted">) {
      return serial(entry.docId, async () => {
        const receipt = ReceiptSchema.parse({ ...entry, version: 1, id: randomUUID(), at: now() });
        const kept = [receipt, ...(await read(entry.docId))].slice(0, RECEIPT_LIMITS.perDocument);
        await write(entry.docId, kept);
        return receipt;
      });
    },
    /** `check` revalida dentro de la cola (revisión vigente, recibo esperado); lanza si no procede. */
    accept(docId: string, receiptId: string, check: (receipt: HandoffReceipt) => void) {
      return serial(docId, async () => {
        const receipts = await read(docId);
        const receipt = receipts.find((r) => r.id === receiptId);
        if (!receipt) throw Error("El recibo ya no existe. Actualiza el estado de la entrega.");
        if (receipt.accepted) throw Error("Este recibo ya está aceptado.");
        check(receipt);
        receipt.accepted = { at: now(), withDifferences: receipt.status !== "match" };
        await write(docId, receipts);
        return receipt;
      });
    },
  };
}

export type ReceiptStore = ReturnType<typeof createReceiptStore>;
