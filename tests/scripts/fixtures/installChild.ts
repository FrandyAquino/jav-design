// Proceso hijo de tests/scripts/desktopInstall.test.ts: instala con dependencias falsas (sin codesign ni ditto) y,
// si se indica un paso, se mata con SIGKILL justo después: una interrupción real, sin limpieza ni rollback.
import { cpSync } from "node:fs";
import { hashTree } from "../../../scripts/desktopBuild.ts";
import { runInstall, type InstallStep } from "../../../scripts/desktopInstall.ts";

const [artifact, dest, killAt, hold] = process.argv.slice(2) as [string, string, string, string?];
const result = runInstall("nightly", artifact, dest, hashTree(artifact), {
  copy: (from, to) => cpSync(from, to, { recursive: true, verbatimSymlinks: true }),
  verify: () => {},
  hash: hashTree,
  running: () => false,
  step: (name: InstallStep) => {
    if (name === killAt) process.kill(process.pid, "SIGKILL");
    // Mantiene el candado hasta que el padre lo suelte (instalaciones simultáneas).
    if (hold && name === "locked") { process.stdout.write("locked\n"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(hold)); }
  },
});
process.stdout.write(JSON.stringify(result));
