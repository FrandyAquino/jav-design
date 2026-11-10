import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { locate } from "../../../src/core/model/tree.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { READ_ONLY_MESSAGE } from "../../../src/server/api/guards.ts";
import { createSvgRpc, IMPORT_SVG_LABEL } from "../../../src/server/api/svgRpc.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><title>Logo</title>' +
  '<rect x="2" y="2" width="20" height="20" rx="4" fill="#0362F3"/><path d="M6 12 L12 6 L18 12 Z" fill="white"/>' +
  "<text x=\"0\" y=\"10\">Hola</text></svg>";

let dir = "";
let store: DocStore;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-svgrpc-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Prueba", "blank");
  await store.activate(id);
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const rootIds = async () => (await store.get()).pages[0]!.children.map((n) => n.id);

test("importSvg: un commit firmado «Importar SVG», devuelve id, tamaño, capas y avisos; un deshacer lo quita", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const docId = store.active;
  const roots = await rootIds();
  const activity = store.activity.length;

  const res = (await rpc.importSvg!({ svg: ICON, x: 40, y: 80, agent: "Claude Code" })) as Record<string, unknown>;
  assert.deepEqual(Object.keys(res).sort(), ["height", "id", "name", "nodes", "warnings", "width"]);
  assert.equal(res.name, "Logo", "el <title> nombra el frame");
  assert.equal(res.width, 24);
  assert.equal(res.height, 24);
  assert.equal(res.nodes, 3, "frame + rect + path");
  assert.ok((res.warnings as string[]).includes("1 texto no se importó"));

  assert.equal(store.activity.length, activity + 1, "un solo commit");
  const entry = store.activity.at(-1)!;
  assert.equal(entry.agent, "Claude Code");
  assert.ok(entry.summary.startsWith(`${IMPORT_SVG_LABEL} · `), entry.summary);

  const doc = await store.get();
  const frame = locate(doc, res.id as string)?.node;
  assert.ok(frame);
  assert.equal(frame.type, "frame");
  assert.equal(frame.x, 40);
  assert.equal(frame.y, 80);
  assert.deepEqual(await rootIds(), [...roots, res.id]);

  assert.equal(store.undo(docId, "Tú"), true);
  assert.deepEqual(await rootIds(), roots, "un ⌘Z quita la importación entera");
});

test("importSvg: dentro de parentId, con name (una línea) y docId", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const docId = store.active;
  await rpc.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "caja", name: "Caja", width: 200, height: 200 } }] });
  const res = (await rpc.importSvg!({ svg: ICON, parentId: "caja", name: "Mi\nicono", docId })) as { id: string; name: string };
  assert.equal(res.name, "Mi icono");
  const located = locate(await store.get(docId), res.id);
  assert.equal(located?.parent?.id, "caja");
});

