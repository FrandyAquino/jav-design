import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { attachDocumentFileBridge } from "../../desktop/documentFileBridge.ts";
import { createDesktopDocumentChannel } from "../../src/server/documentFileIpc.ts";
import { statSig } from "../../src/server/storage/historyFiles.ts";

test("el IPC opera solo sobre archivos regulares del directorio fijado por el padre", async t => {
  const temp = await mkdtemp(join(tmpdir(), "jav-document-file-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const dir = join(await realpath(temp), "docs");
  await mkdir(dir);
  const target = join(dir, "proyecto.jav");
  const simulatedTrash = join(temp, "proyecto-en-papelera.jav");
  const external = join(temp, "fuera.jav");
  await writeFile(target, "original");
  await writeFile(external, "externo");
  await symlink(external, join(dir, "enlace.jav"));
  await mkdir(join(dir, "carpeta.jav"));

  const shown: string[] = [];
  const moved: string[] = [];
  const requests: Record<string, unknown>[] = [];
  const replies: unknown[] = [];
  const child = Object.assign(new EventEmitter(), {
    connected: true,
    send(message: unknown) {
      replies.push(message);
      channel.receive(message);
      return true;
    },
  });
  const channel = createDesktopDocumentChannel({
    connected: true,
    send(message) {
      requests.push(message as Record<string, unknown>);
      child.emit("message", message);
      return true;
    },
  });
  let permitted = true;
  let shelled = true;
  attachDocumentFileBridge(child, dir, {
    showItemInFolder(path) { shown.push(path); },
    async trashItem(path) {
      if (!shelled) throw new Error("Fallo del sistema");
      moved.push(path);
      await rename(path, simulatedTrash);
    },
  }, () => permitted);

  await channel.reveal("proyecto");
  assert.deepEqual(shown, [target]);
  const { ref, ...reveal } = requests[0]!;
  assert.ok(ref);
  assert.deepEqual(reveal, { id: "proyecto", type: "jav:document-file", action: "reveal" });
  for (const id of ["enlace", "carpeta", "no-existe"]) await assert.rejects(channel.reveal(id), /no confirmó/);
  const beforeInvalid = replies.length;
  child.emit("message", { type: "jav:document-file", action: "reveal", ref: randomUUID(), id: "../fuera" });
  child.emit("message", { type: "jav:document-file", action: "reveal", ref: randomUUID(), id: "proyecto", path: external });
  assert.equal(replies.length, beforeInvalid);

  const prior = await lstat(target);
  await writeFile(target, "documento cambiado");
  await assert.rejects(channel.trash("proyecto", `${prior.dev}:${statSig(prior)}`), /no confirmó/);
  const current = await lstat(target);
  const signature = `${current.dev}:${statSig(current)}`;
  shelled = false;
  await assert.rejects(channel.trash("proyecto", signature), /no confirmó/);
  assert.equal(await readFile(target, "utf8"), "documento cambiado");
  permitted = false;
  await assert.rejects(channel.reveal("proyecto"), /no confirmó/);
  permitted = true;
  shelled = true;
  await channel.trash("proyecto", signature);
  assert.deepEqual(shown, [target]);
  assert.deepEqual(moved, [target]);
  assert.equal(await readFile(simulatedTrash, "utf8"), "documento cambiado");
  assert.equal(await readFile(external, "utf8"), "externo");
});

test("el canal rechaza solicitudes pendientes al perder el padre", async () => {
  const ipc = { connected: true, send: () => true };
  const channel = createDesktopDocumentChannel(ipc);
  const waiting = channel.trash("proyecto", "firma");
  channel.receive({ type: "jav:document-file-result", ref: randomUUID(), ok: true });
  ipc.connected = false;
  channel.disconnect();
  await assert.rejects(waiting, /no confirmó/);
  await assert.rejects(channel.reveal("proyecto"), /no está disponible/);
});
