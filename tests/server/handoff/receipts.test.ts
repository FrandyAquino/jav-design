import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createDesignContext, DESIGN_ABORT, DESIGN_CLI, DESIGN_CONSUMER } from "../../../src/server/api/designContext.ts";
import { createGuards } from "../../../src/server/api/guards.ts";
import { createDocLocks } from "../../../src/server/api/docLocks.ts";
import { createRpc, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { createReceiptStore } from "../../../src/server/handoff/receiptStore.ts";
import { createHandoffMessages } from "../../../src/server/editor/handoffMessages.ts";
import { receiptOf } from "../../../src/server/cli/handoff.ts";
import { compareDesign, type DesignReference } from "../../../src/server/cli/compareDesign.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import type { HandoffStatus } from "../../../src/core/handoff/receipts.ts";
import type { DesignComparison } from "../../../src/server/cli/compareDesign.ts";

function png(width: number, height: number) {
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const b of buf) {
      c ^= b;
      for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc((width * 4 + 1) * height);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

const IMAGE = png(40, 20).toString("base64");
const REF_SHA = createHash("sha256").update(Buffer.from(IMAGE, "base64")).digest("hex");
const ACTUAL = "b".repeat(64);
// Rutas autenticadas como las entrega el router desde la prueba firmada (aquí inyectadas directamente).
const A = { client: "codex", scope: "user", launcher: "lanzador-1" };
const B = { client: "claude", scope: "user", launcher: "lanzador-1" };
const A2 = { client: "codex", scope: "user", launcher: "lanzador-2" };
const CLI = { client: "cli", scope: "user", launcher: "" };
const RUN = "11111111-1111-4111-8111-111111111111";

async function setup(t: { after: (fn: () => Promise<void>) => void }) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "jav-receipts-")));
  const store = new DocStore(join(dir, "docs"));
  t.after(async () => { await store.flush(); await rm(dir, { recursive: true, force: true }); });
  await store.init();
  await store.activate(await store.create("Recibos", "blank"));
  const view = { windowId: "w", generation: 1, docId: store.active, pageId: store.activePage(), selection: [] as string[], home: false };
  let windows = [view];
  let consent = true;
  let now = 1_000_000;
  const bridge: EditorBridge = {
    connected: () => true,
    views: () => windows,
    request: async (type, payload) => {
      if (type === "handoff:consent") return consent;
      if (type === "screenshot")
        return { data: IMAGE, mimeType: "image/png", width: 40, height: 20, scale: 1, revision: payload.revision, documentHash: payload.documentHash,
          layout: [{ id: "txt", x: 0, y: 0, width: 10, height: 5 }] };
      throw Error("inesperado");
    },
  };
  const locks = createDocLocks();
  const rpc = createRpc(store, bridge, new AttachmentStore(dir), { exclusive: locks });
  await rpc.batch!({ ops: [{ op: "insert", node: { id: "card", type: "frame", name: "Ficha", width: 40, height: 20, children: [{ id: "txt", type: "text", text: "Hola" }] } }] });
  const notices: string[] = [];
  const receipts = createReceiptStore({ dir: join(dir, "private", "handoff-receipts"), now: () => now });
  let visible: string | undefined = store.active;
  const get = createDesignContext({
    store, bridge, guards: createGuards(store), options: { isChatAgent: (a) => a === "Chat" }, exclusive: locks,
    icons: async () => undefined, receipts, onHandoff: (id) => notices.push(id),
    clock: { now: () => now, setTimeout: () => 0, clearTimeout: () => {} },
  });
  t.after(async () => get.dispose());
  const replies: Record<string, unknown>[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (data: string) => replies.push(JSON.parse(data)) } as never;
  const messages = createHandoffMessages({ store, receipts, contexts: get.contextsFor, changed: (id) => notices.push(id), exclusive: locks, viewDocOf: () => visible });
  const editor = async (msg: Record<string, unknown>) => {
    await messages(ws, { ref: "r", docId: store.active, frameId: "card", ...msg });
    return replies.pop() as { ok: boolean; error?: string; result?: HandoffStatus };
  };
  const cli = (p: Record<string, unknown>) => get({ run: RUN, ...p, [DESIGN_CLI]: true, [DESIGN_CONSUMER]: CLI });
  const receipt = (extra: Record<string, unknown> = {}) => ({
    status: "match", viewportWidth: 40, referenceSha256: REF_SHA, actualSha256: ACTUAL, score: 100, pixels: 800, different: 0,
    regions: { checked: 1, failed: 0 }, overflowed: false, clipped: false,
    referenceSize: { width: 40, height: 20 }, actualSize: { width: 40, height: 20 }, ...extra,
  });
  return {
    dir, store, rpc, get, cli, editor, receipt, notices, receipts, locks,
    setVisible: (v: string | undefined) => { visible = v; },
    setConsent: (v: boolean) => { consent = v; }, setWindows: (w: typeof windows) => { windows = w; }, view,
    advance: (ms: number) => { now += ms; },
  };
}

