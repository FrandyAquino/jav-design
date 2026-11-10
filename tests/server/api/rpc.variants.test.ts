import { OP_NAMES } from "../../../src/core/operations/opNames.ts";
import assert from "node:assert/strict";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { locate } from "../../../src/core/model/tree.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

/** Spec 031 · D11: variantes y propiedades por RPC (getState, batch con setInstance, Crítico, zonas, guía, MCP). */

const at = (v: unknown, ...path: (string | number)[]): unknown =>
  path.reduce<unknown>((acc, k) => (acc as Record<string | number, unknown>)[k], v);

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

const NOVA = "Nova · Diseñador";
const ZONE = { zoneId: "z1", name: "Nova · Cabecera" };
const JUDGE = "Iris · Crítico";
const READ_ONLY_MSG = "El Crítico de variantes solo puede mirar: no cambia el documento.";

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-rpc-variants-"));
  store = new DocStore(dir);
  await store.init();
  const id = await store.create("Variantes", "blank");
  await store.activate(id);
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const variant = (id: string, size: string, width: number) => ({
  type: "frame",
  id,
  name: `Botón ${size}`,
  reusable: true,
  variant: { size },
  width,
  height: 32,
  layout: "horizontal",
  children: [
    { type: "icon", id: `${id}-icon`, name: "Icono", icon: "star", width: 16, height: 16 },
    { type: "text", id: `${id}-label`, name: "Etiqueta", text: "Comprar" },
  ],
});

const PROPS = [
  { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
  { id: "showIcon", name: "Icono", type: "boolean", default: true },
];

/**
 * Lo que haría un agente en un lote: conjunto «Botón» (sm/md) → propiedades del conjunto → vínculos en cada
 * variante; un componente suelto «Tarjeta» con una booleana, «Fila» sin nada y una instancia de «Botón sm».
 */
async function seed(target = rpc, agent?: string) {
  return target.batch({
    ...(agent ? { agent } : {}),
    ops: [
      {
        op: "insert",
        node: {
          type: "frame",
          id: "btn-set",
          name: "Botón",
          x: 0,
          y: 0,
          width: "hug",
          height: "hug",
          layout: "horizontal",
          gap: 24,
          variantSet: { axes: [{ id: "size", name: "Tamaño", values: ["sm", "md"] }] },
          children: [variant("btn-sm", "sm", 96), variant("btn-md", "md", 120)],
        },
      },
      { op: "update", id: "btn-set", props: { componentProps: PROPS } },
      { op: "update", id: "btn-sm-label", props: { bind: { text: "label" } } },
      { op: "update", id: "btn-md-label", props: { bind: { text: "label" } } },
      { op: "update", id: "btn-sm-icon", props: { bind: { visible: "showIcon" } } },
      { op: "update", id: "btn-md-icon", props: { bind: { visible: "showIcon" } } },
      {
        op: "insert",
        node: {
          type: "frame",
          id: "card",
          name: "Tarjeta",
          reusable: true,
          x: 0,
          y: 200,
          width: 200,
          height: 120,
          componentProps: [{ id: "open", name: "Abierta", type: "boolean", default: false }],
        },
      },
      { op: "insert", node: { type: "frame", id: "row", name: "Fila", reusable: true, x: 0, y: 400, width: 200, height: 32 } },
      { op: "insert", node: { type: "frame", id: "z1", name: "Nova · Cabecera", x: 400, y: 0, width: 400, height: 200, children: [{ type: "instance", id: "cta", ref: "btn-sm" }] } },
    ],
  });
}

test("getState sin variantes ni propiedades: sin variantSets y components[] sin las claves nuevas", async () => {
  const blank = (await rpc.getState({})) as Record<string, unknown>;
  assert.ok(!("variantSets" in blank));
  await rpc.batch({ ops: [{ op: "insert", node: { type: "frame", id: "btn", name: "Botón", reusable: true, width: 80, height: 32 } }] });
  const state = (await rpc.getState({})) as Record<string, unknown>;
  assert.ok(!("variantSets" in state));
  assert.deepEqual(state.components, [{ id: "btn", name: "Botón", page: at(state, "page", "id"), children: [] }]);
});

test("batch de agente: conjunto + propiedades + vínculos; getState los describe", async () => {
  await seed();
  const doc = await store.get();
  assert.deepEqual(locate(doc, "btn-set")?.node.componentProps, PROPS);
  assert.deepEqual(locate(doc, "btn-md-label")?.node.bind, { text: "label" });
  assert.deepEqual(locate(doc, "btn-sm-icon")?.node.bind, { visible: "showIcon" });

  const state = (await rpc.getState({})) as Record<string, unknown>;
  const page = at(state, "page", "id");
  assert.deepEqual(state.variantSets, [
    {
      id: "btn-set",
      name: "Botón",
      page,
      axes: [{ id: "size", name: "Tamaño", values: ["sm", "md"] }],
      variants: [
        { id: "btn-sm", name: "Botón sm", values: { size: "sm" } },
        { id: "btn-md", name: "Botón md", values: { size: "md" } },
      ],
      props: PROPS,
    },
  ]);
  const comps = state.components as Record<string, unknown>[];
  const byId = (id: string) => comps.find((c) => c.id === id)!;
  assert.equal(byId("btn-sm").variantOf, "btn-set");
  assert.deepEqual(byId("btn-md").variant, { size: "md" });
  assert.ok(!("props" in byId("btn-sm")), "las propiedades de una variante están en variantSets");
  assert.deepEqual(byId("card").props, [{ id: "open", name: "Abierta", type: "boolean", default: false }]);
  assert.ok(!("variantOf" in byId("card")) && !("variant" in byId("card")));
  const row = byId("row");
  assert.ok(!("props" in row) && !("variantOf" in row) && !("variant" in row));
});

test("batch con setInstance: cambia de variante y fija propiedades", async () => {
  await seed();
  const res = await rpc.batch({ ops: [{ op: "setInstance", id: "cta", variant: { size: "md" }, props: { label: "Pagar", showIcon: false } }] });
  assert.ok((at(res, "changed") as string[]).includes("cta"));
  const cta = locate(await store.get(), "cta")!.node;
  assert.equal(cta.ref, "btn-md");
  assert.deepEqual(cta.propValues, { label: "Pagar", showIcon: false });
  // Por nombre de eje y null para volver al default.
  await rpc.batch({ ops: [{ op: "setInstance", id: "cta", variant: { Tamaño: "sm" }, props: { label: null } }] });
  const back = locate(await store.get(), "cta")!.node;
  assert.equal(back.ref, "btn-sm");
  assert.deepEqual(back.propValues, { showIcon: false });
});

test("readOnlyOf: el Crítico no puede usar setInstance y el documento no cambia", async () => {
  const jrpc = createRpc(store, bridge, new AttachmentStore(dir), { readOnlyOf: (agent) => agent.split(" · ")[0] === "Iris" });
  await seed(jrpc, "Tú");
  const before = JSON.stringify(await store.get());
  await assert.rejects(jrpc.batch({ agent: JUDGE, ops: [{ op: "setInstance", id: "cta", variant: { size: "md" } }] }), { message: READ_ONLY_MSG });
  await assert.rejects(jrpc.batch({ agent: JUDGE, ops: [{ op: "update", id: "btn-set", props: { componentProps: [] } }] }), { message: READ_ONLY_MSG });
  assert.equal(JSON.stringify(await store.get()), before);
});

/** RPC con zona: Nova solo puede tocar `z1` (que contiene la instancia `cta`); el conjunto queda fuera. */
async function zoned() {
  const docId = store.active;
  const zrpc = createRpc(store, bridge, new AttachmentStore(dir), {
    zoneOf: (agent, d) => (agent.split(" · ")[0] === "Nova" && d === docId ? ZONE : null),
  });
  await seed(zrpc, "Tú");
  return zrpc;
}

test("zoneOf: definir propiedades o variantes en un componente fuera de la zona se rechaza entero", async () => {
  const zrpc = await zoned();
  const before = JSON.stringify(await store.get());
  const outside = /^Nova solo puede cambiar lo que hay dentro de «Nova · Cabecera» \(z1\)\. Fuera de su contenedor: /;
  await assert.rejects(
    zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "btn-set", props: { componentProps: [...PROPS, { id: "hint", name: "Pista", type: "text", default: "" }] } }] }),
    (err: Error) => outside.test(err.message) && err.message.includes("«Botón» (btn-set)"),
  );
  await assert.rejects(
    zrpc.batch({ agent: NOVA, ops: [{ op: "update", id: "card", props: { componentProps: [] } }] }),
    (err: Error) => outside.test(err.message) && err.message.includes("«Tarjeta» (card)"),
  );
  // Mezclado con un cambio válido dentro de la zona: todo o nada.
  await assert.rejects(
    zrpc.batch({
      agent: NOVA,
      ops: [
        { op: "update", id: "cta", props: { x: 10 } },
        { op: "update", id: "btn-sm-label", props: { bind: null } },
      ],
    }),
    (err: Error) => outside.test(err.message) && err.message.includes("«Etiqueta» (btn-sm-label)"),
  );
  assert.equal(JSON.stringify(await store.get()), before);
});

