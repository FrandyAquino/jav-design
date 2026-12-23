import { setTimeout as delay } from "node:timers/promises";
import { DocStore } from "../../src/server/storage/documents.ts";

const writeDelayMs = Number(process.env.JAV_FRAME_FIXTURE_WRITE_MS);
if (writeDelayMs > 0) {
  const original = DocStore.prototype.commitIf;
  DocStore.prototype.commitIf = async function (...args) {
    if (args[0] === "benchmark") await delay(writeDelayMs);
    return original.apply(this, args);
  };
}
await import("../../src/server/main.ts");