async function context(s: Awaited<ReturnType<typeof setup>>, route: typeof A | null = A) {
  return ((await s.get({ id: "card", capture: false, ...(route && { [DESIGN_CONSUMER]: route }) })) as { contextId: string }).contextId;
}

test("recibo: solo la utilidad local con referencia autorizada registra una comparación", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await assert.rejects(s.get({ contextId, receipt: s.receipt() }), /contexto cambió|utilidad de exportación local/);
  await assert.rejects(s.get({ contextId, receipt: s.receipt(), [DESIGN_CONSUMER]: A }), /utilidad de exportación local/);
  await assert.rejects(s.cli({ contextId: "00000000-0000-4000-8000-000000000000", receipt: s.receipt() }), /contexto/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /referencia autorizada/);
  s.setConsent(false);
  await assert.rejects(s.cli({ contextId, reference: true, viewportWidth: 40 }), /no autorizó/);
  s.setConsent(true);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ referenceSha256: "c".repeat(64) }) }), /referencia autorizada/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ viewportWidth: 41 }) }), /referencia autorizada/);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt({ status: "different", score: 90, different: 80, regions: { checked: 1, failed: 1 }, failedRegions: ["otra"] }) }), /no se midieron/);
  await assert.rejects(s.cli({ contextId, receipt: { ...s.receipt(), path: "/tmp/x" } }), /inválidos/);
  await assert.rejects(s.cli({ contextId, agent: "Chat", receipt: s.receipt() }), /contexto|local/);
  const saved = (await s.cli({ contextId, receipt: s.receipt() })) as { status: string; receiptId: string };
  assert.equal(saved.status, "recorded");
  // Contexto, referencia y recibo avisan sin contenido: solo el id del documento.
  assert.deepEqual(s.notices, [s.store.active, s.store.active, s.store.active]);
  const status = (await s.editor({ type: "handoff:status" })).result!;
  assert.equal(status.receipts.length, 1);
  assert.equal(status.receipts[0]!.current, true);
  assert.equal(status.receipts[0]!.artifact, ACTUAL);
  assert.equal(status.contexts[0]!.referenceGranted, true);
  assert.equal("contextId" in status.contexts[0]!, false);
  // El archivo privado no guarda rutas ni contenido y no es legible por otros.
  const folder = join(s.dir, "private", "handoff-receipts");
  const [file] = await readdir(folder);
  assert.equal((await stat(join(folder, file!))).mode & 0o777, 0o600);
  assert.equal((await stat(folder)).mode & 0o777, 0o700);
  assert.doesNotMatch(await readFile(join(folder, file!), "utf8"), /\/tmp|Ficha|png/);
});

test("recibo: caducidad y ventana cerrada impiden registrar", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  s.setWindows([]);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
  s.setWindows([s.view]);
  s.advance(16 * 60_000);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
  assert.equal((await s.editor({ type: "handoff:status" })).result!.receipts.length, 0);
});

