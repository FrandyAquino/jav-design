import assert from "node:assert/strict";
import { test } from "node:test";
import { READ_TOOLS } from "../../../src/core/agents/tools.ts";
import { DELIVERY_TURN_ENV } from "../../../src/server/api/deliveryCall.ts";
import { APPROVED, AUDIT, deliveryFixture, SHOT } from "../../helpers/deliveryReuse.ts";

type Fixture = Awaited<ReturnType<typeof deliveryFixture>>;
const prepare = async (f: Fixture) => {
  const designer = await f.begin();
  await f.edit(designer.agent);
  const png = await f.read(designer, "screenshot", SHOT);
  const audit = await f.read(designer, "auditDesign", AUDIT);
  const critic = await f.finish(designer);
  assert.equal(critic.role, "critic");
  return { designer, critic, png, audit };
};
const approved = (turn: Awaited<ReturnType<Fixture["begin"]>>) =>
  turn.thread.items.some(item => item.text === "El Crítico aprobó el diseño");
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("reutiliza PNG y auditoría exactos con dos lecturas por herramienta y un veredicto independiente", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { designer, critic, png, audit } = await prepare(f);
  assert.equal(critic.thread.deliveryVerification?.status, "unverified");
  assert.notEqual(designer.call.token, critic.call.token);
  assert.ok(critic.args.includes(`mcp_servers.jav-design.env_vars=["${DELIVERY_TURN_ENV}"]`));
  assert.ok(critic.args.every(arg => !arg.includes(critic.call.token!)));
  const enabled = critic.args.find(arg => arg.startsWith("mcp_servers.jav-design.enabled_tools="))!.split("=")[1]!;
  assert.deepEqual(JSON.parse(enabled), READ_TOOLS);
  assert.deepEqual(await f.read(critic, "screenshot", SHOT), png);
  assert.deepEqual(await f.read(critic, "auditDesign", AUDIT), audit);
  assert.deepEqual(f.state.physical, { screenshot: 1, auditDesign: 1 });
  assert.deepEqual(f.reads.map(({ agent, kind, ok }) => [agent, kind, ok]), [
    [designer.agent, "screenshot", true], [designer.agent, "audit", true],
    [critic.agent, "screenshot", true], [critic.agent, "audit", true],
  ]);
  assert.equal(critic.thread.deliveryVerification?.status, "verified");
  await f.finish(critic, APPROVED);
  assert.equal(approved(critic), true);
});

test("los hallazgos del Crítico prevalecen aun con evidencia objetiva reutilizada", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { critic } = await prepare(f);
  await f.read(critic, "screenshot", SHOT);
  await f.read(critic, "auditDesign", AUDIT);
  assert.equal(critic.thread.deliveryVerification?.status, "verified");
  const fix = await f.finish(critic, `1. [media] hero — etiqueta ambigua — describe la acción\n${APPROVED}`);
  assert.equal(approved(critic), false);
  assert.equal(fix.role, "designer");
  await f.read(fix, "screenshot", SHOT);
  await f.read(fix, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 2, auditDesign: 2 });
  await f.finish(fix);
});

test("un token ajeno, tardío o ausente no reutiliza ni acredita evidencia; el Crítico debe leer", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { designer, critic } = await prepare(f);
  const other = await f.begin({ role: "critic" });
  const unauthorized = [
    { ...critic, call: designer.call },
    { ...critic, call: other.call },
    { ...critic, call: { signal: AbortSignal.abort(), token: critic.call.token } },
    { ...critic, call: { signal: new AbortController().signal } },
    { ...other, call: critic.call },
  ];
  for (const request of unauthorized) {
    await f.read(request, "screenshot", SHOT);
    await f.read(request, "auditDesign", AUDIT);
  }
  assert.deepEqual(f.state.physical, { screenshot: 6, auditDesign: 6 });
  assert.equal(f.reads.length, 2);
  await f.finish(other);
  await f.finish(critic, APPROVED);
  assert.equal(approved(critic), false);
  assert.match(critic.thread.items.at(-1)!.text, /Revisión sin certificar/);
});