test("zoneOf: setInstance sobre una instancia de su zona se acepta", async () => {
  const zrpc = await zoned();
  await zrpc.batch({ agent: NOVA, ops: [{ op: "setInstance", id: "cta", variant: { size: "md" }, props: { label: "Pagar" } }] });
  const doc = await store.get();
  const cta = locate(doc, "cta")!.node;
  assert.equal(cta.ref, "btn-md");
  assert.deepEqual(cta.propValues, { label: "Pagar" });
  // El conjunto no cambió.
  assert.deepEqual(locate(doc, "btn-set")?.node.componentProps, PROPS);
});

test("getGuidelines: «components» explica variantes y propiedades y «ops» menciona setInstance", async () => {
  const components = String(at(await rpc.guidelines({ topic: "components" }), "text"));
  assert.match(components, /\nVariantes y propiedades\n/);
  assert.match(components, /\{"op":"setInstance","id":"cta","variant":\{"size":"lg"\},"props":\{"label":"Pagar","showIcon":false\}\}/);
  assert.match(components, /Precedencia: variante < default < props de la instancia < overrides\./);
  assert.match(components, /components\[\]\.variantOf\/variant\/props/);
  const ops = String(at(await rpc.guidelines({ topic: "ops" }), "text"));
  assert.match(ops, /Variantes: un frame con "variantSet"/);
  assert.ok(ops.indexOf("Variantes: un frame") > ops.indexOf("Slots: un frame vacío"), "la línea va tras la de Slots");
});

test("mcp.ts: jav_batch_design admite setInstance en el enum y lo describe", async () => {
  const src = await readFile(new URL("../../../src/server/mcp.ts", import.meta.url), "utf8");
  const tool = src.slice(src.indexOf('"jav_batch_design"'), src.indexOf("server.registerTool(", src.indexOf('"jav_batch_design"')));
  assert.match(tool, /op: z\.enum\(OP_NAMES\)/);
  assert.ok((OP_NAMES as readonly string[]).includes("setInstance"));
  assert.match(tool, /Variantes y propiedades: un frame con variantSet agrupa componentes-variante/);
  assert.match(tool, /\\"op\\":\\"setInstance\\"/);
});