test("aceptación: solo el recibo vigente y comparado; un cambio posterior lo vuelve histórico", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const { receiptId, revision } = (await s.cli({ contextId, receipt: s.receipt() })) as { receiptId: string; revision: string };
  const unverified = (await s.cli({ contextId, receipt: { status: "unverified", viewportWidth: 40, referenceSha256: REF_SHA } })) as { receiptId: string };
  // Otra ventana (o Inicio) no acepta aunque conozca el recibo.
  s.setVisible(undefined);
  assert.match((await s.editor({ type: "handoff:accept", revision, receiptId })).error!, /esta ventana/);
  s.setVisible(s.store.active);
  assert.match((await s.editor({ type: "handoff:accept", revision, receiptId: unverified.receiptId })).error!, /no acredita/);
  assert.match((await s.editor({ type: "handoff:accept", revision: "x-1", receiptId })).error!, /cambió/);
  assert.match((await s.editor({ type: "handoff:accept", frameId: "otro", revision, receiptId })).error!, /no existe/);
  const accepted = await s.editor({ type: "handoff:accept", revision, receiptId });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.result!.receipts.find((r) => r.id === receiptId)!.accepted?.withDifferences, false);
  assert.match((await s.editor({ type: "handoff:accept", revision, receiptId })).error!, /ya está aceptado/);

  // Renombrar y deshacer producen revisiones nuevas: nada vuelve a ser vigente.
  await s.rpc.batch!({ ops: [{ op: "update", id: "card", props: { name: "Otra" } }] });
  let status = (await s.editor({ type: "handoff:status" })).result!;
  assert.ok(status.receipts.every((r) => !r.current));
  await s.rpc.undo!({});
  status = (await s.editor({ type: "handoff:status" })).result!;
  assert.ok(status.receipts.every((r) => !r.current));
  assert.equal(status.receipts.find((r) => r.id === receiptId)!.accepted !== undefined, true);
  assert.match((await s.editor({ type: "handoff:accept", revision: status.revision, receiptId: unverified.receiptId })).error!, /cambió|no acredita/);
  // Un contexto antiguo tampoco registra recibos nuevos tras el cambio.
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió|caducó/);
});

test("identidad: solo la misma ruta autenticada continúa el contexto; la CLI firmada, solo sus operaciones", async (t) => {
  const s = await setup(t);
  const contextId = await context(s, A);
  const check = (route: typeof A | undefined) => s.get({ contextId, check: true, ...(route && { [DESIGN_CONSUMER]: route }) });
  assert.equal(((await check(A)) as { status: string }).status, "current");
  for (const other of [B, A2, undefined]) await assert.rejects(check(other), /contexto cambió/, JSON.stringify(other));
  // La CLI firmada sí revalida (solo vigencia) el contexto de otro dueño; sin su marca local, no.
  assert.equal(((await s.cli({ contextId, check: true })) as { status: string }).status, "current");
  await assert.rejects(s.get({ contextId, check: true, [DESIGN_CONSUMER]: CLI }), /contexto cambió/);
  await assert.rejects(s.get({ contextId, cursor: "a".repeat(64) + ".1", [DESIGN_CLI]: true, [DESIGN_CONSUMER]: CLI }), /contexto cambió/);
  // La ruta no se puede declarar como parámetro: el esquema rechaza claves desconocidas.
  await assert.rejects(s.get({ contextId, check: true, designConsumer: A }), /inválidos/);
  // Un contexto de B no admite el recibo de una referencia obtenida para el de A.
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const other = await context(s, B);
  await assert.rejects(s.cli({ contextId: other, receipt: s.receipt() }), /referencia autorizada/);
  const saved = (await s.cli({ contextId, receipt: s.receipt() })) as { status: string };
  assert.equal(saved.status, "recorded");
  const status = (await s.editor({ type: "handoff:status" })).result!;
  assert.equal(status.receipts[0]!.consumer, "codex:user");
  assert.doesNotMatch(JSON.stringify(status), /lanzador/);
});

test("identidad: el recibo exige la ejecución que obtuvo la referencia y un consentimiento vigente", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  await assert.rejects(s.cli({ contextId, run: "22222222-2222-4222-8222-222222222222", receipt: s.receipt() }), /ejecución/);
  const legacy = await context(s);
  await s.get({ contextId: legacy, reference: true, viewportWidth: 40, [DESIGN_CLI]: true, [DESIGN_CONSUMER]: CLI });
  await assert.rejects(s.get({ contextId: legacy, receipt: s.receipt(), [DESIGN_CLI]: true, [DESIGN_CONSUMER]: CLI }), /ejecución/);
  s.advance(16 * 60_000);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /cambió o caducó/);
});

test("compatibilidad: un contexto sin firma se sigue leyendo y usando por la CLI, pero no registra recibos", async (t) => {
  const s = await setup(t);
  const contextId = await context(s, null);
  assert.equal(((await s.get({ contextId, check: true })) as { status: string }).status, "current");
  const ref = (await s.cli({ contextId, reference: true, viewportWidth: 40 })) as { reference: { contextId: string } };
  assert.equal(ref.reference.contextId, contextId);
  await assert.rejects(s.cli({ contextId, receipt: s.receipt() }), /no tiene un consumidor autenticado/);
  const status = (await s.editor({ type: "handoff:status" })).result!;
  assert.equal(status.contexts[0]!.consumer, null);
  assert.equal(status.receipts.length, 0);
});

