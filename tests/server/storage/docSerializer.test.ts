import assert from "node:assert/strict";
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, beforeEach, test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import {
  COMPACT_SNAPSHOT_MARK,
  compactSnapshotText,
  DocumentSerializer,
  docText,
  LARGE_STRING_CHARS,
  serializeDocumentSync,
  stripLargeStrings,
} from "../../../src/server/storage/docSerializer.ts";
import { HISTORY_DIR, HistoryFiles, sha256, statSig } from "../../../src/server/storage/historyFiles.ts";

// Fase 5 · serializar fuera del hilo principal, instantáneas compactas y compatibilidad con las antiguas.

let dir = "";
const serializers: DocumentSerializer[] = [];
const stores: DocStore[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-serializer-"));
});

afterEach(async () => {
  for (const s of stores.splice(0)) await s.flush().catch(() => {});
  for (const s of serializers.splice(0)) await s.close();
  await rm(dir, { recursive: true, force: true });
});

const serializer = (workerFrom = 0) => {
  const s = new DocumentSerializer({ workerFrom });
  serializers.push(s);
  return s;
};

/** Documento con lo que podría no sobrevivir a un viaje de ida y vuelta: Unicode, sustitutos sueltos, números raros. */
function trickyDoc(): JavDocument {
  const doc = kitDocument("jav", "Prueba ñ 漢字 🎨");
  const page = doc.pages[0]!;
  page.children.push({
    id: "tricky", type: "text", text: "a b\u0000c \ud83d solo \udc00 «»\n\t\"\\", x: 1e21, y: -0, width: 0.1 + 0.2, height: 5e-7,
  } as JavDocument["pages"][number]["children"][number]);
  return doc;
}

test("el hilo y el hilo principal dan el mismo texto, la misma huella y una instantánea compacta", async () => {
  const s = serializer();
  for (const doc of [blankDocument("Vacío"), trickyDoc()]) {
    const worker = await s.serialize(doc);
    const main = serializeDocumentSync(doc);
    assert.equal(Buffer.from(worker.bytes).toString("utf8"), docText(doc));
    assert.deepEqual(Buffer.from(worker.bytes), Buffer.from(main.bytes));
    assert.equal(worker.hash, main.hash);
    assert.equal(worker.hash, sha256(docText(doc)));
    assert.ok(worker.snapshot);
    assert.equal(gunzipSync(worker.snapshot).toString("utf8"), compactSnapshotText(doc));
    assert.equal(main.snapshot, null);
  }
  assert.equal(s.running, true);
});

test("los trabajos se resuelven en orden y cada uno con su documento", async () => {
  const s = serializer();
  const docs = Array.from({ length: 12 }, (_, i) => blankDocument(`Doc ${i}`));
  const order: number[] = [];
  const outs = await Promise.all(docs.map((d, i) => s.serialize(d).then((out) => { order.push(i); return out; })));
  assert.deepEqual(order, docs.map((_, i) => i));
  outs.forEach((out, i) => assert.equal(out.hash, sha256(docText(docs[i]!))));
});

test("por debajo del umbral no se arranca el hilo", async () => {
  const s = serializer(1024 * 1024);
  const doc = blankDocument("Pequeño");
  const out = await s.serialize(doc, 10);
  assert.equal(out.snapshot, null);
  assert.equal(out.hash, sha256(docText(doc)));
  assert.equal(s.running, false);
});

/** Documento con fotos base64 (bytes pseudoaleatorios deterministas) y el texto difícil de `trickyDoc`. */
function photoDoc(seed: number, photos: number, kib: number): JavDocument {
  const doc = trickyDoc();
  let x = seed >>> 0 || 1;
  for (let i = 0; i < photos; i++) {
    const raw = Buffer.alloc(kib * 1024);
    for (let j = 0; j < raw.length; j++) {
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
      raw[j] = x & 0xff;
    }
    doc.pages[0]!.children.push({ id: `foto-${seed}-${i}`, type: "image", x: i * 10, y: 0, width: 80, height: 60, src: `data:image/jpeg;base64,${raw.toString("base64")}` } as JavDocument["pages"][number]["children"][number]);
  }
  return doc;
}

