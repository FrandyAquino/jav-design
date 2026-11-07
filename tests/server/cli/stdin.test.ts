import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";

for (const signal of [null, "SIGTERM", "SIGINT"] as const) {
  test(`stdin abierto: ${signal ?? "timeout"} termina sin esperar EOF`, { skip: signal !== null && process.platform === "win32" }, async () => {
    const dir = await mkdtemp(join(tmpdir(), "jav-stdin-"));
    try {
      const input = join(dir, "input.jav");
      await writeFile(input, JSON.stringify(blankDocument("stdin")));
      const child = spawn(process.execPath, [resolve("bin/jav.mjs"), "-i", input, "-o", join(dir, "out.jav"), "-p", "-", "--timeout", "5", "--json", "--no-browser"], { stdio: ["pipe", "pipe", "pipe"] });
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => { out += chunk.toString(); });
      child.stderr.resume();
      const send = signal ? setTimeout(() => child.kill(signal), 1000) : null;
      const code = await new Promise<number | null>((done, reject) => {
        const limit = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("stdin no respondió a la cancelación")); }, 8000);
        child.on("error", reject);
        child.on("close", (value) => { clearTimeout(limit); done(value); });
      }).finally(() => { if (send) clearTimeout(send); child.stdin.destroy(); });
      assert.equal(code, signal === "SIGTERM" ? 143 : signal === "SIGINT" ? 130 : 8);
      assert.equal(out.trim().split("\n").length, 1);
      const result = JSON.parse(out) as { ok: boolean; cleanup: { tempRemoved: boolean; alive: number[] } };
      assert.equal(result.ok, false);
      assert.equal(result.cleanup.tempRemoved, true);
      assert.deepEqual(result.cleanup.alive, []);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}
