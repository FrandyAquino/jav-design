import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { CONCISE_LIMITS } from "../../../src/core/agents/toolLimits.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { fillSummary, shortText } from "../../../src/server/api/conciseView.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

type Rec = Record<string, unknown>;
const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-rpc-detail-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Detalle", "blank"));
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

const HEAVY = ["paths", "table", "chart", "motion", "prototype", "code", "devAnnotation", "speakerNotes", "stroke", "shadow", "padding", "overrides", "pathText"];

function* nodesIn(list: unknown): Generator<Rec> {
  for (const n of (list as Rec[]) ?? []) {
    yield n;
    yield* nodesIn(n.children);
  }
}

async function seed() {
  const long = "Texto largo ".repeat(40);
  await rpc.batch!({
    ops: [
      { op: "insert", node: { id: "card", type: "frame", name: "Tarjeta", x: 10, y: 20, width: 320, height: "hug", layout: "vertical", gap: 12, padding: 16, fill: [{ type: "solid", color: "#ffffff" }, { type: "solid", color: "#000000" }], stroke: { color: "#ddd", width: 1 }, speakerNotes: "notas", children: [
        { id: "card-title", type: "text", text: long, color: "#111111" },
        { id: "card-icon", type: "icon", icon: "arrow-right", width: 16, height: 16, color: "#333" },
        { id: "card-path", type: "path", width: 20, height: 20, viewBox: [0, 0, 20, 20], paths: [{ points: [{ x: 0, y: 0 }, { x: 20, y: 20 }] }], fill: "#f00" },
      ] } },
    ],
  });
  return long;
}

test("getNodes sin detail mantiene la vista completa de siempre", async () => {
  await seed();
  const full = (await rpc.getNodes({ ids: ["card"] })) as Rec;
  assert.equal(full.detail, undefined);
  const card = (full.nodes as Rec[])[0]!;
  assert.ok(card.stroke && card.padding && card.speakerNotes);
  assert.deepEqual(await rpc.getNodes({ ids: ["card"], detail: "full" }), full);
  assert.deepEqual(await rpc.getNodes({ ids: ["card"], detail: "otro" }), full);
});

test("getNodes concise: campos clave, texto recortado, relleno resumido y nada pesado", async () => {
  const long = await seed();
  const res = (await rpc.getNodes({ ids: ["card"], detail: "concise" })) as Rec;
  assert.equal(res.detail, "concise");
  const card = (res.nodes as Rec[])[0]!;
  assert.equal(card.id, "card");
  assert.equal(card.name, "Tarjeta");
  assert.equal(card.layout, "vertical");
  assert.equal(card.gap, 12);
  assert.equal(card.fill, "#ffffff +1");
  assert.equal(card.parent, null);
  assert.equal(typeof card.page, "string");
  const [title, icon, path] = card.children as Rec[];
  assert.ok(typeof title!.text === "string" && Array.from(title!.text as string).length <= CONCISE_LIMITS.textChars + 1);
  assert.notEqual(title!.text, long);
  assert.equal(icon!.icon, "arrow-right");
  assert.equal(path!.fill, "#f00");
  for (const n of nodesIn(res.nodes)) for (const key of HEAVY) assert.equal(n[key], undefined, `${String(n.id)}.${key}`);
});

test("getNodes concise respeta depth y el tope de nodos por respuesta", async () => {
  await seed();
  const shallow = (await rpc.getNodes({ ids: ["card"], detail: "concise", depth: 0 })) as Rec;
  const card = (shallow.nodes as Rec[])[0]!;
  assert.equal(card.children, undefined);
  assert.equal(card.childCount, 3);

  const many = Array.from({ length: CONCISE_LIMITS.maxNodes + 50 }, (_, i) => ({ id: `r${i}`, type: "rect", x: i, y: 0, width: 4, height: 4 }));
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "big", type: "frame", x: 0, y: 900, width: 100, height: 100, children: many } }] });
  const big = (await rpc.getNodes({ ids: ["big"], detail: "concise" })) as Rec;
  assert.equal(big.truncated, true);
  const root = (big.nodes as Rec[])[0]!;
  assert.equal(root.childCount, many.length);
  assert.equal([...nodesIn(big.nodes)].length, CONCISE_LIMITS.maxNodes);
});

test("getState concise: resumen de páginas, recuentos y nombres de tokens", async () => {
  await seed();
  const full = (await rpc.getState({})) as Rec;
  const concise = (await rpc.getState({ detail: "concise" })) as Rec;
  assert.equal(concise.detail, "concise");
  assert.equal(concise.components, undefined);
  assert.equal(concise.componentCount, (full.components as unknown[]).length);
  for (const pg of concise.pages as Rec[]) assert.deepEqual(Object.keys(pg).sort(), ["id", "name", "topLevel"]);
  const tokens = concise.tokens as Rec;
  assert.equal(tokens.total, (full.tokens as Rec).total);
  assert.equal(tokens.groups, undefined);
  for (const names of Object.values(tokens.names as Record<string, unknown[]>)) for (const n of names) assert.equal(typeof n, "string");
  assert.deepEqual(concise.topLevel, full.topLevel);
  assert.ok(JSON.stringify(concise).length < JSON.stringify(full).length);
  // Sin detail, la vista completa de siempre.
  assert.equal(full.detail, undefined);
  assert.ok(Array.isArray(full.components));
});

test("utilidades: shortText aplana y recorta; fillSummary por capas", () => {
  assert.equal(shortText("a\n\tb   c", 80), "a b c");
  assert.equal(shortText("abcdef", 3), "abc…");
  assert.equal(fillSummary(undefined), undefined);
  assert.equal(fillSummary("$surface"), "$surface");
  assert.equal(fillSummary({ type: "linear", stops: [] } as never), "linear");
});
