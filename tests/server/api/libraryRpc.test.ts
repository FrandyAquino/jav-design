import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { LIBRARY_REMOTE_MESSAGE, LIBRARY_ZONE_MESSAGE } from "../../../src/server/api/libraryRpc.ts";
import { createRpc, type EditorBridge, type RpcOptions } from "../../../src/server/api/rpc.ts";
import { READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };
const LIB = "lib-aaaaaaaaaa";
const NOW = "2026-01-01T00:00:00.000Z";

let dir = "";
let outside = "";
let store: DocStore;

const button = (extra: Partial<JavNode> = {}): JavNode => ({
  id: "btn",
  type: "frame",
  name: "Botón",
  reusable: true,
  width: 120,
  height: 40,
  fill: "$color.primary",
  children: [{ id: "btn-label", type: "text", name: "Texto", text: "OK" }],
  ...extra,
});

function rawDoc(name: string, children: JavNode[], extra: Partial<JavDocument> = {}): JavDocument {
  return {
    format: "jav",
    version: 2,
    name,
    variables: { "color.primary": { type: "color", value: "#0362F3" } },
    pages: [{ id: "p1", name: "Página 1", children }],
    meta: { createdWith: "Jav Design", createdAt: NOW, updatedAt: NOW },
    ...extra,
  } as JavDocument;
}

const writeDoc = (id: string, doc: JavDocument, where = dir) => writeFile(join(where, `${id}.jav`), JSON.stringify(doc));
const kitDoc = (children = [button()], libId = LIB) => rawDoc("Kit Marca", children, { library: { id: libId, name: "Kit Marca", publishedAt: NOW } });

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-librpc-"));
  outside = await mkdtemp(join(tmpdir(), "jav-librpc-out-"));
  await writeDoc("kit-marca", kitDoc());
  await writeDoc("app", rawDoc("App", [{ id: "card", type: "frame", name: "Tarjeta", width: 200, height: 100, children: [] }]));
  store = new DocStore(dir);
  await store.init();
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

const rpcWith = (options: RpcOptions = {}) => createRpc(store, bridge, new AttachmentStore(dir), options);
type R = Record<string, unknown>;

test("S10: un Crítico no publica, usa ni copia (primera línea, antes de validar parámetros)", async () => {
  const rpc = rpcWith({ readOnlyOf: (a) => a === "Juez · Crítico" });
  const before = store.activity.length;
  for (const p of [{ action: "__proto__" }, { action: "publish" }, { action: "use", library: "Kit Marca", components: ["Botón"] }]) {
    await assert.rejects(rpc.library!({ ...p, docId: "app", agent: "Juez · Crítico" }), { message: READ_ONLY_MESSAGE });
  }
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["btn"], docId: "app", agent: "Juez · Crítico" }), { message: READ_ONLY_MESSAGE });
  // Leer sí puede.
  const list = (await rpc.listLibraries!({ docId: "app", agent: "Juez · Crítico" })) as R;
  assert.equal((list.available as unknown[]).length, 1);
  assert.equal(store.activity.length, before, "sin commits");
});

test("S10: con zona, library se rechaza con LIBRARY_ZONE_MESSAGE; grupo en otro documento, por assertGroupDoc", async () => {
  const rpc = rpcWith({
    zoneOf: (a, d) => (a === "Nova · Diseñador" && d === "app" ? { zoneId: "card", name: "Nova · Tarjeta" } : null),
    groupDocOf: (a) => (a === "Nova · Diseñador" ? "app" : null),
  });
  await assert.rejects(rpc.library!({ action: "use", library: "Kit Marca", components: ["Botón"], docId: "app", agent: "Nova · Diseñador" }), {
    message: LIBRARY_ZONE_MESSAGE("Nova · Diseñador"),
  });
  await assert.rejects(rpc.library!({ action: "publish", docId: "kit-marca", agent: "Nova · Diseñador" }), /solo puede trabajar en «App»/);
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["btn"], docId: "kit-marca", agent: "Nova · Diseñador" }), /solo puede trabajar en «App»/);
  assert.match(LIBRARY_ZONE_MESSAGE("Nova · Diseñador"), /^Mientras trabaja en paralelo, Nova no puede usar ni cambiar librerías/);
});

