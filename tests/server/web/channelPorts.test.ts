import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { DESKTOP_CHANNELS } from "../../../desktop/channel.ts";
import { CHANNEL_NAMES, PEER_MAX_FAILURES, channelsDirOf, createPeerPorts, readChannelPort, removeChannelPort, writeChannelPort } from "../../../src/server/web/channelPorts.ts";

const tmp = () => join(mkdtempSync(join(tmpdir(), "jav-canales-")), "channels");

test("la lista de canales coincide con desktop/channel.ts", () => {
  assert.deepEqual([...CHANNEL_NAMES], [...DESKTOP_CHANNELS]);
  assert.equal(channelsDirOf({}, "/Users/a"), "/Users/a/.jav-design/channels");
  assert.equal(channelsDirOf({ JAV_CHANNELS_DIR: "/tmp/c" }, "/Users/a"), "/tmp/c");
  assert.equal(channelsDirOf({ JAV_CHANNELS_DIR: "rel" }, "/Users/a"), "/Users/a/.jav-design/channels");
});

test("escritura privada y atómica, lectura estricta y retirada solo por su instancia", () => {
  const dir = tmp();
  try {
    writeChannelPort(dir, { channel: "production", port: 51234, instance: "a-1" });
    assert.deepEqual(readChannelPort(dir, "production"), { channel: "production", port: 51234, instance: "a-1" });
    assert.equal(readChannelPort(dir, "nightly"), null);
    removeChannelPort(dir, "production", "otra");
    assert.ok(readChannelPort(dir, "production"));
    removeChannelPort(dir, "production", "a-1");
    assert.equal(readChannelPort(dir, "production"), null);
    // Permisos abiertos, enlaces, canal cruzado o puerto inválido: no se usa.
    writeFileSync(join(dir, "nightly.json"), JSON.stringify({ channel: "nightly", port: 50000, instance: "x" }), { mode: 0o644 });
    chmodSync(join(dir, "nightly.json"), 0o644);
    assert.equal(readChannelPort(dir, "nightly"), null);
    rmSync(join(dir, "nightly.json"));
    writeFileSync(join(dir, "otro.json"), JSON.stringify({ channel: "nightly", port: 50000, instance: "x" }), { mode: 0o600 });
    symlinkSync(join(dir, "otro.json"), join(dir, "nightly.json"));
    assert.equal(readChannelPort(dir, "nightly"), null);
    rmSync(join(dir, "nightly.json"));
    writeFileSync(join(dir, "nightly.json"), JSON.stringify({ channel: "production", port: 50000, instance: "x" }), { mode: 0o600 });
    assert.equal(readChannelPort(dir, "nightly"), null);
    writeFileSync(join(dir, "nightly.json"), JSON.stringify({ channel: "nightly", port: 80, instance: "x" }), { mode: 0o600 });
    assert.equal(readChannelPort(dir, "nightly"), null);
  } finally { rmSync(join(dir, ".."), { recursive: true, force: true }); }
});

test("solo se bloquea el puerto del otro canal verificado por salud e instancia", async () => {
  const dir = tmp();
  try {
    writeChannelPort(dir, { channel: "production", port: 51001, instance: "prod-1" });
    writeChannelPort(dir, { channel: "nightly", port: 51002, instance: "night-1" });
    const health: Record<number, object | null> = {
      51001: { app: "Jav Design", channel: "production", instance: "prod-1" },
      51002: { app: "Jav Design", channel: "nightly", instance: "night-1" },
    };
    const peers = createPeerPorts({ dir, self: "nightly", probe: async (p) => health[p] ?? null });
    await peers.refresh();
    assert.deepEqual(peers.ports(), [51001]);
    // Un fallo puntual de salud no libera el puerto; tres seguidos con el mismo descriptor, sí.
    health[51001] = null;
    await peers.refresh();
    await peers.refresh();
    assert.deepEqual(peers.ports(), [51001]);
    health[51001] = { app: "Jav Design", channel: "production", instance: "prod-1" };
    await peers.refresh();
    health[51001] = { app: "otra" };
    for (let i = 0; i < PEER_MAX_FAILURES - 1; i++) { await peers.refresh(); assert.deepEqual(peers.ports(), [51001]); }
    await peers.refresh();
    assert.deepEqual(peers.ports(), []);
    // Descriptor cambiado (otra instancia/puerto): se vuelve a verificar desde cero y no se usa sin verificar.
    health[51001] = { app: "Jav Design", channel: "production", instance: "prod-1" };
    await peers.refresh();
    writeChannelPort(dir, { channel: "production", port: 51003, instance: "prod-2" });
    await peers.refresh();
    assert.deepEqual(peers.ports(), []);
    health[51003] = { app: "Jav Design", channel: "production", instance: "prod-2" };
    await peers.refresh();
    assert.deepEqual(peers.ports(), [51003]);
    // Descriptor retirado: deja de bloquearse.
    removeChannelPort(dir, "production", "prod-2");
    await peers.refresh();
    assert.deepEqual(peers.ports(), []);
    writeChannelPort(dir, { channel: "production", port: 51001, instance: "prod-1" });
    // Un servidor de desarrollo (sin canal) bloquea a los dos.
    health[51001] = { app: "Jav Design", channel: "production", instance: "prod-1" };
    const dev = createPeerPorts({ dir, self: null, probe: async (p) => health[p] ?? null });
    await dev.refresh();
    assert.deepEqual([...dev.ports()].sort(), [51001, 51002]);
  } finally { rmSync(join(dir, ".."), { recursive: true, force: true }); }
});

test("ready() espera el primer descubrimiento", async () => {
  const dir = tmp();
  try {
    writeChannelPort(dir, { channel: "production", port: 51010, instance: "p" });
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const peers = createPeerPorts({ dir, self: "nightly", probe: async () => { await gate; return { app: "Jav Design", channel: "production", instance: "p" }; } });
    peers.start();
    let done = false;
    const waiting = peers.ready().then(() => { done = true; });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(done, false);
    release();
    await waiting;
    assert.deepEqual(peers.ports(), [51010]);
    peers.stop();
  } finally { rmSync(join(dir, ".."), { recursive: true, force: true }); }
});
