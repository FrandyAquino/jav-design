import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createRpc } from "../../../src/server/api/rpc.ts";
import { createShareRpc } from "../../../src/server/api/shareRpc.ts";
import { createAccessPolicy } from "../../../src/server/http/access.ts";
import { createHttpHandler } from "../../../src/server/http/router.ts";
import { ShareStore } from "../../../src/server/share/store.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { GoogleFontCache } from "../../../src/server/storage/fontCache.ts";

test("router real sirve snapshots antes del SPA, aplica sandbox y devuelve 404 tras revocar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-router-share-"));
  const store = new DocStore(join(dir, "docs"));
  const shares = new ShareStore({ dir: join(dir, "shares") });
  const attachments = new AttachmentStore(store.dir);
  let handler: ReturnType<typeof createHttpHandler>;
  const server = createServer((req, res) => void handler(req, res));
  try {
    await store.init();
    await attachments.init();
    await shares.init();
    await writeFile(join(dir, "index.html"), "SPA-SENTINEL");
    const id = await store.create("Snapshot", "blank");
    const doc = await store.get(id);
    await store.commit(id, { ...doc, pages: [{ ...doc.pages[0], children: [{ id: "box", type: "rect", width: 40, height: 40, fill: "#ff0000" }] }] }, { agent: "Tú", summary: "Caja", nodeIds: ["box"] });
    const exclusive = createDocLocks();
    const fonts = new GoogleFontCache({ dir: join(dir, "fonts"), offline: true });
    const rpc = createRpc(store, { connected: () => false, request: async () => null }, attachments, { exclusive });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    handler = createHttpHandler({ access: createAccessPolicy(port, null), rpc, store, attachments, fonts, shares, dist: dir });
    const management = createShareRpc({ store, exclusive, shares, fonts, origin: `http://127.0.0.1:${port}` });
    const created = await management.create({ id });
    const response = await fetch(created.info.url);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-security-policy") ?? "", /sandbox allow-downloads/);
    assert.doesNotMatch(await response.text(), /SPA-SENTINEL/);
    const download = await fetch(created.info.downloadUrl);
    assert.match(download.headers.get("content-disposition") ?? "", /^attachment/);
    await management.revoke({ id, shareId: created.info.id });
    assert.equal((await fetch(created.info.url)).status, 404);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