test("pista corta (foto recién insertada): pasa al hilo con el mismo texto, huella e instantánea que el hilo principal", async () => {
  const s = serializer(64 * 1024);
  for (let seed = 1; seed <= 24; seed++) {
    const doc = photoDoc(seed, 1 + (seed % 3), 16 + seed * 8);
    const fresh = await s.serialize(doc, 100);
    const main = serializeDocumentSync(doc);
    assert.deepEqual(Buffer.from(fresh.bytes), Buffer.from(main.bytes), `bytes ${seed}`);
    assert.equal(fresh.hash, main.hash);
    const big = JSON.stringify(doc).length >= 64 * 1024;
    if (big) {
      assert.ok(fresh.snapshot, `instantánea del hilo ${seed}`);
      assert.deepEqual(Buffer.from(fresh.snapshot), gzipSync(compactSnapshotText(doc), { level: 6 }), `instantánea ${seed}`);
    } else {
      assert.equal(fresh.snapshot, null);
    }
  }
  assert.equal(s.running, true);
});

test("cadenas grandes aparte: no toca el documento y el hilo da los mismos bytes", async () => {
  const doc = photoDoc(3, 2, 64);
  // Cadenas grandes también fuera de `src`: en una lista anidada, en `meta` y una que imita una marca.
  const fake = `\u0000jav-big:00000000-0000-0000-0000-000000000000:0${"x".repeat(LARGE_STRING_CHARS)}`;
  (doc as unknown as { meta: Record<string, unknown> }).meta = { ...(doc.meta ?? {}), notas: [["a", fake], "ñ".repeat(LARGE_STRING_CHARS)] };
  const before = docText(doc);
  const stripped = stripLargeStrings(doc);
  assert.ok(stripped);
  assert.equal(stripped.big.length, 4);
  assert.equal(docText(doc), before, "el documento original no cambia");
  const full = JSON.stringify(doc).length;
  assert.ok(stripped.json.length < full - stripped.big.reduce((n, s) => n + s.length, 0) + 400, "las cadenas grandes no van en el JSON");
  assert.ok(Math.abs(stripped.length - full) < full * 0.05, "la estimación de tamaño se acerca al JSON completo");
  const s = serializer();
  const out = await s.serialize(doc);
  assert.deepEqual(Buffer.from(out.bytes), Buffer.from(serializeDocumentSync(doc).bytes));
  assert.deepEqual(Buffer.from(out.snapshot!), gzipSync(compactSnapshotText(doc), { level: 6 }));
});

test("si el nonce aparece fuera de las marcas, se manda el JSON completo", () => {
  const doc = photoDoc(5, 1, 64);
  const nonce = "11111111-2222-3333-4444-555555555555";
  assert.ok(stripLargeStrings(doc, LARGE_STRING_CHARS, nonce));
  (doc.pages[0]!.children[0] as { name?: string }).name = `texto jav-big:${nonce}:0`;
  assert.equal(stripLargeStrings(doc, LARGE_STRING_CHARS, nonce), null);
});

test("si el hilo se cae con cadenas grandes pendientes, el hilo principal da el mismo resultado", async () => {
  const s = serializer();
  await s.serialize(blankDocument("Arranque"));
  const worker = (s as unknown as { worker: { terminate(): Promise<number> } }).worker;
  const doc = photoDoc(9, 3, 128);
  const pending = s.serialize(doc);
  const original = console.error;
  console.error = () => {};
  try {
    await worker.terminate();
    const out = await pending;
    assert.deepEqual(Buffer.from(out.bytes), Buffer.from(serializeDocumentSync(doc).bytes));
    assert.equal(out.hash, sha256(docText(doc)));
  } finally {
    console.error = original;
  }
});

