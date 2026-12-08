// Solo para el arnés Electron de desarrollo. El servidor normal no carga este módulo.
import { existsSync } from "node:fs";
import { unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DocStore } from "../../src/server/storage/documents.ts";

const dir = process.env.JAV_PRIVATE_DIR;
if (!dir) throw new Error("La prueba de commit necesita su directorio privado");
const arm = join(dir, "capture.arm");
const entered = join(dir, "capture.entered");
const release = join(dir, "capture.release");
const commitIf = DocStore.prototype.commitIf;
DocStore.prototype.commitIf = async function (...args) {
  if (args[5] && existsSync(arm)) {
    await unlink(arm);
    await writeFile(entered, "");
    const deadline = Date.now() + 10_000;
    while (!existsSync(release)) {
      if (Date.now() >= deadline) throw new Error("Se agotó la espera antes del commit de prueba");
      await delay(10);
    }
    await unlink(release);
  }
  return commitIf.apply(this, args);
};

await import("../../src/server/main.ts");
