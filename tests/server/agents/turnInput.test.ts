import assert from "node:assert/strict";
import { mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { AgentRole, ChatThread } from "../../../src/core/agents/chat.ts";
import { AgentRunner } from "../../../src/server/agents/runner.ts";
import { createTurnAttachments, MAX_TURN_BASE64 } from "../../../src/server/agents/turnInput.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";

const MiB = 1024 * 1024;
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
function png(pad: number, seed: number): Buffer {
  const head = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), ...ascii("IHDR"), ...be32(64), ...be32(64), 8, 6, 0, 0, 0, 0, 0, 0, 0];
  const tail = [...be32(0), ...ascii("IEND"), 0xae, 0x42, 0x60, 0x82];
  return Buffer.concat([Buffer.from(head), Buffer.from(tail), Buffer.alloc(pad, seed)]);
}

/** Almacén real con contadores: cada `get`/`info`/`read` es una lectura completa y validada del archivo. */
function counted(store: AttachmentStore) {
  const n = { get: 0, info: 0, read: 0, bytes: 0 };
  const access = {
    get: async (id: string) => { n.get++; const r = await store.get(id); n.bytes += r?.bytes ?? 0; return r; },
    info: async (id: string) => { n.info++; const r = await store.info(id); n.bytes += r?.bytes ?? 0; return r; },
    read: async (id: string) => { n.read++; const r = await store.read(id); n.bytes += r?.byteLength ?? 0; return r; },
    gc: (refs: Iterable<string>, age?: number) => store.gc(refs, age),
  };
  return { n, access, reads: () => n.get + n.info + n.read };
}

/** Cuenta las codificaciones base64 de buffers. */
async function countingBase64<T>(fn: () => Promise<T>): Promise<{ value: T; encodes: number }> {
  const original = Buffer.prototype.toString;
  let encodes = 0;
  Buffer.prototype.toString = function (this: Buffer, ...args: Parameters<Buffer["toString"]>) {
    if (args[0] === "base64" && this.byteLength > MiB) encodes++;
    return original.apply(this, args);
  } as Buffer["toString"];
  try { return { value: await fn(), encodes }; } finally { Buffer.prototype.toString = original; }
}

async function withStore(fn: (store: AttachmentStore, ids: string[], dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "jav-turn-input-"));
  try {
    const store = new AttachmentStore(dir);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await store.save(png(3 * MiB, i + 1))).id);
    await fn(store, ids, dir);
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test("#57: seis adjuntos de 3 MiB: una lectura por adjunto y fase y una codificación al arrancar", async () => {
  await withStore(async (store, ids) => {
    const requested = ids.map((id) => ({ id }));
    const dedup = counted(store);
    assert.equal((await createTurnAttachments(dedup.access).prepare("claude", [{ id: ids[0]! }, { id: ids[0]! }])).attachments.length, 1, "deduplica por id");
    assert.equal(dedup.reads(), 1);
    for (const provider of ["claude", "api", "codex"] as const) {
      // Envío directo: preparar + arrancar.
      const direct = counted(store);
      const inputs = createTurnAttachments(direct.access);
      const { value: images, encodes } = await countingBase64(async () => {
        const prepared = await inputs.prepare(provider, requested);
        assert.equal(prepared.attachments.length, 6);
        return prepared.images();
      });
      assert.equal(direct.reads(), 6, `${provider} directo: una lectura por adjunto`);
      assert.equal(encodes, provider === "codex" ? 0 : 6);
      for (const [i, image] of images.entries()) {
        const bytes = await store.read(ids[i]!);
        if (provider === "codex") { assert.equal(image.data, undefined); assert.equal(image.path, (await store.info(ids[i]!))!.path); }
        else assert.equal(image.data, bytes!.toString("base64"), "integridad de bytes");
      }

      // Cola: aceptar (sin codificar) y arrancar (revalida y codifica una vez).
      const queued = counted(store);
      const q = createTurnAttachments(queued.access);
      const accepted = await countingBase64(() => q.prepare(provider, requested));
      assert.equal(accepted.encodes, 0, "aceptar no construye base64");
      assert.equal(queued.reads(), 6, "una lectura por adjunto al aceptar");
      const launched = await countingBase64(() => q.load(provider, accepted.value.attachments));
      assert.equal(queued.reads(), 12, "una lectura por adjunto al arrancar");
      assert.equal(launched.encodes, provider === "codex" ? 0 : 6);
      assert.deepEqual(launched.value.map((i) => i.data), images.map((i) => i.data), "mismo contenido que el envío directo");
    }
  });
});

