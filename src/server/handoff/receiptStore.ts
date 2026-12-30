import { createHash, randomBytes, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, open, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { MAX_REQUIREMENT_CHECKS, RECEIPT_LIMITS, ReceiptSchema, RequirementCheckSchema, type HandoffReceipt, type RequirementCheck } from "../../core/handoff/receipts.ts";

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

// `checks` (U11) es opcional: un archivo anterior sin él sigue siendo válido.
const FileSchema = z.object({
  version: z.literal(1),
  receipts: z.array(z.unknown()).max(RECEIPT_LIMITS.perDocument * 2),
  checks: z.array(z.unknown()).max(MAX_REQUIREMENT_CHECKS * 2).optional(),
});
interface Entries { receipts: HandoffReceipt[]; checks: RequirementCheck[] }
type CheckKey = Pick<RequirementCheck, "frameId" | "revision" | "requirementsKey" | "requirementId">;
const sameCheck = (a: CheckKey, b: CheckKey) =>
  a.frameId === b.frameId && a.revision === b.revision && a.requirementsKey === b.requirementsKey && a.requirementId === b.requirementId;

export function createReceiptStore({ dir, now = Date.now, log = console.warn }: ReceiptStoreOptions) {
  const queues = new Map<string, Promise<unknown>>();
  const fileOf = (docId: string) => join(dir, `${createHash("sha256").update(docId).digest("hex")}.json`);

  async function read(docId: string): Promise<Entries> {
    const path = fileOf(docId);
    const empty: Entries = { receipts: [], checks: [] };
    let handle;
    try {
      const st = await lstat(path);
      if (!st.isFile() || st.size > RECEIPT_LIMITS.fileBytes) return empty;
      handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const parsed = FileSchema.safeParse(JSON.parse(await handle.readFile("utf8")));
      if (!parsed.success) return empty;
      // Entradas ajenas o de otro documento se descartan una a una: el archivo es dato, no autoridad.
      const own = <T extends { docId: string }>(list: unknown[] | undefined, schema: z.ZodType<T>) =>
        (list ?? []).flatMap((raw) => {
          const entry = schema.safeParse(raw);
          return entry.success && entry.data.docId === docId ? [entry.data] : [];
        });
      return { receipts: own(parsed.data.receipts, ReceiptSchema), checks: own(parsed.data.checks, RequirementCheckSchema) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") log("[jav] recibos de entrega ignorados (archivo ilegible)");
      return empty;
    } finally {
      await handle?.close().catch(() => {});
    }
  }

  async function write(docId: string, { receipts, checks }: Entries) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const st = await lstat(dir);
    if (!st.isDirectory() || st.isSymbolicLink()) throw Error("La carpeta privada de recibos no es válida.");
    await chmod(dir, 0o700);
    const tmp = join(dir, `.${randomBytes(6).toString("hex")}.tmp`);
    const handle = await open(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    try {
      await handle.writeFile(JSON.stringify({ version: 1, receipts, ...(checks.length && { checks }) }) + "\n", "utf8");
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
    list: async (docId: string) => (await read(docId)).receipts,
    checks: async (docId: string) => (await read(docId)).checks,
    record(entry: Omit<HandoffReceipt, "version" | "id" | "at" | "accepted">) {
      return serial(entry.docId, async () => {
        const receipt = ReceiptSchema.parse({ ...entry, version: 1, id: randomUUID(), at: now() });
        const current = await read(entry.docId);
        await write(entry.docId, { ...current, receipts: [receipt, ...current.receipts].slice(0, RECEIPT_LIMITS.perDocument) });
        return receipt;
      });
    },
    /**
     * U11 · comprobación humana de un requisito. `validate` revalida dentro de la cola (y del candado del documento
     * que abre quien llama); lanza si no procede. Una comprobación vigente repetida se rechaza.
     */
    checkRequirement(entry: Omit<RequirementCheck, "version" | "at">, validate: () => void) {
      return serial(entry.docId, async () => {
        const current = await read(entry.docId);
        if (current.checks.some((c) => sameCheck(c, entry))) throw Error("Este requisito ya está comprobado en esta revisión.");
        validate();
        const check = RequirementCheckSchema.parse({ ...entry, version: 1, at: now() });
        await write(entry.docId, { ...current, checks: [check, ...current.checks].slice(0, MAX_REQUIREMENT_CHECKS) });
        return check;
      });
    },
    /** U11 · retirar una comprobación vigente marcada por error. Las históricas no se tocan: son registro. */
    withdrawRequirement(entry: Omit<RequirementCheck, "version" | "at">, validate: () => void) {
      return serial(entry.docId, async () => {
        const current = await read(entry.docId);
        if (!current.checks.some((c) => sameCheck(c, entry))) throw Error("No hay una comprobación vigente de este requisito para retirar.");
        validate();
        await write(entry.docId, { ...current, checks: current.checks.filter((c) => !sameCheck(c, entry)) });
      });
    },
    /** `check` revalida dentro de la cola (revisión vigente, recibo esperado); lanza si no procede. */
    accept(docId: string, receiptId: string, check: (receipt: HandoffReceipt) => void) {
      return serial(docId, async () => {
        const entries = await read(docId);
        const receipt = entries.receipts.find((r) => r.id === receiptId);
        if (!receipt) throw Error("El recibo ya no existe. Actualiza el estado de la entrega.");
        if (receipt.accepted) throw Error("Este recibo ya está aceptado.");
        check(receipt);
        receipt.accepted = { at: now(), withDifferences: receipt.status !== "match" };
        await write(docId, entries);
        return receipt;
      });
    },
  };
}

export type ReceiptStore = ReturnType<typeof createReceiptStore>;