test("importSvg: errores de conversión con «No se pudo importar el SVG: …» y sin commit", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir));
  const before = await store.get();
  const activity = store.activity.length;
  await assert.rejects(rpc.importSvg!({ svg: "<svg><g></svg>" }), /^Error: No se pudo importar el SVG: /);
  await assert.rejects(
    rpc.importSvg!({ svg: '<!DOCTYPE svg [<!ENTITY a "x">]><svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>' }),
    /^Error: No se pudo importar el SVG: .*DOCTYPE/,
  );
  await assert.rejects(rpc.importSvg!({ svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' }), { message: "No se pudo importar el SVG: no tiene nada que importar" });
  assert.equal(await store.get(), before);
  assert.equal(store.activity.length, activity);
});

test("importSvg: límites de los parámetros, antes de convertir nada", async () => {
  const seen: unknown[] = [];
  const srpc = createSvgRpc({ batch: async (p) => (seen.push(p), { bindings: { svg: "x" }, warnings: [] }) });
  await assert.rejects(srpc.importSvg({}), { message: 'falta el parámetro "svg"' });
  await assert.rejects(srpc.importSvg({ svg: 42 }), { message: 'falta el parámetro "svg"' });
  await assert.rejects(srpc.importSvg({ svg: "   " }), { message: 'falta el parámetro "svg"' });
  await assert.rejects(srpc.importSvg({ svg: "<svg>" + " ".repeat(1_000_000) + "</svg>" }), { message: "No se pudo importar el SVG: pesa más de 1 MB" });
  for (const parentId of ["a/b", "__proto__", "constructor", "x".repeat(129), 7, "con espacio"]) {
    await assert.rejects(srpc.importSvg({ svg: ICON, parentId }), { message: '"parentId" no es un id de nodo válido' }, String(parentId));
  }
  for (const x of [Number.NaN, Number.POSITIVE_INFINITY, "10", {}]) {
    await assert.rejects(srpc.importSvg({ svg: ICON, x }), { message: '"x" debe ser un número finito' }, String(x));
    await assert.rejects(srpc.importSvg({ svg: ICON, y: x }), { message: '"y" debe ser un número finito' }, String(x));
  }
  await assert.rejects(srpc.importSvg({ svg: ICON, name: 5 }), { message: '"name" debe ser texto' });
  await assert.rejects(srpc.importSvg({ svg: ICON, name: "n".repeat(61) }), { message: '"name" admite como mucho 60 caracteres' });
  assert.equal(seen.length, 0, "nada llega al lote");

  // Al lote solo viajan la op, la etiqueta, la firma y el documento (nunca el texto del SVG suelto).
  await srpc.importSvg({ svg: ICON, name: "n".repeat(60), agent: "Nova · Diseñador", docId: "d1", extra: "no" });
  const p = seen[0] as Record<string, unknown>;
  assert.deepEqual(Object.keys(p).sort(), ["agent", "docId", "intent", "ops"]);
  assert.equal(p.intent, IMPORT_SVG_LABEL);
  const ops = p.ops as { op: string; parent: unknown; as: string }[];
  assert.equal(ops.length, 1);
  assert.equal(ops[0]!.op, "insert");
  assert.equal(ops[0]!.parent, null);
});

test("importSvg: agente de grupo rechazado fuera de su contenedor (zoneOf) y aceptado dentro", async () => {
  const docId = store.active;
  const base = createRpc(store, bridge, new AttachmentStore(dir));
  await base.batch!({ ops: [{ op: "insert", node: { type: "frame", id: "z1", name: "Nova · Cabecera", width: 400, height: 200 } }] });
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), {
    zoneOf: (agent, d) => (agent.split(" · ")[0] === "Nova" && d === docId ? { zoneId: "z1", name: "Nova · Cabecera" } : null),
  });
  const before = await store.get();
  const activity = store.activity.length;
  await assert.rejects(rpc.importSvg!({ svg: ICON, agent: "Nova · Diseñador" }), /Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» \(z1\)/);
  await assert.rejects(rpc.importSvg!({ svg: ICON, parentId: "z0", agent: "Nova · Diseñador" }), /no existe|Nova solo puede/);
  assert.equal(await store.get(), before, "sin cambios");
  assert.equal(store.activity.length, activity);

  const res = (await rpc.importSvg!({ svg: ICON, parentId: "z1", agent: "Nova · Diseñador" })) as { id: string };
  assert.equal(locate(await store.get(), res.id)?.parent?.id, "z1");
  assert.equal(store.activity.at(-1)?.agent, "Nova · Diseñador");
});

test("importSvg: el Crítico de variantes no puede importar (readOnlyOf)", async () => {
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.startsWith("Iris") });
  const before = await store.get();
  const activity = store.activity.length;
  await assert.rejects(rpc.importSvg!({ svg: ICON, agent: "Iris · Crítico" }), { message: READ_ONLY_MESSAGE });
  assert.equal(await store.get(), before);
  assert.equal(store.activity.length, activity);
  // Otra firma, igual que siempre.
  await rpc.importSvg!({ svg: ICON, agent: "Nova · Diseñador" });
  assert.equal(store.activity.length, activity + 1);
});