test("autoridad: ni el MCP ni el chat registran o aceptan", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  // Ruta administrada del modelo sin la utilidad local, y la misma ruta marcada como CLI sin serlo.
  await assert.rejects(s.get({ contextId, run: RUN, receipt: s.receipt(), [DESIGN_CONSUMER]: A }), /utilidad de exportación local/);
  await assert.rejects(s.get({ contextId, run: RUN, receipt: s.receipt(), [DESIGN_CLI]: true, [DESIGN_CONSUMER]: A }), /utilidad de exportación local/);
  await assert.rejects(s.get({ contextId, run: RUN, receipt: s.receipt(), agent: "Chat", [DESIGN_CLI]: true, [DESIGN_CONSUMER]: CLI }), /contexto|local/);
  // Aceptar no existe en el RPC ni en el contexto de diseño.
  assert.equal(Object.keys(s.rpc).some((k) => /accept|handoff/i.test(k)), false);
  await assert.rejects(s.cli({ contextId, accept: true }), /inválidos/);
});

test("recibo: el servidor no confía en el estado declarado", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ status: "match", viewportWidth: 40, referenceSha256: REF_SHA }, /incompleta/],
    [{ actualSha256: undefined }, /incompleta/],
    [{ score: 99.93 }, /coincidencia con diferencias/],
    [{ different: 1 }, /coincidencia con diferencias/],
    [{ regions: { checked: 1, failed: 1 }, failedRegions: [] }, /citadas|coincidencia/],
    [{ overflowed: true }, /coincidencia con diferencias/],
    [{ clipped: true }, /coincidencia con diferencias/],
    [{ status: "different" }, /sin ninguna medida/],
    [{ regions: { checked: 1, failed: 2 } }, /más capas/],
    [{ different: 900 }, /más píxeles/],
    // Cobertura frente a la referencia servida (40×20 a escala 1, una región «txt»).
    [{ regions: { checked: 0, failed: 0 } }, /todas las regiones/],
    [{ regions: { checked: 2, failed: 0 } }, /todas las regiones/],
    [{ pixels: 799 }, /toda la imagen/],
    [{ referenceSize: { width: 41, height: 20 } }, /tamaño de referencia/],
    [{ actualSize: undefined }, /incompleta/],
    [{ actualSize: { width: 40.1, height: 20 } }, /coincidencia con diferencias/],
    [{ pixels: 801 }, /toda la imagen/],
    [{ status: "different", score: 50, different: 100, pixels: 799 }, /toda la imagen/],
    [{ status: "different", score: 90, different: 80, regions: { checked: 1, failed: 1 }, failedRegions: ["otra"] }, /no se midieron/],
  ];
  for (const [extra, error] of bad) {
    const input = extra.referenceSha256 ? extra : s.receipt(extra);
    await assert.rejects(s.cli({ contextId, receipt: input }), error, JSON.stringify(extra));
  }
  assert.equal((await s.editor({ type: "handoff:status" })).result!.receipts.length, 0);
  // Cobertura completa legítima: coincidencia exacta y diferencia con lienzo mayor que cita la capa medida.
  assert.equal(((await s.cli({ contextId, receipt: s.receipt() })) as { status: string }).status, "recorded");
  const larger = s.receipt({ status: "different", score: 80, different: 200, pixels: 1000, regions: { checked: 1, failed: 1 }, failedRegions: ["txt"] });
  assert.equal(((await s.cli({ contextId, receipt: larger })) as { status: string }).status, "recorded");
});

test("regresión: diferencia solo de tamaño CSS con PNG idéntico se registra como diferencia medida", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  const served = (await s.cli({ contextId, reference: true, viewportWidth: 40 })) as { image: string; reference: DesignReference & { contextId: string } };
  const png = Buffer.from(served.image, "base64");
  // El proyecto mide 40,1 px CSS; a escala 1 el PNG redondea a los mismos 40×20 píxeles.
  const manifest = {
    contextId, revision: served.reference.revision, frameId: served.reference.frameId, viewportWidth: 40, scale: 1,
    theme: served.reference.theme, width: 40.1, height: 20, regions: served.reference.regions, crop: "element",
    resourcesReady: true, buildId: "b1", buildIdAfter: "b1", overflow: false, clipped: false,
  };
  const report = await compareDesign(png, png, served.reference, manifest, join(s.dir, "comparacion"));
  assert.equal(report.status, "different");
  assert.equal(report.score, 100);
  const input = receiptOf(report, REF_SHA);
  assert.deepEqual([input.referenceSize, input.actualSize], [{ width: 40, height: 20 }, { width: 40.1, height: 20 }]);
  const saved = (await s.cli({ contextId, receipt: input })) as { status: string; receiptId: string };
  assert.equal(saved.status, "recorded");
  const shown = (await s.editor({ type: "handoff:status" })).result!.receipts.find((r) => r.id === saved.receiptId)!;
  assert.equal(shown.status, "different");
  assert.deepEqual(shown.actualSize, { width: 40.1, height: 20 });
  // Declararla coincidencia con esos tamaños se rechaza.
  await assert.rejects(s.cli({ contextId, receipt: { ...input, status: "match" } }), /coincidencia con diferencias/);
});

