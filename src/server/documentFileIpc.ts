import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isDocumentId } from "../core/model/documentName.ts";

const requestFields = {
  type: z.literal("jav:document-file"),
  ref: z.uuid(),
  id: z.string().refine(isDocumentId),
};

export const DocumentFileRequest = z.discriminatedUnion("action", [
  z.strictObject({ ...requestFields, action: z.literal("reveal") }),
  z.strictObject({ ...requestFields, action: z.literal("trash"), signature: z.string().min(1).max(128) }),
]);

type DocumentFileInput =
  | { action: "reveal"; id: string }
  | { action: "trash"; id: string; signature: string };

const DocumentFileReply = z.strictObject({
  type: z.literal("jav:document-file-result"),
  ref: z.uuid(),
  ok: z.boolean(),
});

export function createDesktopDocumentChannel(ipc: Pick<NodeJS.Process, "connected" | "send"> = process) {
  const pending = new Map<string, (ok: boolean) => void>();

  const available = () => ipc.connected === true && !!ipc.send;

  function request(input: DocumentFileInput): Promise<void> {
    return new Promise((resolve, reject) => {
      if (!available() || !ipc.send || pending.size >= 4) {
        reject(new Error("El puente de documentos del escritorio no está disponible."));
        return;
      }
      const ref = randomUUID();
      const finish = (ok: boolean) => {
        if (!pending.delete(ref)) return;
        if (ok) resolve();
        else reject(new Error("El escritorio no confirmó la operación de archivo."));
      };
      // La reserva del documento dura hasta la respuesta o la desconexión. Un plazo del WS no debe
      // permitir editar el archivo mientras la papelera todavía podría moverlo.
      pending.set(ref, finish);
      try {
        ipc.send({ type: "jav:document-file", ref, ...input }, (error: Error | null) => {
          if (error) finish(false);
        });
      } catch {
        finish(false);
      }
    });
  }

  return {
    available,
    trash: (id: string, signature: string) => request({ action: "trash", id, signature }),
    reveal: (id: string) => request({ action: "reveal", id }),
    receive(message: unknown) {
      const reply = DocumentFileReply.safeParse(message);
      if (reply.success) pending.get(reply.data.ref)?.(reply.data.ok);
    },
    disconnect() {
      for (const finish of pending.values()) finish(false);
    },
  };
}