test("DocStore: el primer guardado tras insertar una foto grande ya va al hilo y escribe lo mismo", async () => {
  const store = new DocStore(dir, { serializer: { workerFrom: 64 * 1024 } });
  stores.push(store);
  await store.init();
  const id = await store.create("Fotos");
  await store.flush();
  const before = await store.get(id);
  const photo = photoDoc(7, 1, 256).pages[0]!.children.at(-1)!;
  const next: JavDocument = { ...before, pages: [{ ...before.pages[0]!, children: [...before.pages[0]!.children, photo] }, ...before.pages.slice(1)] };
  await store.commit(id, next, { agent: "Tú", summary: "foto", nodeIds: [photo.id] });
  await store.flush();
  const serializer = (store as unknown as { serializer: DocumentSerializer }).serializer;
  assert.equal(serializer.running, true, "el primer guardado con la foto ya usó el hilo");
  assert.equal(await readFile(join(dir, `${id}.jav`), "utf8"), docText(await store.get(id)));
  await serializer.close();
});

test("si el hilo se cae, lo pendiente y lo siguiente se hace en el hilo principal", async () => {
  const s = serializer();
  await s.serialize(blankDocument("Arranque"));
  const worker = (s as unknown as { worker: { terminate(): Promise<number> } }).worker;
  const doc = trickyDoc();
  const pending = s.serialize(doc);
  const errors: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => { errors.push(args); };
  try {
    await worker.terminate();
    const out = await pending;
    assert.equal(out.hash, sha256(docText(doc)));
    const after = await s.serialize(doc);
    assert.equal(after.snapshot, null, "ya en el hilo principal");
    assert.equal(after.hash, out.hash);
  } finally {
    console.error = original;
  }
  assert.equal(errors.length, 1, "un aviso visible, una vez");
});

test("close resuelve lo pendiente", async () => {
  const s = serializer();
  const doc = trickyDoc();
  const pending = s.serialize(doc);
  await s.close();
  assert.equal((await pending).hash, sha256(docText(doc)));
});

test("instantáneas: las antiguas (indentadas) y las compactas se leen igual; alteradas o enormes fallan", async () => {
  const files = new HistoryFiles(dir, () => 64 * 1024 * 1024);
  await files.ensure("doc");
  const doc = trickyDoc();
  const text = docText(doc);
  const hash = sha256(text);
  const snap = join(dir, HISTORY_DIR, "doc", "snap", `${hash}.json.gz`);

  // Formato anterior: el texto del `.jav` comprimido tal cual (lo que escribía la versión previa).
  await writeFile(snap, gzipSync(Buffer.from(text, "utf8")));
  assert.equal(await files.readSnapshot("doc", hash), text);
  assert.equal(files.readSnapshotSync("doc", hash), text);

  // Formato compacto escrito por `putSnapshot({ doc })` y por el hilo (`{ gz }`).
  await files.removeSnapshot("doc", hash);
  const bytes = await files.putSnapshot("doc", hash, { doc }, new Map());
  const raw = gunzipSync(await readFile(snap)).toString("utf8");
  assert.ok(raw.startsWith(COMPACT_SNAPSHOT_MARK));
  assert.ok(bytes < gzipSync(Buffer.from(text)).length, "más pequeña que la antigua");
  assert.equal(await files.readSnapshot("doc", hash), text);
  assert.equal(files.readSnapshotSync("doc", hash), text);
  assert.equal((await lstat(snap)).mode & 0o777, 0o600);

  // Alterada: otro documento bajo la misma huella.
  await writeFile(snap, gzipSync(Buffer.from(compactSnapshotText(blankDocument("Otro")))));
  await assert.rejects(files.readSnapshot("doc", hash), /alterada/);
  assert.throws(() => files.readSnapshotSync("doc", hash), /alterada/);
  // Compacta que no es JSON.
  await writeFile(snap, gzipSync(Buffer.from(COMPACT_SNAPSHOT_MARK + "{")));
  await assert.rejects(files.readSnapshot("doc", hash));

  // El tope se aplica al texto indentado reconstruido (como antes con `maxOutputLength`).
  const small = new HistoryFiles(dir, () => text.length - 1);
  await writeFile(snap, gzipSync(Buffer.from(compactSnapshotText(doc))));
  await assert.rejects(small.readSnapshot("doc", hash), /demasiado grande/);
  assert.throws(() => small.readSnapshotSync("doc", hash), /demasiado grande/);
});

