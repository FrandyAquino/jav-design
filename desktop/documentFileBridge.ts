import type { ChildProcess } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { DocumentFileRequest } from "../src/server/documentFileIpc.ts";
import { statSig } from "../src/server/storage/historyFiles.ts";

interface DocumentShell {
  trashItem(path: string): Promise<void>;
  showItemInFolder(path: string): void;
}

/** El padre fija el directorio de trabajo. El canal IPC acepta ids de documentos, nunca rutas. */
export function attachDocumentFileBridge(
  child: Pick<ChildProcess, "send" | "connected"> & { on(event: "message", listener: (message: unknown) => void): void },
  directory: string,
  shell: DocumentShell,
  mayRun: () => boolean,
) {
  const root = isAbsolute(directory) ? realpath(directory).catch(() => null) : Promise.resolve(null);

  async function operate(request: ReturnType<typeof DocumentFileRequest.parse>): Promise<boolean> {
    const base = await root;
    if (!base || base.startsWith("\\\\") || await realpath(directory) !== base) return false;
    const file = join(base, `${request.id}.jav`);
    if (await realpath(file) !== file) return false;
    const info = await lstat(file);
    if (!info.isFile() || !child.connected || !mayRun()) return false;
    if (request.action === "trash") {
      if (request.signature !== `${info.dev}:${statSig(info)}`) return false;
      await shell.trashItem(file);
    } else {
      shell.showItemInFolder(file);
    }
    return true;
  }

  child.on("message", (message: unknown) => {
    const request = DocumentFileRequest.safeParse(message);
    if (!request.success || !child.connected) return;
    const send = (ok: boolean) => {
      if (child.connected) child.send({ type: "jav:document-file-result", ref: request.data.ref, ok }, () => {});
    };
    void operate(request.data).then(send, () => send(false));
  });
}