test("#57: el tope agregado se comprueba al aceptar sin codificar", async () => {
  await withStore(async (store, ids) => {
    const big: string[] = [];
    for (let i = 0; i < 6; i++) big.push((await store.save(png(4 * MiB, 50 + i))).id);
    assert.ok(6 * Math.ceil((4 * MiB) / 3) * 4 > MAX_TURN_BASE64);
    const inputs = createTurnAttachments(store);
    const { encodes } = await countingBase64(() => assert.rejects(inputs.prepare("claude", big.map((id) => ({ id }))), /pesan demasiado/));
    assert.equal(encodes, 0);
    await inputs.prepare("codex", big.map((id) => ({ id })));
    void ids;
  });
});

class CaptureRunner extends AgentRunner {
  stdins: string[] = [];
  protected override launch(thread: ChatThread, _role: AgentRole, _bin: string, _args: string[], stdin: string) {
    this.stdins.push(stdin);
    thread.status = "running";
  }
}

test("#57: un adjunto que cambia o desaparece en cola falla al arrancar; recuperado conserva el mensaje", async () => {
  await withStore(async (store, ids, dir) => {
    const make = () => new CaptureRunner(dir, {
      port: 1, mcp: { command: "node", args: [] }, bins: { claude: "/bin/test" }, attachments: store,
      context: async () => ({ docId: "doc", docName: "Doc", page: { id: "page-1", name: "Página" }, selection: [] }),
    });
    const runner = make();
    const thread = await runner.send({ provider: "claude", prompt: "primero", attachments: [{ id: ids[0]! }] });
    assert.ok(runner.stdins[0]!.includes((await store.read(ids[0]!))!.toString("base64")), "el lanzador recibe el contenido");
    // Cambia (mismo nombre, otro contenido) y desaparece mientras espera.
    const changed = await runner.submit({ provider: "claude", threadId: thread.id, prompt: "cambia", attachments: [{ id: ids[1]! }] });
    const info1 = (await store.info(ids[1]!))!;
    await writeFile(info1.path, png(3 * MiB, 99));
    // Desaparece entre aceptar y arrancar.
    const inputs = createTurnAttachments(store);
    const gone = await inputs.prepare("claude", [{ id: ids[2]! }]);
    await unlink((await store.info(ids[2]!))!.path);
    await assert.rejects(inputs.load("claude", gone.attachments), /no existe/);
    thread.status = "idle"; thread.queuePaused = true;
    await runner.queueAction(thread.id, "resume");
    assert.equal(runner.stdins.length, 1, "no se lanza con el archivo cambiado");
    assert.equal(thread.queue?.[0]?.id, changed.queueId);
    assert.equal(thread.queuePaused, true);
    assert.match(thread.items.at(-1)!.text, /no existe/);
    await runner.save();
    const again = make(); await again.init();
    assert.equal(again.threads.get(thread.id)?.queue?.[0]?.id, changed.queueId, "recuperación de la cola");
    assert.equal(again.threads.get(thread.id)?.queuePaused, true);
    await again.save();
  });
});

test("#57: un adjunto aceptado que al arrancar supera el tope o deja de ser imagen se rechaza, también para Codex", async () => {
  await withStore(async (store, ids) => {
    const inputs = createTurnAttachments(store);
    const oversized = await inputs.prepare("claude", [{ id: ids[0]! }]);
    const notImage = await inputs.prepare("claude", [{ id: ids[1]! }]);
    const codex = await inputs.prepare("codex", [{ id: ids[2]! }]);
    // Más de 5 MB (el tope por adjunto) con cabecera PNG válida: no se lee entero ni se sirve.
    await writeFile((await store.info(ids[0]!))!.path, png(6 * MiB, 7));
    await writeFile((await store.info(ids[1]!))!.path, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"));
    await writeFile((await store.info(ids[2]!))!.path, png(6 * MiB, 8));
    await assert.rejects(inputs.load("claude", oversized.attachments), /no existe/);
    await assert.rejects(inputs.load("claude", notImage.attachments), /no existe/);
    await assert.rejects(inputs.load("codex", codex.attachments), /no existe/);
  });
});
