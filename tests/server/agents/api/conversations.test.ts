import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import {
  boundConversation,
  ConversationError,
  createFileConversations,
  createMemoryConversations,
  MAX_CONVERSATION_BYTES,
  MAX_STORED_BYTES,
  storedBytes,
  type Conversation,
} from "../../../../src/server/agents/api/conversations.ts";

// S7-R5 · el almacén de conversaciones por API: un único presupuesto para guardar y leer, errores distinguibles.

let dir = "";
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-conv-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ID = "api-aaaaaaaaaaaa";
const conv = (turns: Conversation["turns"], extra: Partial<Conversation> = {}): Conversation => ({ id: ID, protocol: "gemini", profileId: "p-aaaaaaaaaa", model: "g", turns, ...extra });
const MiB = 1024 * 1024;
const big = (bytes: number) => [{ role: "user", parts: [{ text: "x".repeat(bytes) }] }];
const kindOf = (kind: string) => (err: unknown) => err instanceof ConversationError && err.kind === kind && !err.message.includes(dir);

test("S7-R5: un encargo de 17 MiB se rechaza explícitamente al guardar y el archivo anterior sigue abriéndose", async () => {
  const store = createFileConversations(join(dir, "c"));
  const previous = conv([big(1000)]);
  await store.save(previous);
  const huge = boundConversation(conv([...previous.turns, big(17 * MiB)]));
  assert.equal(huge.turns.length, 1, "bound conserva el último aunque pase del objetivo");
  await assert.rejects(store.save(huge), kindOf("too-big"));
  assert.deepEqual(await store.load(ID), previous, "lo anterior sigue intacto");
});

test("S7-R5: lo que save acepta, load lo abre (encargo de 15 MiB, más que el objetivo de 8 MiB)", async () => {
  const store = createFileConversations(join(dir, "c"));
  const c = boundConversation(conv([big(1000), big(15 * MiB)]));
  assert.ok(storedBytes(c) > MAX_CONVERSATION_BYTES && storedBytes(c) <= MAX_STORED_BYTES);
  await store.save(c);
  const back = await store.load(ID);
  assert.equal(back?.turns.length, c.turns.length);
  assert.equal(storedBytes(back!), storedBytes(c));
});

test("S7-R5: load distingue ausente de dañada, demasiado grande y enlace; sin rutas en el mensaje", async () => {
  const folder = join(dir, "c");
  const store = createFileConversations(folder);
  assert.equal(await store.load(ID), null, "sin carpeta = ausente");
  await store.save(conv([big(10)]));
  const file = join(folder, `${ID}.json`);
  await writeFile(file, "{ no es json");
  await assert.rejects(store.load(ID), kindOf("corrupt"));
  // Un encargo con otra forma ya no se salta en silencio (podría dejar una llamada sin su resultado).
  await writeFile(file, JSON.stringify({ ...conv([big(10)]), turns: [big(10), "roto"] }));
  await assert.rejects(store.load(ID), kindOf("corrupt"));
  await writeFile(file, JSON.stringify(conv([big(10)], { notes: [5] as unknown as string[] })));
  await assert.rejects(store.load(ID), kindOf("corrupt"));
  await writeFile(file, Buffer.alloc(MAX_STORED_BYTES + 1, 0x20));
  await assert.rejects(store.load(ID), kindOf("too-big"));
  await rm(file);
  await writeFile(join(dir, "fuera.json"), JSON.stringify(conv([big(10)])));
  await symlink(join(dir, "fuera.json"), file);
  await assert.rejects(store.load(ID), kindOf("corrupt"));
  assert.equal(await store.load("api-bbbbbbbbbbbb"), null);
});

test("S7-R5: un fallo de disco al guardar se informa (kind write) sin rutas", async () => {
  const blocker = join(dir, "no-es-carpeta");
  await writeFile(blocker, "x");
  const store = createFileConversations(blocker);
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void logged.push(a);
  try {
    await assert.rejects(store.save(conv([big(10)])), kindOf("write"));
  } finally {
    console.error = original;
  }
  assert.equal(logged.length, 1, "el detalle va al registro del servidor");
  assert.ok(!JSON.stringify(logged).includes(dir), "el registro tampoco lleva la ruta");
});

test("S7-R5: el almacén en memoria aplica el mismo presupuesto; bound quita encargos enteros, nunca a medias", async () => {
  const mem = createMemoryConversations(2000);
  await assert.rejects(mem.save(conv([big(3000)])), kindOf("too-big"));
  const turns = [big(MAX_CONVERSATION_BYTES / 2), big(MAX_CONVERSATION_BYTES / 2), big(100)];
  const bounded = boundConversation(conv(turns));
  assert.deepEqual(bounded.turns, turns.slice(1), "solo encargos enteros y los más antiguos primero");
  // Notas: se guardan y se leen.
  const store = createFileConversations(join(dir, "c"));
  await store.save(conv([], { notes: ["[Nota de Jav] x"] }));
  assert.deepEqual((await store.load(ID))?.notes, ["[Nota de Jav] x"]);
  assert.match(await readFile(join(dir, "c", `${ID}.json`), "utf8"), /Nota de Jav/);
});
