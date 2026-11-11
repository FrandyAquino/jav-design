import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { writePptx } from "../../../src/server/storage/pptxExport.ts";
import { presentationTarget } from "../../../src/server/storage/imageExport.ts";
test("PPTX: sandbox, extensión, overwrite, sin enlaces ni archivos parciales", async () => {
  const root = await mkdtemp(join(tmpdir(), "jav-pptx-files-"));
  try {
    const target = presentationTarget("deck.pptx", root, "pptx");
    assert.throws(() => presentationTarget("deck.pdf", root, "pptx"), /pptx/);
    assert.throws(() => presentationTarget("deck.pptx", root), /pdf/);
    assert.throws(() => presentationTarget("../../fuera.pptx", root, "pptx"), /sandbox|solo pueden/);
    await writePptx(target, Buffer.from("original"), false, root);
    await assert.rejects(writePptx(target, Buffer.from("nuevo"), false, root), /overwrite/);
    assert.equal(await readFile(target, "utf8"), "original");
    await writePptx(target, Buffer.from("nuevo"), true, root); assert.equal(await readFile(target, "utf8"), "nuevo");
    await symlink(target, join(root, "link.pptx"));
    await assert.rejects(writePptx(join(root, "link.pptx"), Buffer.from("otro"), true, root), /regular/);
    await writeFile(join(root, "parent"), "archivo");
    await assert.rejects(writePptx(join(root, "parent", "deck.pptx"), Buffer.from("otro"), false, root));
    assert.deepEqual((await readdir(root)).sort(), ["deck.pptx", "link.pptx", "parent"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});
