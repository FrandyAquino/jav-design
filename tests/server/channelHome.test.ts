import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { channelDirs, explicitDir, packagedChannelOf } from "../../src/server/channelHome.ts";

function resources(identity: object | string | null) {
  const root = mkdtempSync(join(tmpdir(), "jav-paquete-"));
  mkdirSync(join(root, "server"));
  if (identity !== null) writeFileSync(join(root, "build-identity.json"), typeof identity === "string" ? identity : JSON.stringify(identity));
  return { root, entry: join(root, "server", "mcp.mjs") };
}

test("el canal sale de build-identity.json junto al punto de entrada empaquetado", () => {
  for (const [identity, expected] of [[{ channel: "nightly" }, "nightly"], [{ channel: "production" }, "production"], [{ buildId: "x" }, "production"], [null, null]] as const) {
    const { root, entry } = resources(identity);
    try { assert.equal(packagedChannelOf(entry), expected, JSON.stringify(identity)); } finally { rmSync(root, { recursive: true, force: true }); }
  }
  // Fuera de un paquete (desarrollo, rutas relativas, otro nombre de carpeta): sin canal.
  assert.equal(packagedChannelOf(undefined), null);
  assert.equal(packagedChannelOf("src/server/mcp.ts"), null);
  assert.equal(packagedChannelOf("/repo/build/mcp.mjs"), null);
});

test("una identidad corrupta, desconocida o enlazada es un error, no producción", () => {
  for (const bad of ["{", JSON.stringify({ channel: "beta" })]) {
    const { root, entry } = resources(bad);
    try { assert.throws(() => packagedChannelOf(entry)); } finally { rmSync(root, { recursive: true, force: true }); }
  }
  const { root, entry } = resources(null);
  try {
    writeFileSync(join(root, "otra.json"), JSON.stringify({ channel: "nightly" }));
    symlinkSync(join(root, "otra.json"), join(root, "build-identity.json"));
    assert.throws(() => packagedChannelOf(entry), /no es un archivo normal/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("carpetas por canal y sustituciones explícitas estrictas", () => {
  assert.deepEqual(channelDirs({}, "production", "/Users/a"), { privateDir: "/Users/a/.jav-design/private", exports: "/Users/a/.jav-design/exports", agentWorkdir: "/Users/a/.jav-design/agent" });
  assert.deepEqual(channelDirs({}, "nightly", "/Users/a"), { privateDir: "/Users/a/.jav-design-nightly/private", exports: "/Users/a/.jav-design-nightly/exports", agentWorkdir: "/Users/a/.jav-design-nightly/agent" });
  assert.equal(channelDirs({ JAV_EXPORT_ROOT: "/tmp/e" }, "nightly", "/Users/a").exports, "/tmp/e");
  assert.equal(explicitDir({ JAV_EXPORT_ROOT: "  " }, "JAV_EXPORT_ROOT"), undefined);
  for (const name of ["JAV_PRIVATE_DIR", "JAV_EXPORT_ROOT", "JAV_AGENT_WORKDIR"] as const) {
    assert.throws(() => channelDirs({ [name]: "relativa" }, "nightly", "/Users/a"), new RegExp(name));
    assert.throws(() => channelDirs({ [name]: "/tmp/a\0b" }, "production", "/Users/a"), new RegExp(name));
  }
});
