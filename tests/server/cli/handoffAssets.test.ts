import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, readdir, symlink, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { materializeAssets } from "../../../src/server/cli/handoffAssets.ts";
import { sha256 } from "../../../src/server/cli/files.ts";

test("la entrega local valida la revisión, las huellas y el destino antes de publicar", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "jav-assets-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const data = Buffer.from("abcd").toString("base64");
  const meta = { name: "a.png", id: "0".repeat(64), mime: "image/png", sha256: sha256("abcd"), bytes: 4 };
  let valid = false;
  const client = {
    call: async (_method: string, p: Record<string, unknown>) => (p.check ? { status: valid ? "current" : "stale" } : { meta, data }),
  };
  const run = (folder = "assets") => materializeAssets(client, "xx", [meta], dir, folder);
  await assert.rejects(run());
  assert.deepEqual(await readdir(dir), []);
  valid = true;
  await assert.rejects(run("../escape"));
  await assert.rejects(materializeAssets(client, "xx", [{ ...meta, sha256: "a".repeat(64) }], dir, "assets"));
  await symlink(dir, join(dir, "link"));
  await assert.rejects(run("link/assets"));
  const report = await run();
  assert.ok(!JSON.stringify(report).includes(data));
  assert.equal(await readFile(join(dir, "assets", "a.png"), "utf8"), "abcd");
  await assert.rejects(run());
});

test("el manifiesto admite los SVG de imagen que externaliza el exportador", async (t) => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "jav-svg-")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"/>';
  const meta = { name: "icon.svg", id: "b".repeat(64), mime: "image/svg+xml", sha256: sha256(svg), bytes: Buffer.byteLength(svg) };
  const client = {
    call: async (_method: string, p: Record<string, unknown>) =>
      p.check ? { status: "current" } : { meta, data: Buffer.from(svg).toString("base64") },
  };
  await materializeAssets(client, "xx", [meta], dir, "icons");
  assert.equal(await readFile(join(dir, "icons", "icon.svg"), "utf8"), svg);
});
