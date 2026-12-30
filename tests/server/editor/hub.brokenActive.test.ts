import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { WebSocket } from "ws";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { EditorHub } from "../../../src/server/editor/hub.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

// Issue #24: un último proyecto activo ilegible no bloquea la conexión si hay otros sanos.

function socket() {
  const sent: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(JSON.parse(s)) } as unknown as WebSocket;
  return { ws, sent };
}

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "jav-broken-active-"));
  await writeFile(join(dir, ".jav-state.json"), JSON.stringify({ active: "a", pages: {} }));
  await writeFile(join(dir, "a.jav"), "{ esto no es json");
  await writeFile(join(dir, "b.jav"), JSON.stringify(blankDocument("Sano")));
  return dir;
}

test("con A dañado y B sano, el editor recibe B, A queda intacto y se informa del problema", async () => {
  const dir = await fixture();
  const store = new DocStore(dir);
  try {
    await store.init();
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await hub.sendDoc(ws);
    const doc = sent.find(m => m.type === "doc");
    assert.ok(doc, "llega un snapshot");
    assert.equal(doc.id, "b");
    assert.ok((doc.documents as { id: string }[]).some(d => d.id === "b"));
    // Aviso estructurado y persistente (lo pinta Inicio y el editor), no un error genérico de 6 s que Inicio tapa.
    assert.deepEqual(sent.filter(m => m.type === "doc:notice"), [{ type: "doc:notice", kind: "unreadable", id: "a", cause: "json" }]);
    assert.equal(sent.filter(m => m.type === "error").length, 0);
    // Una vez por conexión: otra publicación no lo repite.
    await hub.sendDoc(ws, true);
    assert.equal(sent.filter(m => m.type === "doc:notice").length, 1);
    await store.flush();
    assert.equal(await readFile(join(dir, "a.jav"), "utf8"), "{ esto no es json");
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("un espacio IDE ligado a su archivo no salta a otro proyecto", async () => {
  const dir = await fixture();
  const history = await mkdtemp(join(tmpdir(), "jav-broken-active-history-"));
  const store = new DocStore(dir, { hostCopy: true, historyParent: history });
  try {
    await store.init();
    assert.equal(store.active, "a");
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await assert.rejects(hub.sendDoc(ws));
    assert.equal(store.active, "a");
    assert.equal(sent.some(m => m.type === "doc"), false);
    assert.equal(await readFile(join(dir, "a.jav"), "utf8"), "{ esto no es json");
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
    await rm(history, { recursive: true, force: true });
  }
});

// El aviso dañado no debe llevar fragmentos del archivo ni rutas: mensaje fijo y causa de un catálogo cerrado.
for (const [kind, content, cause] of [
  ["JSON roto", '{"name": "SECRETO-7f3a-NO-FILTRAR", oops', "el archivo no es JSON válido"],
  ["esquema inválido", JSON.stringify({ name: 1, pages: "SECRETO-7f3a-NO-FILTRAR", SECRETO_7f3a: true }), "el contenido no es un documento Jav válido"],
] as const) {
  test(`aviso de proyecto dañado (${kind}): sin contenido del archivo ni rutas`, async () => {
    const dir = await fixture();
    await writeFile(join(dir, "a.jav"), content);
    const store = new DocStore(dir);
    try {
      await store.init();
      const hub = new EditorHub(store);
      const { ws, sent } = socket();
      hub.add(ws);
      await hub.sendDoc(ws);
      const message = String(store.unavailable?.message);
      assert.equal(message, `No se pudo abrir el proyecto «a» (${cause}); se abrió otro proyecto y el archivo quedó sin cambios.`);
      assert.doesNotMatch(message, /SECRETO|7f3a|\.jav|\//);
      const notice = sent.find(m => m.type === "doc:notice");
      assert.deepEqual(Object.keys(notice ?? {}).sort(), ["cause", "id", "kind", "type"]);
      assert.doesNotMatch(JSON.stringify(sent.filter(m => m.type !== "doc")), /SECRETO|7f3a/);
      hub.remove(ws);
    } finally {
      await store.flush();
      await rm(dir, { recursive: true, force: true });
    }
  });
}

// Sin ningún proyecto sano el error se relanza (y main.ts lo registra): tampoco lleva contenido del archivo.
for (const [kind, content, cause] of [
  ["JSON roto", 'SECRETO-7f3a-NO-FILTRAR {', "el archivo no es JSON válido"],
  ["esquema inválido", JSON.stringify({ name: 1, pages: "SECRETO-7f3a-NO-FILTRAR", SECRETO_7f3a: true }), "el contenido no es un documento Jav válido"],
] as const) {
  test(`sin proyecto sano (${kind}): el error relanzado no lleva contenido del archivo`, async () => {
    const dir = await mkdtemp(join(tmpdir(), "jav-broken-only-"));
    await writeFile(join(dir, ".jav-state.json"), JSON.stringify({ active: "a", pages: {} }));
    await writeFile(join(dir, "a.jav"), content);
    const store = new DocStore(dir);
    try {
      await store.init();
      const hub = new EditorHub(store);
      const { ws } = socket();
      hub.add(ws);
      const error = await hub.sendDoc(ws).then(() => undefined, (err: unknown) => err);
      assert.ok(error instanceof Error, "se relanza");
      assert.match(error.message, new RegExp(`«a».*${cause}`));
      assert.doesNotMatch(`${error.message}\n${error.stack ?? ""}\n${String((error as Error & { cause?: unknown }).cause ?? "")}`, /SECRETO|7f3a/);
      hub.remove(ws);
    } finally {
      await store.flush();
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("último proyecto dañado con historial: se avisa de que se restauró una versión anterior y se apartó la copia", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-broken-recovered-"));
  let store = new DocStore(dir);
  try {
    await store.init();
    const id = await store.create("Bueno", "blank");
    await store.activate(id);
    await store.commit(id, { ...await store.get(id), name: "Bueno 2" }, { agent: "Tú", summary: "Nombre", nodeIds: [] });
    await store.flush();
    await writeFile(join(dir, `${id}.jav`), "SECRETO-7f3a-NO-FILTRAR {");
    store = new DocStore(dir);
    await store.init();
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await hub.sendDoc(ws);
    assert.equal(sent.find(m => m.type === "doc")?.id, id);
    assert.deepEqual(sent.filter(m => m.type === "doc:notice"), [{ type: "doc:notice", kind: "recovered", id, name: "Bueno 2" }]);
    assert.doesNotMatch(JSON.stringify(sent.filter(m => m.type !== "doc")), /SECRETO|7f3a/);
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("último proyecto ilegible y su sustituto restaurado del historial: la misma conexión recibe los dos avisos", async () => {
  const dir = await mkdtemp(join(tmpdir(), "jav-broken-both-"));
  let store = new DocStore(dir);
  try {
    await store.init();
    const b = await store.create("Sustituto", "blank");
    await store.activate(b);
    await store.commit(b, { ...await store.get(b), name: "Sustituto 2" }, { agent: "Tú", summary: "Nombre", nodeIds: [] });
    await store.flush();
    // `a` (sin historial) es el último activo y no se puede leer; `b` también está dañado pero tiene historial.
    // Solo esos dos proyectos: el de arranque que crea la carpeta vacía sería un sustituto sano.
    for (const name of await readdir(dir)) if (name.endsWith(".jav") && name !== `${b}.jav`) await rm(join(dir, name));
    await writeFile(join(dir, "a.jav"), "SECRETO-7f3a-NO-FILTRAR {");
    await writeFile(join(dir, `${b}.jav`), "{ roto");
    await writeFile(join(dir, ".jav-state.json"), JSON.stringify({ active: "a", pages: {} }));
    store = new DocStore(dir);
    await store.init();
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    await hub.sendDoc(ws);
    assert.equal(sent.find(m => m.type === "doc")?.id, b);
    assert.deepEqual(sent.filter(m => m.type === "doc:notice"), [
      { type: "doc:notice", kind: "unreadable", id: "a", cause: "json" },
      { type: "doc:notice", kind: "recovered", id: b, name: "Sustituto 2" },
    ]);
    await hub.sendDoc(ws, true);
    assert.equal(sent.filter(m => m.type === "doc:notice").length, 2, "cada uno una sola vez");
    assert.doesNotMatch(JSON.stringify(sent.filter(m => m.type !== "doc")), /SECRETO|7f3a/);
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});

test("la presencia que llega antes de sustituir el activo ilegible no manda un error genérico (lo cubre doc:notice)", async () => {
  const dir = await fixture();
  const store = new DocStore(dir);
  try {
    await store.init();
    const hub = new EditorHub(store);
    const { ws, sent } = socket();
    hub.add(ws);
    hub.joinHuman(ws, "Persona");
    // El editor manda su presencia antes de recibir el primer snapshot: el activo sigue siendo el dañado.
    await hub.humanUpdate(ws, { docId: "", pageId: "", selection: [], cursor: null });
    await hub.humanSelection(ws, []);
    await hub.sendDoc(ws);
    assert.equal(sent.find(m => m.type === "doc")?.id, "b");
    assert.equal(sent.filter(m => m.type === "doc:notice").length, 1);
    hub.remove(ws);
  } finally {
    await store.flush();
    await rm(dir, { recursive: true, force: true });
  }
});