test("S1/S3: acción, librería o documento hostiles (`__proto__`, `../`) dan error con texto y no leen nada fuera", async () => {
  await writeDoc("secreto", kitDoc([button()], "lib-cccccccccc"), outside);
  const rpc = rpcWith();
  await assert.rejects(rpc.library!({ action: "__proto__", docId: "app" }), /"action" debe ser publish/);
  await assert.rejects(rpc.library!({ action: "constructor", docId: "app" }), /"action" debe ser/);
  await assert.rejects(rpc.library!({ action: "use", library: "__proto__", components: ["x"], docId: "app" }), /No hay ninguna librería «__proto__»/);
  const traversal = `../${outside.split("/").pop()}/secreto`;
  await assert.rejects(rpc.library!({ action: "use", library: traversal, components: ["Botón"], docId: "app" }), /No hay ninguna librería/);
  await assert.rejects(rpc.copyNodes!({ from: traversal, ids: ["btn"], docId: "app" }), /No hay ningún documento/);
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["../x"], docId: "app" }), /"ids" debe ser/);
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["__proto__"], docId: "app" }), /"ids" debe ser/);
  await assert.rejects(rpc.listLibraries!({ docId: "app", library: "lib-cccccccccc" }), /No hay ninguna librería/);
  await assert.rejects(rpc.library!({ action: "use", library: "x".repeat(500), components: ["x"], docId: "app" }), /como mucho 200/);
  await assert.rejects(rpc.library!({ action: "use", library: "Kit Marca", components: Array(21).fill("x"), docId: "app" }), /como mucho 20/);
});

test("S2: una librería que es un enlace simbólico no se lista ni se usa ni se copia", async () => {
  await writeDoc("fuera", kitDoc([button()], "lib-dddddddddd"), outside);
  await symlink(join(outside, "fuera.jav"), join(dir, "enlace.jav"));
  const rpc = rpcWith();
  const list = (await rpc.listLibraries!({ docId: "app" })) as { available: { docId: string }[] };
  assert.deepEqual(list.available.map((e) => e.docId), ["kit-marca"]);
  await assert.rejects(rpc.library!({ action: "use", library: "lib-dddddddddd", components: ["Botón"], docId: "app" }), /No hay ninguna librería/);
  // `list()` ya no sigue el enlace (lstat): ni siquiera aparece en la carpeta.
  await assert.rejects(rpc.copyNodes!({ from: "enlace", ids: ["btn"], docId: "app" }), /No hay ningún documento «enlace»/);
});

test("publicar: un commit «Publicar como librería», deshacer; una copia del archivo con el mismo id da id nuevo (S5)", async () => {
  const rpc = rpcWith();
  const res = (await rpc.library!({ action: "publish", docId: "app", agent: "Tú" })) as R;
  assert.equal(res.summary, "Publicar como librería");
  const lib = (await store.get("app")).library!;
  assert.match(lib.id, /^lib-[a-z0-9]{10}$/);
  assert.equal(lib.name, "App");
  assert.equal(store.activity.at(-1)!.summary, "Publicar como librería");
  // Ya publicada y única: sin commit.
  const n = store.activity.length;
  assert.equal(((await rpc.library!({ action: "publish", docId: "app" })) as R).unchanged, true);
  assert.equal(store.activity.length, n);
  assert.equal(store.undo("app", "Tú"), true);
  assert.equal((await store.get("app")).library, undefined);

  // Copia a mano de kit-marca: mismo id → al publicar la copia, id nuevo.
  await writeDoc("kit-copia", kitDoc());
  const again = (await rpc.library!({ action: "publish", docId: "kit-copia" })) as { library: { id: string } };
  assert.notEqual(again.library.id, LIB);
  const unpub = (await rpc.library!({ action: "unpublish", docId: "kit-copia" })) as R;
  assert.equal(unpub.summary, "Dejar de compartir la librería");
  await assert.rejects(rpc.library!({ action: "unpublish", docId: "kit-copia" }), /no está publicado/);
});

