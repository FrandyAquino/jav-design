import assert from "node:assert/strict";
import { test } from "node:test";
import { isAllowedDownload } from "../../desktop/navigation.ts";

const ORIGIN = "http://127.0.0.1:4573";

test("descargas: solo blob: del editor, data: y snapshots propios", () => {
  assert.equal(isAllowedDownload(`blob:${ORIGIN}/3f1c2a`, ORIGIN), true);
  assert.equal(isAllowedDownload("data:text/plain;base64,aG9sYQ==", ORIGIN), true);
  const token = "a".repeat(43);
  assert.equal(isAllowedDownload(`${ORIGIN}/s/${token}/download`, ORIGIN), true);
  assert.equal(isAllowedDownload(`${ORIGIN}/s/${token}`, ORIGIN), false);
  // Un enlace directo a la API se cancela: el editor tiene que pasar por fetch + blob:.
  assert.equal(isAllowedDownload(`${ORIGIN}/api/export?format=html&page=p1`, ORIGIN), false);
  assert.equal(isAllowedDownload(`${ORIGIN}/api/document?docId=x`, ORIGIN), false);
  assert.equal(isAllowedDownload("blob:http://127.0.0.1:9999/3f1c2a", ORIGIN), false);
  assert.equal(isAllowedDownload("https://example.com/x.jav", ORIGIN), false);
});

test("safeDownloadName conserva la extensión al recortar y con nombres reservados", async () => {
  const { safeDownloadName } = await import("../../desktop/navigation.ts");
  const long = safeDownloadName("x".repeat(120) + ".jav");
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".jav"));
  assert.equal(safeDownloadName("CON.jav"), "snapshot.jav");
  assert.equal(safeDownloadName("con.tar.jav"), "snapshot.jav");
  assert.equal(safeDownloadName("CON.html"), "snapshot.html");
  assert.equal(safeDownloadName("Diseño común.jav"), "Diseño común.jav");
  const emoji = safeDownloadName("😀".repeat(200) + ".jav");
  assert.ok(emoji.endsWith(".jav") && emoji.length <= 120 && Buffer.byteLength(emoji) <= 255);
  assert.doesNotMatch(emoji, /[\ud800-\udbff](?![\udc00-\udfff])/);
});
