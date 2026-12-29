import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile, mkdir, symlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { hashTree } from "../../scripts/desktopBuild.ts";
import { conflictingDesktops, rebuildOptions, waitForDesktop } from "../../scripts/desktopRebuild.ts";
import { assertSafePorts } from "../../scripts/safePorts.ts";

test("argumentos estrictos y CLI real sin construir ni abrir", () => {
  assert.deepEqual(rebuildOptions(["--open", "--timeout-ms", "500"]), { channel: "production", open: true, verifyOnly: false, help: false, timeoutMs: 500 });
  assert.equal(rebuildOptions(["--channel", "nightly", "--open"]).channel, "nightly");
  for (const args of [["--wat"], ["--open", "--open"], ["--timeout-ms"], ["--timeout-ms", "NaN"], ["--timeout-ms", "0"], ["--timeout-ms", "120001"], ["--verify-only", "--open"]]) assert.throws(() => rebuildOptions(args));
  const script = resolve("scripts/rebuild-desktop.ts");
  assert.match(execFileSync(process.execPath, ["--import", "tsx", script, "--help"], { encoding: "utf8" }), /no instala/);
  const bad = spawnSync(process.execPath, ["--import", "tsx", script, "--timeout-ms", "garbage"], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /entero/);
});

test("preflight distingue generado/instalado y jamás confunde otra app con Jav", () => {
  const rows = [
    { pid: 1, parent: 0, started: "now", command: "/repo/release/Jav Design.app/Contents/MacOS/Jav Design" },
    { pid: 2, parent: 0, started: "now", command: "/Applications/Jav Design.app/Contents/MacOS/Jav Design" },
    { pid: 3, parent: 0, started: "now", command: "/Applications/Other.app/Contents/MacOS/Other" },
  ];
  assert.deepEqual(conflictingDesktops(rows, "/repo/release/Jav Design.app", false).map(row => row.pid), [1]);
  assert.deepEqual(conflictingDesktops(rows, "/repo/release/Jav Design.app", true).map(row => row.pid), [1, 2]);
});

test("cada canal solo se niega por sus propias instancias", () => {
  const rows = [
    { pid: 1, parent: 0, started: "now", command: "/Applications/Jav Design.app/Contents/MacOS/Jav Design" },
    { pid: 2, parent: 0, started: "now", command: "/Applications/Jav Design Nightly.app/Contents/MacOS/Jav Design Nightly" },
    { pid: 3, parent: 0, started: "now", command: "/repo/release-nightly/mac-arm64/Jav Design Nightly.app/Contents/MacOS/Jav Design Nightly" },
  ];
  const nightly = "/repo/release-nightly/mac-arm64/Jav Design Nightly.app";
  assert.deepEqual(conflictingDesktops(rows, nightly, false, "Jav Design Nightly").map(row => row.pid), [3]);
  assert.deepEqual(conflictingDesktops(rows, nightly, true, "Jav Design Nightly").map(row => row.pid), [2, 3]);
  assert.deepEqual(conflictingDesktops(rows, "/repo/release/mac-arm64/Jav Design.app", true).map(row => row.pid), [1]);
});

test("hash incluye contenido y destino de symlinks sin recorrerlos", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-build-identity-"));
  try {
    await mkdir(join(dir, "artifact"));
    await writeFile(join(dir, "artifact", "file"), "before");
    const before = hashTree(join(dir, "artifact"));
    assert.equal(hashTree(join(dir, "artifact")), before);
    await writeFile(join(dir, "artifact", "file"), "after");
    assert.notEqual(hashTree(join(dir, "artifact")), before);
    await symlink("../outside", join(dir, "artifact", "link"));
    const linked = hashTree(join(dir, "artifact"));
    await writeFile(join(dir, "outside"), "not traversed");
    assert.equal(hashTree(join(dir, "artifact")), linked);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("espera acotada con HTTP real: missing, renderer ausente, build ajeno y ready", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-startup-"));
  const expected = { buildId: "a".repeat(64), desktopPid: 10, executable: "/generated/Jav Design" };
  let health: Record<string, unknown> = { app: "Jav Design", ok: true, buildId: expected.buildId, desktopPid: 10, pid: 11, instance: "ours", editorConnected: false };
  let replies = 1;
  const server = createServer((_req, res) => {
    if (replies <= 0) return;
    replies--;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(health));
  });
  try {
    await new Promise<void>(resolveStarted => server.listen(0, "127.0.0.1", resolveStarted));
    const port = (server.address() as { port: number }).port;
    assertSafePorts({ fixture: port });
    const file = join(dir, "startup.json");
    assert.equal((await waitForDesktop(file, expected, 100)).status, "launch-timeout");
    await writeFile(file, JSON.stringify({ ...expected, serverPid: 11, instance: "ours", port, rendererLoaded: false, phase: "server-ready" }));
    // Solo la primera consulta responde. Una última petición sin tiempo para terminar
    // no debería borrar el diagnóstico ya confirmado por HTTP.
    const missingRenderer = await waitForDesktop(file, expected, 800);
    assert.equal(missingRenderer.status, "server-ready-editor-not-connected");
    assert.deepEqual(missingRenderer.health, health);
    replies = 1;
    health = { ...health, buildId: "wrong" };
    assert.equal((await waitForDesktop(file, expected, 1000)).status, "identity-mismatch");
    health = { ...health, buildId: expected.buildId, editorConnected: true, nativeRendererConnected: true };
    await writeFile(file, JSON.stringify({ ...expected, serverPid: 11, instance: "ours", port, rendererLoaded: true, phase: "renderer-loaded" }));
    replies = 1;
    assert.equal((await waitForDesktop(file, expected, 1000)).status, "ready");
    replies = 0;
    const before = Date.now();
    assert.equal((await waitForDesktop(file, expected, 150)).status, "launch-timeout");
    assert.ok(Date.now() - before < 1000, "un HTTP colgado no excede indefinidamente el plazo");
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done, fail) => server.close(error => error ? fail(error) : done()));
    await rm(dir, { recursive: true, force: true });
  }
});