test("usar, getState, actualizar y quitar: un commit cada uno", async () => {
  const rpc = rpcWith({ randomId: (_a, n) => "a".repeat(n) });
  const plain = (await rpc.getState!({ docId: "app" })) as R;
  assert.equal("libraries" in plain, false);
  assert.equal("library" in plain, false);

  await assert.rejects(rpc.library!({ action: "use", library: "Kit Marca", components: ["Botón"], docId: "kit-marca" }), /Un documento no puede usar su propia librería/);
  const n = store.activity.length;
  const used = (await rpc.library!({ action: "use", library: "Kit Marca", components: ["Botón"], docId: "app", agent: "Nova · Diseñador" })) as {
    added: { original: string; id: string; name: string }[];
    summary: string;
  };
  assert.equal(store.activity.length, n + 1, "un commit");
  assert.equal(store.activity.at(-1)!.agent, "Nova · Diseñador");
  assert.equal(used.added[0].original, "btn");
  const copyId = used.added[0].id;
  assert.ok(copyId.startsWith("laaaa_"), copyId);
  const app = await store.get("app");
  assert.equal(app.libraries?.length, 1);
  assert.ok(locate(app, copyId), "la copia está en el consumidor");

  const state = (await rpc.getState!({ docId: "app" })) as {
    libraries: { id: string; state: string }[];
    pages: { id: string; library?: string }[];
    components: { id: string; library?: { id: string }; readOnly?: boolean }[];
  };
  assert.deepEqual(state.libraries.map((l) => [l.id, l.state]), [[LIB, "ok"]]);
  assert.equal(state.pages.filter((p) => p.library === LIB).length, 1);
  const comp = state.components.find((c) => c.id === copyId)!;
  assert.deepEqual([comp.library?.id, comp.readOnly], [LIB, true]);
  // Un componente en una página normal con `libraryRef` (insertado a mano) no es copia de librería: lo decide la página.
  await rpc.batch!({ docId: "app", page: "p1", ops: [{ op: "insert", node: { type: "frame", id: "falso", name: "Falso", reusable: true, width: 10, height: 10, libraryRef: { lib: LIB, id: "btn", hash: "0123456789abcdef" } } }] }).catch(() => {});
  const after = (await rpc.getState!({ docId: "app" })) as typeof state;
  const fake = after.components.find((c) => c.id === "falso");
  if (fake) assert.deepEqual([fake.library, fake.readOnly], [undefined, undefined]);
  const kitState = (await rpc.getState!({ docId: "kit-marca" })) as { library: { id: string } };
  assert.equal(kitState.library.id, LIB);

  // Cambio en el origen → outdated → update en un commit.
  const kit = await store.get("kit-marca");
  const next = structuredClone(kit);
  (next.pages[0].children[0] as JavNode).width = 160;
  await store.commit("kit-marca", next, { agent: "Tú", summary: "cambio", nodeIds: ["btn"] });
  const list = (await rpc.listLibraries!({ docId: "app" })) as { links: { state: string }[] };
  assert.equal(list.links[0].state, "outdated");
  const m = store.activity.length;
  await rpc.library!({ action: "update", library: "Kit Marca", docId: "app" });
  assert.equal(store.activity.length, m + 1);
  assert.equal(locate(await store.get("app"), copyId)?.node.width, 160);

  await rpc.library!({ action: "remove", library: LIB, docId: "app" });
  assert.equal((await store.get("app")).libraries?.length ?? 0, 0);
  assert.equal(store.undo("app", "Tú"), true, "un ⌘Z deshace quitar");
  assert.equal((await store.get("app")).libraries?.length, 1);
});

