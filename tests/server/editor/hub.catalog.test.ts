import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Issue #25: el catálogo de proyectos se versiona aparte; un cambio de capas no vuelve a listar la carpeta.

function socket() {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  return { ws, sent };
}

const tick = () => new Promise((r) => setImmediate(r));

test("ocho cambios de capas con 240 proyectos no enumeran la carpeta ni reenvían el catálogo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-catalog-"));
  for (let i = 0; i < 240; i++) await writeFile(join(dir, `p-${String(i).padStart(3, "0")}.jav`), JSON.stringify(blankDocument(`Proyecto ${i}`)));
  const store = new DocStore(dir);
  try {
    await store.init();
    let lists = 0;
    const hub = new EditorHub(store, () => { lists++; return store.list(); });
    const { ws, sent } = socket();
    hub.add(ws);
    hub.subscribe(ws, 1);
    await hub.sendDoc(ws);
    assert.equal(sent.at(-1)?.type, "doc");
    assert.equal((sent.at(-1)?.documents as unknown[]).length, 240);
    const listed = lists;
    const id = store.active;
    for (let i = 0; i < 8; i++) {
      const doc = await store.get(id);
      await store.commit(id, { ...doc, pages: doc.pages.map((p, n) => n ? p : { ...p, name: `Página ${i}` }) }, { agent: "Tú", summary: "Capas", nodeIds: [] });
      await tick(); await tick();
    }
    const deltas = sent.filter(m => m.type === "doc:delta");
    assert.ok(deltas.length >= 1);
    assert.equal(lists, listed, "no se vuelve a listar la carpeta");
    assert.equal(deltas.filter(m => "documents" in m).length, 0, "el catálogo no viaja con cada delta");

    // Renombrar el activo cambia su entrada sin enumerar la carpeta.
    await store.commit(id, { ...await store.get(id), name: "Renombrado" }, { agent: "Tú", summary: "Nombre", nodeIds: [] });
    await tick(); await tick();
    const renamed = sent.at(-1)!;
    assert.equal(renamed.type, "doc:delta");
    assert.equal((renamed.documents as { id: string; name: string }[]).find(d => d.id === id)?.name, "Renombrado");
    assert.equal(lists, listed);

    // Un archivo externo aparece con la actualización explícita.
    await writeFile(join(dir, "z-externo.jav"), JSON.stringify(blankDocument("Externo")));
    await hub.refreshCatalog();
    await tick(); await tick();
    const refreshed = sent.at(-1)!;
    assert.equal(refreshed.type, "doc:delta");
    assert.equal((refreshed.documents as unknown[]).length, 241);
    const after = lists;
    const already = sent.length;
    await hub.refreshCatalog();
    // El autoguardado puede avisar (`doc:save`) durante la espera entre lecturas: se fuerza para que sea determinista.
    await store.flush();
    await tick(); await tick();
    assert.deepEqual(sent.slice(already).filter(m => m.type !== "doc:save"), [], "sin cambios no se reenvía nada");
    assert.equal(lists, after + 1);

    // Reconectar recibe el catálogo vigente.
    const again = socket();
    hub.add(again.ws);
    await hub.sendDoc(again.ws);
    assert.equal((again.sent.at(-1)?.documents as unknown[]).length, 241);
    hub.remove(ws); hub.remove(again.ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("doc:catalog concurrentes comparten la lectura sin devolver una lista anterior a la petición", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-catalog-burst-"));
  await writeFile(join(dir, "a.jav"), JSON.stringify(blankDocument("A")));
  const store = new DocStore(dir);
  try {
    await store.init();
    let lists = 0;
    const gates: (() => void)[] = [];
    let gated = false;
    const hub = new EditorHub(store, async () => {
      lists++;
      if (gated) await new Promise<void>(r => gates.push(r));
      return store.list();
    });
    const { ws, sent } = socket();
    hub.add(ws);
    hub.subscribe(ws, 1);
    await hub.sendDoc(ws);
    const base = lists;
    gated = true;
    const first = hub.refreshCatalog();
    await tick();
    assert.equal(lists, base + 1);
    // Llega un archivo y una ráfaga de peticiones mientras se lista: la lectura en curso empezó antes que ellas.
    await writeFile(join(dir, "b.jav"), JSON.stringify(blankDocument("B")));
    let settled = 0;
    const burst = Array.from({ length: 20 }, () => hub.refreshCatalog().then(() => { settled++; }));
    await tick();
    assert.equal(lists, base + 1, "la ráfaga no lanza más lecturas mientras hay una en curso");
    gates.shift()!();
    await first;
    assert.equal(settled, 0, "la lectura anterior a la ráfaga no la resuelve");
    for (let i = 0; i < 100 && gates.length === 0; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(lists, base + 2, "toda la ráfaga comparte una sola lectura nueva");
    gates.shift()!();
    await Promise.all(burst);
    await tick(); await tick();
    assert.equal(lists, base + 2);
    assert.equal((sent.at(-1)?.documents as unknown[]).length, 2);
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("terminateAll cancela la espera de una lectura de catálogo en cola sin listar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-catalog-stop-"));
  await writeFile(join(dir, "a.jav"), JSON.stringify(blankDocument("A")));
  const store = new DocStore(dir);
  try {
    await store.init();
    let lists = 0;
    const hub = new EditorHub(store, () => { lists++; return store.list(); });
    await hub.refreshCatalog();
    const base = lists;
    const queued = hub.refreshCatalog();
    await tick();
    const t0 = performance.now();
    hub.terminateAll();
    await queued;
    assert.ok(performance.now() - t0 < 100, "no espera la separación de 250 ms");
    assert.equal(lists, base, "tras cerrar no se vuelve a listar");
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