test("los cambios de escala, contexto, expansión, raíz, página o ventana ejecutan el RPC físico", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { critic } = await prepare(f);
  for (const options of [
    { ...SHOT, scale: 1 }, { ...SHOT, context: 24 }, { ...SHOT, expand: true },
    { ...SHOT, id: "other" }, { ...SHOT, id: "child" }, { page: f.otherPage, scale: 2 },
  ]) {
    await f.read(critic, "screenshot", options);
  }
  for (const options of [{ ids: ["other"] }, { ids: ["child"] }, { page: f.otherPage }, { ...AUDIT, page: f.pageId }]) {
    await f.read(critic, "auditDesign", options);
  }
  await assert.rejects(f.read(critic, "auditDesign", { ...AUDIT, page: f.otherPage }), /no existe en el alcance/);
  assert.deepEqual(f.state.physical, { screenshot: 7, auditDesign: 6 });
  assert.equal(critic.thread.deliveryVerification?.status, "unverified");
  f.state.connected = false;
  await assert.rejects(f.read(critic, "screenshot", SHOT), /editor no está abierto/);
  f.state.connected = true;
  f.view.generation++;
  await f.read(critic, "screenshot", SHOT);
  await f.read(critic, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 8, auditDesign: 7 });
  await f.finish(critic);
});

test("una lectura de otro documento con los mismos ids siempre se ejecuta sin acreditar la entrega", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { critic } = await prepare(f);
  const otherDoc = await f.store.create("Otro", "blank");
  await f.raw.batch!({ docId: otherDoc, ops: [{ op: "insert", node: { type: "frame", id: "hero", width: 123, height: 12 } }] });
  await f.read(critic, "auditDesign", { ...AUDIT, docId: otherDoc });
  await assert.rejects(f.read(critic, "screenshot", { ...SHOT, docId: otherDoc }), /cambió de documento/);
  assert.deepEqual(f.state.physical, { screenshot: 2, auditDesign: 2 });
  assert.equal(critic.thread.deliveryVerification?.status, "unverified");
  await f.finish(critic);
});

test("commits entre turnos invalidan resultados, incluso en otra raíz y al volver al mismo contenido", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const designer = await f.begin();
  await f.edit(designer.agent);
  await f.read(designer, "screenshot", SHOT);
  await f.read(designer, "auditDesign", AUDIT);
  await f.edit("Tú", "other");
  assert.equal(f.store.undo(f.docId, "Tú"), true);
  assert.equal(designer.thread.deliveryVerification?.status, "verified", "la raíz tocada conserva su huella");
  const critic = await f.finish(designer);
  await f.read(critic, "screenshot", SHOT);
  await f.read(critic, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 2, auditDesign: 2 });
  assert.equal(critic.thread.deliveryVerification?.status, "verified");
  await f.finish(critic, APPROVED);
});

test("un cambio de dependencias o una revisión que cambia durante una lectura exige evidencia nueva", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { critic } = await prepare(f);
  await f.read(critic, "screenshot", SHOT);
  assert.equal(f.state.physical.screenshot, 1);
  await f.store.setVariables(f.docId, { accent: { type: "color", value: "#123456" } }, "Tú");
  f.state.duringAudit = async () => { await f.edit("Tú", "other"); };
  await f.read(critic, "auditDesign", AUDIT);
  f.state.duringAudit = undefined;
  assert.equal(f.state.physical.auditDesign, 2);
  assert.notEqual(f.reads.at(-1)!.before.revision, f.reads.at(-1)!.after.revision);
  assert.equal(critic.thread.deliveryVerification?.status, "stale");
  await f.read(critic, "auditDesign", AUDIT);
  assert.notEqual(critic.thread.deliveryVerification?.status, "verified");
  await f.read(critic, "screenshot", SHOT);
  assert.equal(f.state.physical.screenshot, 2);
  assert.equal(critic.thread.deliveryVerification?.status, "verified");
  await f.finish(critic, APPROVED);
});