test("recibo: una llamada cancelada no registra nada", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(s.get({ contextId, receipt: s.receipt(), [DESIGN_CLI]: true, [DESIGN_ABORT]: controller.signal }));
  assert.equal((await s.editor({ type: "handoff:status" })).result!.receipts.length, 0);
});

test("aceptación: se valida y escribe dentro del candado del documento", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  const { receiptId, revision } = (await s.cli({ contextId, receipt: s.receipt() })) as { receiptId: string; revision: string };
  // Un commit que ya tiene el candado termina antes de que la aceptación compruebe la revisión.
  let release!: () => void;
  const held = s.locks(s.store.active, () => new Promise<void>((r) => { release = r; }));
  const pending = s.editor({ type: "handoff:accept", revision, receiptId });
  await new Promise((r) => setTimeout(r, 20));
  s.setVisible("otro");
  release();
  await held;
  assert.match((await pending).error!, /esta ventana/);
  s.setVisible(s.store.active);
  // Mismo candado que los commits (como en main.ts): aceptación y lote concurrentes se serializan. O se acepta la
  // revisión comparada y el lote la vuelve histórica después, o el lote entra antes y la aceptación se rechaza.
  const [late] = await Promise.all([
    s.editor({ type: "handoff:accept", revision, receiptId }),
    s.rpc.batch!({ ops: [{ op: "update", id: "card", props: { name: "Cambio" } }] }),
  ]);
  if (!late.ok) assert.match(late.error!, /cambió/);
  const after = (await s.editor({ type: "handoff:status" })).result!.receipts.find((r) => r.id === receiptId)!;
  assert.equal(after.current, false);
  assert.equal(after.accepted !== undefined, late.ok);
});

test("aceptación: reinicio del servidor no recupera vigencia; otro documento no ve los recibos", async (t) => {
  const s = await setup(t);
  const contextId = await context(s);
  await s.cli({ contextId, reference: true, viewportWidth: 40 });
  await s.cli({ contextId, receipt: s.receipt({ status: "different", score: 50, different: 400 }) });
  await s.store.flush();
  const restarted = new DocStore(s.store.dir);
  await restarted.init();
  await restarted.activate(s.store.active);
  const messages = createHandoffMessages({ store: restarted, receipts: s.receipts, changed: () => {}, exclusive: createDocLocks(), viewDocOf: () => restarted.active });
  const replies: { result?: HandoffStatus }[] = [];
  const ws = { OPEN: 1, readyState: 1, send: (d: string) => replies.push(JSON.parse(d)) } as never;
  await messages(ws, { type: "handoff:status", ref: "r", docId: restarted.active, frameId: "card" });
  assert.equal(replies[0]!.result!.receipts.length, 1);
  assert.equal(replies[0]!.result!.receipts[0]!.current, false);
  assert.equal((await s.receipts.list("otro-documento")).length, 0);
  await restarted.flush();
});

test("CLI: el resumen del recibo solo lleva cifras, huellas, tamaños e ids de capa", () => {
  const report = {
    status: "different", reason: "texto libre de la CLI", contextId: "c", revision: "r", frameId: "f", viewportWidth: 820, scale: 1,
    theme: {}, referenceSize: { width: 1, height: 1 }, thresholds: {} as never, actualSha256: ACTUAL, score: 0.9,
    different: 3, pixels: 100, regions: [{ name: "a", failed: true }, { name: "b", failed: false }] as never,
  } as DesignComparison;
  const input = receiptOf(report, REF_SHA);
  assert.deepEqual(input, {
    status: "different", viewportWidth: 820, referenceSha256: REF_SHA, actualSha256: ACTUAL, score: 0.9, different: 3, pixels: 100,
    regions: { checked: 2, failed: 1 }, failedRegions: ["a"], referenceSize: { width: 1, height: 1 },
  });
});
