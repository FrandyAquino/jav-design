import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { securityHeaders, serveStatic } from "../../../src/server/http/static.ts";

test("static files: cache revalidation, HEAD, CSP and traversal protection", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "jav-static-"));
  const dist = join(root, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dist, "index.html"), "<html>Jav</html>");
  await writeFile(join(dist, "assets", "index-12345678.js"), "console.log('Jav')");
  await writeFile(join(root, "private.txt"), "private");
  await symlink(join(root, "private.txt"), join(dist, "escape.txt"));
  const server = createServer((req, res) => {
    securityHeaders(res, req.headers.host!);
    void serveStatic(dist, req, res, req.url!).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  t.after(async () => { await new Promise<void>((r) => server.close(() => r())); await rm(root, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const index = await fetch(url);
  assert.equal(await index.text(), "<html>Jav</html>");
  assert.equal(index.headers.get("cache-control"), "no-cache");
  assert.match(index.headers.get("content-security-policy")!, /script-src 'self' 'wasm-unsafe-eval';/);
  assert.match(index.headers.get("content-security-policy")!, /frame-ancestors 'none'/);
  assert.equal(index.headers.get("x-content-type-options"), "nosniff");
  const asset = await fetch(`${url}/assets/index-12345678.js`);
  assert.match(asset.headers.get("cache-control")!, /immutable/);
  assert.equal(await asset.text(), "console.log('Jav')");
  const cached = await fetch(`${url}/assets/index-12345678.js`, { headers: { "if-none-match": asset.headers.get("etag")! } });
  assert.equal(cached.status, 304);
  assert.equal(await cached.text(), "");
  const head = await fetch(`${url}/assets/index-12345678.js`, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), "18");
  assert.equal(await head.text(), "");
  for (const [path, status] of [["/missing.js", 404], ["/escape.txt", 403], ["/..%2fprivate.txt", 403], ["/%GG", 400]] as const) {
    const response = await fetch(url + path);
    assert.equal(response.status, status, path);
    assert.doesNotMatch(await response.text(), /private/);
  }
  assert.equal((await fetch(url, { method: "POST" })).status, 405);
});