test("S5: con dos documentos con la misma librería, update no elige (pide reconnect)", async () => {
  const rpc = rpcWith();
  await rpc.library!({ action: "use", library: "Kit Marca", components: ["Botón"], docId: "app" });
  await writeDoc("kit-copia", kitDoc());
  const list = (await rpc.listLibraries!({ docId: "app" })) as { links: { state: string }[] };
  assert.equal(list.links[0].state, "ambiguous");
  await assert.rejects(rpc.library!({ action: "update", library: "Kit Marca", docId: "app" }), /Hay varios documentos/);
  // A mano, con `to` por documento, sí.
  await rpc.library!({ action: "reconnect", library: "Kit Marca", to: "kit-copia", docId: "app" });
  assert.equal((await store.get("app")).libraries?.[0].docId, "kit-copia");
});

test("S8: noRemote rechaza una librería con imágenes remotas; sin noRemote se copia como cadena", async () => {
  const img: JavNode = { id: "logo", type: "frame", name: "Logo", reusable: true, width: 40, height: 40, children: [{ id: "logo-img", type: "image", src: "https://example.com/x.png", width: 40, height: 40 }] };
  await writeDoc("kit-marca", kitDoc([button(), img]));
  const rpc = rpcWith();
  await assert.rejects(rpc.library!({ action: "use", library: "Kit Marca", components: ["Logo"], docId: "app", noRemote: true }), { message: LIBRARY_REMOTE_MESSAGE });
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["logo"], docId: "app", noRemote: true }), { message: LIBRARY_REMOTE_MESSAGE });
  assert.equal((await store.get("app")).libraries, undefined, "sin commit");
  await rpc.library!({ action: "use", library: "Kit Marca", components: ["Logo"], docId: "app" });
  assert.equal((await store.get("app")).libraries?.length, 1);
});

test("copyNodes: por batch con intent «Copiar de «Kit Marca»» y conflictos por nombre; replace en zona rechazado", async () => {
  // Mismo nombre de variable, otro valor en el destino → conflicto.
  const app = await store.get("app");
  const next = structuredClone(app);
  next.variables["color.primary"] = { type: "color", value: "#FF0000" };
  await store.commit("app", next, { agent: "Tú", summary: "var", nodeIds: [] });
  const zone = { zoneId: "card", name: "Nova · Tarjeta" };
  const rpc = rpcWith({ zoneOf: (a, d) => (a === "Nova · Diseñador" && d === "app" ? zone : null), groupDocOf: (a) => (a === "Nova · Diseñador" ? "app" : null) });
  const plain = { ...button(), id: "box", reusable: undefined, name: "Caja", children: [] } as JavNode;
  await writeDoc("kit-marca", kitDoc([button(), plain]));

  const res = (await rpc.copyNodes!({ from: "kit-marca", ids: ["box"], docId: "app", agent: "Tú" })) as { conflicts: string[] };
  assert.deepEqual(res.conflicts, ["color.primary"]);
  assert.ok(store.activity.at(-1)!.summary.startsWith("Copiar de «Kit Marca» · "), store.activity.at(-1)!.summary);
  assert.equal((await store.get("app")).variables["color.primary"].value, "#FF0000", "keep por defecto");

  // En zona: dentro del contenedor y con replace (cambia una variable existente) → rechazo del batch.
  const n = store.activity.length;
  await assert.rejects(rpc.copyNodes!({ from: "kit-marca", ids: ["box"], parent: "card", variables: "replace", docId: "app", agent: "Nova · Diseñador" }));
  assert.equal(store.activity.length, n);
  // Con rename (variables nuevas) y dentro del contenedor, sí.
  await rpc.copyNodes!({ from: "kit-marca", ids: ["box"], parent: "card", variables: "rename", docId: "app", agent: "Nova · Diseñador" });
  assert.equal(store.activity.length, n + 1);
});