test("una captura del Diseñador en vuelo que termina en otro turno no se atribuye al Crítico", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const designer = await f.begin();
  await f.edit(designer.agent);
  const entered = gate(), release = gate();
  f.state.duringScreenshot = async () => { entered.resolve(); await release.promise; };
  const pending = f.read(designer, "screenshot", SHOT);
  await entered.promise;
  const critic = await f.finish(designer);
  release.resolve();
  await pending;
  assert.equal(f.reads.length, 0);
  f.state.duringScreenshot = undefined;
  await f.read(critic, "screenshot", SHOT);
  assert.equal(f.state.physical.screenshot, 2);
  await f.finish(critic, APPROVED);
  assert.equal(approved(critic), false);
});

test("preview, captura fallida, captura sin recibo y auditoría truncada quedan fuera de la reutilización", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const designer = await f.begin();
  await f.edit(designer.agent);
  // Un resultado de propuesta llega por otro RPC y nunca entra al carril de captura/auditoría.
  const preview = await f.rpc.previewDesign!({ agent: "fixture-worker", ops: [{ op: "update", id: "hero", props: { width: 85 } }] });
  assert.equal((preview as { preview: boolean }).preview, true);
  assert.equal(f.reads.length, 0);
  f.state.attest = false;
  await f.read(designer, "screenshot", SHOT);
  f.state.fail = true;
  await assert.rejects(f.read(designer, "screenshot", SHOT), /Captura fallida/);
  f.state.fail = false;
  f.state.attest = true;
  const layers = Array.from({ length: 520 }, (_, i) => ({
    type: "text", id: `small-${i}`, text: "Contraste", x: 1, y: 18 * i, width: 100, height: 12, fontSize: 8, color: "#eeeeee",
  }));
  await f.raw.batch!({ agent: designer.agent, ops: [{ op: "insert", parent: "hero", node: {
    type: "frame", id: "many", width: 150, height: 10_000, fill: "#ffffff", children: layers,
  } }] });
  const limited = await f.read(designer, "auditDesign", AUDIT);
  assert.equal((limited as { truncated: boolean }).truncated, true);
  const critic = await f.finish(designer);
  await f.read(critic, "screenshot", SHOT);
  await f.read(critic, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 3, auditDesign: 2 });
  await f.finish(critic, APPROVED);
  assert.equal(approved(critic), false);
});

test("detener o restaurar una conversación impide usar sus capacidades previas", async t => {
  const f = await deliveryFixture();
  t.after(f.close);
  const { critic } = await prepare(f);
  await f.read(critic, "screenshot", SHOT);
  await f.read(critic, "auditDesign", AUDIT);
  assert.equal(critic.thread.deliveryVerification?.status, "verified");
  const oldRequest = { ...critic, call: { token: critic.call.token, signal: new AbortController().signal } };
  f.stop(critic);
  await f.read(oldRequest, "screenshot", SHOT);
  await f.finish(critic, APPROVED);
  assert.equal(approved(critic), false);
  const restored = await f.restart();
  assert.equal(restored.list()[0]!.deliveryVerification?.status, "stale");
  assert.equal(restored.turns.length, 0);
  await f.read(oldRequest, "screenshot", SHOT);
  await f.read(oldRequest, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 3, auditDesign: 2 });
  const newTask = await f.begin({ threadId: critic.thread.id, role: "critic" });
  await f.read(newTask, "screenshot", SHOT);
  await f.read(newTask, "auditDesign", AUDIT);
  assert.deepEqual(f.state.physical, { screenshot: 4, auditDesign: 3 });
  await f.finish(newTask);
});