async function openStore(): Promise<DocStore> {
  const s = new DocStore(dir, { serializer: { workerFrom: 0 } });
  stores.push(s);
  await s.init();
  return s;
}

async function rename(s: DocStore, id: string, name: string) {
  const doc = await s.get(id);
  await s.commit(id, { ...doc, name }, { agent: "Tú", summary: name, nodeIds: [] });
}

test("DocStore con hilo: `.jav` indentado, instantáneas compactas, orden de guardados y reinicio", async () => {
  let s = await openStore();
  const id = await s.create("Base", "blank");
  await s.flush();
  // Varios commits seguidos con guardados en curso: el archivo acaba con el último.
  for (let i = 1; i <= 5; i++) {
    await rename(s, id, `Paso ${i}`);
    if (i % 2) await new Promise((r) => setTimeout(r, 300));
  }
  await s.flush();
  const onDisk = await readFile(join(dir, `${id}.jav`), "utf8");
  assert.equal(onDisk, docText(await s.get(id)), "el `.jav` sigue siendo el texto indentado");
  const snapDir = join(dir, HISTORY_DIR, id, "snap");
  const names = (await readdir(snapDir)).filter((n) => n.endsWith(".json.gz"));
  assert.ok(names.length >= 3);
  for (const name of names) {
    assert.ok(gunzipSync(await readFile(join(snapDir, name))).toString("utf8").startsWith(COMPACT_SNAPSHOT_MARK));
  }
  // La firma recordada tras publicar es la del archivo ya renombrado: el guardado siguiente no lo relee.
  const persisted = (s as unknown as { persisted: Map<string, { file: { hash: string; sig: string } | null }> }).persisted.get(id)!;
  assert.equal(persisted.file?.sig, statSig(await lstat(join(dir, `${id}.jav`))));
  assert.equal(persisted.file?.hash, sha256(onDisk));

  await s.flush();
  stores.splice(stores.indexOf(s), 1);
  s = await openStore();
  assert.equal((await s.get(id)).name, "Paso 5");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Paso 4");
});

test("un historial escrito con instantáneas antiguas se sigue abriendo y deshaciendo", async () => {
  let s = await openStore();
  const id = await s.create("Base", "blank");
  await s.flush();
  for (const name of ["Uno", "Dos", "Tres"]) await rename(s, id, name);
  await s.flush();
  stores.splice(stores.indexOf(s), 1);
  // Reescribe cada instantánea en el formato anterior (texto indentado), como si viniera de la versión previa.
  const snapDir = join(dir, HISTORY_DIR, id, "snap");
  for (const name of await readdir(snapDir)) {
    const raw = gunzipSync(await readFile(join(snapDir, name))).toString("utf8");
    const legacy = docText(JSON.parse(raw.slice(COMPACT_SNAPSHOT_MARK.length)) as JavDocument);
    assert.equal(sha256(legacy), name.slice(0, 64));
    await writeFile(join(snapDir, name), gzipSync(Buffer.from(legacy)));
  }
  s = await openStore();
  assert.equal((await s.get(id)).name, "Tres");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Dos");
  assert.equal(s.undo(id, "Tú"), true);
  assert.equal((await s.get(id)).name, "Uno");
  await s.flush();
  assert.equal(JSON.parse(await readFile(join(dir, `${id}.jav`), "utf8")).name, "Uno");
});

test("borrar un documento mientras su guardado está en el hilo no lo vuelve a escribir", async () => {
  const s = await openStore();
  const keep = await s.create("Activo", "blank");
  const id = await s.create("Borrar", "blank");
  await s.flush();
  await s.activate(keep);
  await rename(s, id, "Cambio");
  const flushing = s.flush();
  await s.remove(id);
  await flushing;
  await s.flush();
  await assert.rejects(lstat(join(dir, `${id}.jav`)));
});
