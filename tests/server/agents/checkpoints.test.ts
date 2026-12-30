import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { MAX_REVERT_UNITS } from "../../../src/core/operations/revert.ts";
import { locate } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import {
  CHECKPOINT_ERRORS,
  conflictReasonText,
  createCheckpointRecorder,
  type CheckpointRecorder,
  type CheckpointStore,
} from "../../../src/server/agents/checkpoints.ts";
import { COMMITTED_EVENT, DocStore, type CommittedEvent } from "../../../src/server/storage/documents.ts";

const NOVA = "Nova · Diseñador";
const LUNA = "Luna · Diseñador";

let dir = "";
let s: DocStore;
let doc = "";
let recorders: CheckpointRecorder[] = [];

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-checkpoints-"));
  s = new DocStore(dir);
  await s.init();
  doc = await s.create("Landing");
  await s.activate(doc);
  // Base: un frame `box` con dos rects, firmado por la persona (fuera de cualquier encargo).
  await commitAs("Tú", [
    { op: "insert", node: { type: "frame", id: "box", name: "Caja", width: 400, height: 300, children: [
      { type: "rect", id: "a", name: "A", width: 10, height: 10 },
      { type: "rect", id: "b", name: "B", width: 20, height: 20 },
    ] } },
  ]);
});

afterEach(async () => {
  for (const r of recorders) r.dispose();
  recorders = [];
  await s.flush();
  await rm(dir, { recursive: true, force: true });
});

function recorder(opts: Partial<Parameters<typeof createCheckpointRecorder>[0]> = {}) {
  let n = 0;
  const r = createCheckpointRecorder({ store: s, newId: () => `c${++n}`, ...opts });
  recorders.push(r);
  return r;
}

async function commitAs(agent: string, ops: Op[], id = doc) {
  const next = applyOps(await s.get(id), ops).doc;
  await s.commit(id, next, { agent, summary: "lote", nodeIds: [] });
  return next;
}

const node = (d: JavDocument, id: string): JavNode | undefined => locate(d, id)?.node;

test("solo graba firmas con encargo abierto; otras firmas no cuentan como del agente", async () => {
  const r = recorder();
  await commitAs(NOVA, [{ op: "insert", parent: "box", node: { type: "rect", id: "antes" } }]);
  r.open("t1", 7, [NOVA]);
  await commitAs(NOVA, [
    { op: "insert", parent: "box", node: { type: "rect", id: "n1" } },
    { op: "insert", parent: "box", node: { type: "rect", id: "n2" } },
    { op: "update", id: "a", props: { width: 99 } },
  ]);
  await commitAs(LUNA, [{ op: "insert", parent: "box", node: { type: "rect", id: "luna" } }]);
  assert.deepEqual(r.infos("t1"), [{ id: "c1", itemId: 7, docId: doc, docName: "Landing", changed: 3, state: "open", review: { roots: [{ id: "box" }], laterCommits: 0, laterEdits: { you: 0, sameAgent: 0, other: 0 } } }]);
  const infos = r.close("t1");
  assert.deepEqual(infos, [{ id: "c1", itemId: 7, docId: doc, docName: "Landing", changed: 3, state: "ready", review: { roots: [{ id: "box" }], laterCommits: 0, laterEdits: { you: 0, sameAgent: 0, other: 0 } } }]);
  // Tras cerrar, Nova ya no graba en ese punto.
  await commitAs(NOVA, [{ op: "insert", parent: "box", node: { type: "rect", id: "despues" } }]);
  assert.equal(r.infos("t1")[0]!.changed, 3);
  // Firmas reservadas no abren nada.
  r.open("t2", 1, ["Tú", "Jav Agent · Diseñador"]);
  await commitAs("Tú", [{ op: "update", id: "b", props: { width: 1 } }]);
  assert.deepEqual(r.infos("t2"), []);
});

test("revert: un solo commit firmado «Tú», lo de Nova vuelve a la base y ⌘Z lo rehace", async () => {
  const changes: string[] = [];
  const r = recorder({ onChange: (t) => changes.push(t) });
  const before = await s.get(doc);
  r.open("t1", 1, [NOVA, "Nova · Diseñador UI/UX"], { agentName: "Nova" });
  await commitAs(NOVA, [{ op: "insert", parent: "box", node: { type: "rect", id: "n1" } }]);
  await commitAs("Nova · Diseñador UI/UX", [{ op: "update", id: "a", props: { width: 50 } }, { op: "delete", id: "b" }]);
  r.close("t1");

  const events: CommittedEvent[] = [];
  s.on(COMMITTED_EVENT, (e: CommittedEvent) => events.push(e));
  const outcome = await r.revert("t1", "c1");
  assert.equal(events.length, 1);
  assert.equal(events[0]!.agent, "Tú");
  assert.equal(events[0]!.summary, "Deshacer lo que hizo Nova");
  assert.equal(outcome.reverted, 3);
  assert.equal(outcome.revertedNodes, 3);
  assert.deepEqual(outcome.conflicts, []);
  assert.equal(outcome.info.state, "reverted");
  assert.deepEqual(r.infos("t1").map((i) => [i.state, i.changed]), [["reverted", 3]]);
  const after = await s.get(doc);
  assert.deepEqual(after.pages, before.pages);
  assert.equal(s.activity.at(-1)?.agent, "Tú");
  assert.ok(changes.includes("t1"));

  await assert.rejects(r.revert("t1", "c1"), { message: CHECKPOINT_ERRORS.already });
  // Un ⌘Z trae de vuelta lo de Nova.
  assert.equal(s.undo(doc, "Tú"), true);
  const redone = await s.get(doc);
  assert.ok(node(redone, "n1"));
  assert.equal(node(redone, "a")!.width, 50);
  assert.equal(node(redone, "b"), undefined);
});

test("conflictos: la persona, otro agente y el propio agente en otro encargo se distinguen", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [
    { op: "update", id: "a", props: { width: 11 } },
    { op: "update", id: "b", props: { width: 22 } },
    { op: "insert", parent: "box", node: { type: "rect", id: "n1", name: "Nueva", width: 5, height: 5 } },
    { op: "insert", parent: "box", node: { type: "rect", id: "n2", name: "Otra", width: 5, height: 5 } },
  ]);
  r.close("t1");
  await commitAs("Tú", [{ op: "update", id: "a", props: { width: 12 } }]);
  await commitAs(LUNA, [{ op: "update", id: "b", props: { width: 23 } }]);
  // Segundo encargo de Nova: toca n1, que ya era suyo en el primero.
  r.open("t1", 2, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "n1", props: { width: 6 } }]);
  r.close("t1");

  const out = await r.revert("t1", "c1");
  const byId = Object.fromEntries(out.conflicts.map((c) => [c.id, [c.code, c.reason]]));
  assert.deepEqual(byId, {
    a: ["changed", "la cambiaste después"],
    b: ["changed", "la cambió otro agente"],
    n1: ["changed", "la cambió Nova en otro encargo"],
  });
  assert.equal(out.conflicts.find((c) => c.id === "a")?.name, "A");
  assert.equal(out.reverted, 1); // n2
  const after = await s.get(doc);
  assert.equal(node(after, "n2"), undefined);
  assert.equal(node(after, "a")!.width, 12);
  assert.equal(node(after, "b")!.width, 23);
  assert.equal(node(after, "n1")!.width, 6);
  // El segundo encargo sigue disponible.
  assert.deepEqual(r.infos("t1").map((i) => [i.id, i.state]), [["c1", "reverted"], ["c2", "ready"]]);
});

test("conflicto `in-use` y `foreign` con texto propio", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [
    { op: "insert", node: { type: "frame", id: "comp", name: "Tarjeta", reusable: true, children: [] } },
    { op: "insert", node: { type: "frame", id: "zona", name: "Zona", width: 100, height: 100, children: [] } },
  ]);
  r.close("t1");
  await commitAs("Tú", [
    { op: "insert", node: { type: "instance", id: "uso", ref: "comp" } },
    { op: "insert", parent: "zona", node: { type: "rect", id: "mio" } },
  ]);
  const out = await r.revert("t1", "c1");
  assert.deepEqual(
    Object.fromEntries(out.conflicts.map((c) => [c.id, [c.code, c.reason]])),
    { comp: ["in-use", "la usa una instancia que se queda"], zona: ["foreign", "tiene dentro capas que no son de Nova"] },
  );
  assert.equal(conflictReasonText("missing-parent", "Nova", undefined, new Set()), "su contenedor ya no existe");
  // Todo en conflicto: no hay commit y el punto sigue sin deshacer.
  assert.equal(out.reverted, 0);
  assert.equal(r.infos("t1")[0]!.state, "ready");
});

test("revert con el hilo trabajando o con otro documento activo → error con su texto", async () => {
  let running = false;
  const r = recorder({ isRunning: () => running });
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 77 } }]);
  await assert.rejects(r.revert("t1", "c1"), { message: "Detén a Nova para deshacer su trabajo" });
  r.close("t1");
  running = true;
  await assert.rejects(r.revert("t1", "c1"), { message: "Detén a Nova para deshacer su trabajo" });
  running = false;

  const other = await s.create("Otro");
  await s.activate(other);
  await assert.rejects(r.revert("t1", "c1"), { message: "Abre «Landing» para deshacer este encargo" });
  await s.activate(doc);
  await assert.rejects(r.revert("t1", "nope"), { message: CHECKPOINT_ERRORS.missing });
  await assert.rejects(r.revert("otro-hilo", "c1"), { message: CHECKPOINT_ERRORS.missing });
  const out = await r.revert("t1", "c1");
  assert.equal(out.reverted, 1);
  assert.equal(node(await s.get(doc), "a")!.width, 10);
});

test("máx. 3 encargos con punto por hilo; los que no cambian nada no cuentan", async () => {
  const r = recorder();
  for (let i = 1; i <= 4; i++) {
    r.open("t1", i, [NOVA]);
    await commitAs(NOVA, [{ op: "insert", parent: "box", node: { type: "rect", id: `e${i}` } }]);
    r.close("t1");
    // Encargo sin cambios entre medias.
    r.open("t1", 100 + i, [NOVA]);
    r.close("t1");
  }
  assert.deepEqual(r.infos("t1").map((i) => i.itemId), [2, 3, 4]);
  // Encargo que cambia y deshace lo suyo con ⌘Z (vía travel): nada que deshacer, se descarta.
  r.open("t1", 9, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 3 } }]);
  assert.equal(s.undo(doc, NOVA), true);
  assert.equal(r.infos("t1").length, 3);
  r.close("t1");
  assert.deepEqual(r.infos("t1").map((i) => i.itemId), [2, 3, 4]);
});

test("un punto por documento tocado en el mismo encargo", async () => {
  const r = recorder();
  const second = await s.create("Segundo");
  await commitAs("Tú", [{ op: "insert", node: { type: "rect", id: "r", width: 1, height: 1 } }], second);
  r.open("t1", 5, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 1 } }]);
  await commitAs(NOVA, [{ op: "update", id: "r", props: { width: 2 } }], second);
  const infos = r.close("t1");
  assert.deepEqual(infos.map((i) => [i.docName, i.itemId, i.changed]), [["Landing", 5, 1], ["Segundo", 5, 1]]);
});

test(`tooBig a ${MAX_REVERT_UNITS + 1} unidades: visible, sin deshacer`, async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  const current = await s.get(doc);
  const next = structuredClone(current);
  const many: JavNode[] = Array.from({ length: MAX_REVERT_UNITS + 1 }, (_, i) => ({ type: "rect", id: `m${i}`, width: 1, height: 1 }) as JavNode);
  next.pages[0]!.children.push(...many);
  await s.commit(doc, next, { agent: NOVA, summary: "muchas", nodeIds: [] });
  r.close("t1");
  const [info] = r.infos("t1");
  assert.equal(info!.tooBig, true);
  assert.equal(info!.changed, 0);
  await assert.rejects(r.revert("t1", info!.id), { message: CHECKPOINT_ERRORS.tooBig });
});

test(`justo ${MAX_REVERT_UNITS} unidades todavía se puede deshacer`, async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  const next = structuredClone(await s.get(doc));
  next.pages[0]!.children.push(...Array.from({ length: MAX_REVERT_UNITS }, (_, i) => ({ type: "rect", id: `m${i}`, width: 1, height: 1 }) as JavNode));
  await s.commit(doc, next, { agent: NOVA, summary: "muchas", nodeIds: [] });
  r.close("t1");
  assert.equal(r.infos("t1")[0]!.tooBig, undefined);
  const out = await r.revert("t1", "c1");
  assert.equal(out.reverted, MAX_REVERT_UNITS);
  assert.equal((await s.get(doc)).pages[0]!.children.length, 1);
});

/** Store que intercala un commit ajeno justo antes de cada `commitIf` (las primeras `times` veces). */
function racingStore(times: number): CheckpointStore {
  let left = times;
  return {
    get active() { return s.active; },
    get: (id) => s.get(id),
    on: s.on.bind(s),
    off: s.off.bind(s),
    async commitIf(id, expected, next, info) {
      if (left-- > 0) await commitAs(LUNA, [{ op: "insert", node: { type: "rect", id: `luna${left}`, width: 1, height: 1 } }]);
      return s.commitIf(id, expected, next, info);
    },
  } as CheckpointStore;
}

test("carrera: un commit que se cuela se recalcula una vez y el deshacer sale bien", async () => {
  const r = recorder({ store: racingStore(1) });
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 40 } }]);
  r.close("t1");
  const out = await r.revert("t1", "c1");
  assert.equal(out.reverted, 1);
  const after = await s.get(doc);
  assert.equal(node(after, "a")!.width, 10);
  assert.ok(node(after, "luna0"), "lo de Luna se queda");
});

test("carrera: si vuelve a cambiar, error y nada aplicado", async () => {
  const r = recorder({ store: racingStore(2) });
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 40 } }]);
  r.close("t1");
  await assert.rejects(r.revert("t1", "c1"), { message: CHECKPOINT_ERRORS.race });
  assert.equal(node(await s.get(doc), "a")!.width, 40);
  assert.equal(r.infos("t1")[0]!.state, "ready");
});

test("forget olvida el hilo y dispose deja de escuchar", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 40 } }]);
  r.forget("t1");
  assert.deepEqual(r.infos("t1"), []);
  await assert.rejects(r.revert("t1", "c1"), { message: CHECKPOINT_ERRORS.missing });
  r.open("t2", 1, [LUNA]);
  r.dispose();
  await commitAs(LUNA, [{ op: "update", id: "a", props: { width: 41 } }]);
  assert.deepEqual(r.close("t2"), []);
  assert.equal(s.listenerCount(COMMITTED_EVENT), 0);
});

test("abrir otro encargo cierra el anterior del mismo hilo", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 40 } }]);
  r.open("t1", 2, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "b", props: { width: 41 } }]);
  assert.deepEqual(r.infos("t1").map((i) => [i.itemId, i.state, i.changed]), [[1, "ready", 1], [2, "open", 1]]);
});

test("recupera checkpoints abiertos y cerrados sin perder conflictos humanos", async () => {
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const first = recorder({ recoveryFile });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 99 } }, { op: "update", id: "b", props: { width: 88 } }]);
  first.dispose();
  const restored = recorder({ recoveryFile });
  assert.equal(restored.infos("t1")[0]!.state, "ready");
  await commitAs("Tú", [{ op: "update", id: "a", props: { width: 42 } }]);
  const result = await restored.revert("t1", "c1");
  assert.equal(result.reverted, 1);
  assert.equal(result.conflicts[0]?.id, "a");
  assert.equal(node(await s.get(doc), "a")?.width, 42);
  assert.equal(node(await s.get(doc), "b")?.width, 20);
  restored.dispose();
  const again = recorder({ recoveryFile });
  await assert.rejects(again.revert("t1", "c1"), /Ya deshiciste/);
});

test("un punto de control con enlaces de prototipo se recupera al arrancar y se deshace", async () => {
  // `prototype` es una propiedad de los nodos; el lector del estado privado la rechazaba y el servidor no arrancaba.
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const first = recorder({ recoveryFile });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { prototype: [{ trigger: "click", action: "back" }] } }]);
  first.dispose();
  const restored = recorder({ recoveryFile });
  assert.equal(restored.infos("t1")[0]!.state, "ready");
  const result = await restored.revert("t1", "c1");
  assert.equal(result.reverted, 1);
  assert.equal(node(await s.get(doc), "a")?.prototype, undefined);
  restored.dispose();
});

test("un deshacer confirmado no se repite si falla guardar su confirmación", async () => {
  const { mkdir, rename } = await import("node:fs/promises");
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  let commits = 0;
  let armed = false;
  const proxy: CheckpointStore = {
    get: s.get.bind(s), on: s.on.bind(s), off: s.off.bind(s), get active() { return s.active; },
    async commitIf(...args) {
      const ok = await s.commitIf(...args);
      if (ok && armed) {
        commits++;
        await rename(recoveryFile, recoveryFile + ".intent");
        await mkdir(recoveryFile);
      }
      return ok;
    },
  };
  const first = recorder({ recoveryFile, store: proxy });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 99 } }]);
  first.close("t1");
  armed = true;
  assert.equal((await first.revert("t1", "c1")).reverted, 1);
  assert.equal(commits, 1);
  await assert.rejects(first.revert("t1", "c1"), /Ya deshiciste/);
  first.dispose();
  await rm(recoveryFile, { recursive: true });
  await rename(recoveryFile + ".intent", recoveryFile);
  const restored = recorder({ recoveryFile });
  await assert.rejects(restored.revert("t1", "c1"), /Ya deshiciste/);
  assert.equal(node(await s.get(doc), "a")?.width, 10);
});

test("resultado de deshacer desconocido con edición posterior no se reproduce", async () => {
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const proxy: CheckpointStore = {
    get: s.get.bind(s), on: s.on.bind(s), off: s.off.bind(s), get active() { return s.active; },
    async commitIf(...args) {
      await s.commitIf(...args);
      await commitAs("Tú", [{ op: "update", id: "a", props: { width: 42 } }]);
      throw new Error("respuesta perdida");
    },
  };
  const first = recorder({ recoveryFile, store: proxy });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 99 } }]);
  first.close("t1");
  await assert.rejects(first.revert("t1", "c1"), /respuesta perdida/);
  first.dispose();
  const restored = recorder({ recoveryFile });
  await assert.rejects(restored.revert("t1", "c1"), /Resultado de deshacer desconocido/);
  assert.equal(node(await s.get(doc), "a")?.width, 42);
});

test("estado privado corrupto se rechaza sin descartar evidencia", async () => {
  const { writeFile, readFile } = await import("node:fs/promises");
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const body = JSON.stringify({ version: 99, points: [] });
  await writeFile(recoveryFile, body);
  assert.throws(() => recorder({ recoveryFile }));
  assert.equal(await readFile(recoveryFile, "utf8"), body);
});

// U5 · «Revisar cambios»: proyección acotada, por encargo exacto y sin valores.
test("U5: un encargo de dos raíces proyecta ambas, las eliminadas y ningún valor", async () => {
  const r = recorder();
  await commitAs("Tú", [{ op: "insert", node: { type: "frame", id: "hero", name: "Hero", width: 10, height: 10 } }, { op: "insert", node: { type: "frame", id: "viejo", width: 5, height: 5 } }]);
  r.open("t1", 3, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 77 } }, { op: "update", id: "hero", props: { name: "Hero nuevo" } }]);
  await commitAs(NOVA, [{ op: "delete", id: "viejo" }]);
  const [cp] = r.close("t1");
  assert.deepEqual(cp!.review, { roots: [{ id: "box" }, { id: "hero" }, { id: "viejo", removed: true }], laterCommits: 0, laterEdits: { you: 0, sameAgent: 0, other: 0 } });
  assert.doesNotMatch(JSON.stringify(cp), /Hero nuevo|77/);
});

test("U5: sin cambios no hay punto; otro hilo con la misma raíz no se agrega al encargo", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  assert.deepEqual(r.close("t1"), []);
  r.open("t2", 1, [LUNA]);
  await commitAs(LUNA, [{ op: "update", id: "a", props: { width: 5 } }]);
  r.close("t2");
  assert.deepEqual(r.infos("t1"), []);
  assert.deepEqual(r.infos("t2")[0]!.review!.roots, [{ id: "box" }]);
});

test("U5: una edición humana posterior marca el encargo como histórico y cuenta su firma", async () => {
  const changes: string[] = [];
  const r = recorder({ onChange: (t) => changes.push(t) });
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 77 } }]);
  r.close("t1");
  changes.length = 0;
  await commitAs("Tú", [{ op: "update", id: "a", props: { width: 3 } }]);
  await commitAs("Tú", [{ op: "update", id: "b", props: { width: 3 } }]);
  const review = r.infos("t1")[0]!.review!;
  assert.equal(review.laterCommits, 2);
  assert.deepEqual(review.laterEdits, { you: 1, sameAgent: 0, other: 0 });
  // Solo se difunde el paso a histórico, no cada commit.
  assert.deepEqual(changes, ["t1"]);
});

test("U5: un punto restaurado no inventa raíces ni se considera vigente y no relanza nada", async () => {
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const first = recorder({ recoveryFile });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 99 } }]);
  first.close("t1");
  first.dispose();
  const restored = recorder({ recoveryFile });
  const [cp] = restored.infos("t1");
  assert.equal(cp!.state, "ready");
  assert.deepEqual(cp!.review, { roots: [], laterCommits: 0, laterEdits: { you: 0, sameAgent: 0, other: 0 }, restored: true });
  // La proyección en memoria no se escribe en el archivo privado.
  restored.dispose();
  const again = recorder({ recoveryFile });
  assert.equal(again.infos("t1")[0]!.review!.restored, true);
});

test("U5: mover una capa entre raíces proyecta la de origen y la de destino", async () => {
  const r = recorder();
  await commitAs("Tú", [{ op: "insert", node: { type: "frame", id: "destino", width: 10, height: 10, children: [] } }]);
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "move", id: "a", parent: "destino", index: 0 }]);
  const roots = r.close("t1")[0]!.review!.roots.map((x) => x.id).sort();
  assert.deepEqual(roots, ["box", "destino"]);
});

test("U5: cada cambio de interferencia posterior se difunde, no solo el primero", async () => {
  const changes: string[] = [];
  const r = recorder({ onChange: (t) => changes.push(t) });
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 77 } }, { op: "update", id: "b", props: { width: 78 } }]);
  r.close("t1");
  await commitAs("Tú", [{ op: "insert", node: { type: "rect", id: "suelto", width: 1, height: 1 } }]);
  changes.length = 0;
  await commitAs("Tú", [{ op: "update", id: "a", props: { width: 3 } }]);
  assert.deepEqual(changes, ["t1"]);
  await commitAs(LUNA, [{ op: "update", id: "b", props: { width: 4 } }]);
  assert.deepEqual(changes, ["t1", "t1"]);
  assert.deepEqual(r.infos("t1")[0]!.review!.laterEdits, { you: 1, sameAgent: 0, other: 1 });
  // Un commit que no cambia el resumen no reenvía el hilo.
  await commitAs("Tú", [{ op: "update", id: "suelto", props: { width: 2 } }]);
  assert.deepEqual(changes, ["t1", "t1"]);
});

test("U5: identidad exacta del encargo: la misma firma en otro hilo o encargo no se mezcla", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 50 } }]);
  // Otro hilo toma la firma «Nova»: cierra el encargo de t1 y lo siguiente es solo de t2.
  r.open("t2", 9, [NOVA]);
  await commitAs("Tú", [{ op: "insert", node: { type: "frame", id: "otra", width: 5, height: 5, children: [] } }]);
  await commitAs(NOVA, [{ op: "update", id: "otra", props: { width: 6 } }]);
  r.close("t2");
  const [t1] = r.infos("t1");
  const [t2] = r.infos("t2");
  assert.equal(t1!.state, "ready");
  assert.deepEqual(t1!.review!.roots, [{ id: "box" }]);
  assert.deepEqual(t2!.review!.roots, [{ id: "otra" }]);
  assert.equal(t2!.itemId, 9);
  // El siguiente encargo del mismo hilo tiene su propio punto; el anterior lo ve como cambio posterior del mismo agente.
  r.open("t2", 11, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "otra", props: { width: 7 } }]);
  r.close("t2");
  const list = r.infos("t2");
  assert.deepEqual(list.map((c) => c.itemId), [9, 11]);
  assert.deepEqual(list[0]!.review!.laterEdits, { you: 0, sameAgent: 1, other: 0 });
});

test("U5: cambio solo de variables: sin raíces inventadas y con categoría global", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  const next = await s.get(doc);
  const withVar = { ...next, variables: { ...(next.variables ?? {}), "marca.color": { type: "color", value: "#123456" } } } as JavDocument;
  await s.commit(doc, withVar, { agent: NOVA, summary: "variables", nodeIds: [] });
  const [cp] = r.close("t1");
  assert.deepEqual(cp!.review!.roots, []);
  assert.deepEqual(cp!.review!.global, { variables: 1, themes: 0, pages: 0, components: 0 });
});

test("U5: tocar un componente reutilizable lo cuenta como cambio global", async () => {
  await commitAs("Tú", [{ op: "insert", node: { type: "frame", id: "btn", name: "Botón", reusable: true, width: 10, height: 10, children: [] } }]);
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "btn", props: { width: 30 } }]);
  assert.deepEqual(r.close("t1")[0]!.review!.global, { variables: 0, themes: 0, pages: 0, components: 1 });
});

test("U5: changes() da nombres de propiedades sin valores, del encargo y documento exactos", async () => {
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [
    { op: "update", id: "a", props: { width: 77, name: "Valor secreto" } },
    { op: "insert", parent: "box", node: { type: "rect", id: "nuevo", name: "Nuevo" } },
    { op: "delete", id: "b" },
  ]);
  r.close("t1");
  await commitAs("Tú", [{ op: "update", id: "nuevo", props: { width: 5 } }]);
  const sum = r.changes("t1", "c1", doc);
  const byId = Object.fromEntries(sum.entries.map((e) => [e.id, e]));
  assert.deepEqual(byId.a, { kind: "node", id: "a", name: "Valor secreto", change: "changed", fields: ["name", "width"] });
  assert.deepEqual(byId.nuevo, { kind: "node", id: "nuevo", name: "Nuevo", change: "added", fields: [], changedAfter: true });
  assert.equal(byId.b!.change, "removed");
  assert.doesNotMatch(JSON.stringify(sum), /77|#|"10"|"20"/);
  assert.throws(() => r.changes("t1", "c1", "otro-doc"), /otro documento/);
  assert.throws(() => r.changes("t2", "c1", doc), /ya no existe/);
});

test("U5: changes() de un punto restaurado sale del registro persistido, sin relanzar nada", async () => {
  const recoveryFile = join(dir, ".chat-checkpoints.json");
  const first = recorder({ recoveryFile });
  first.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "a", props: { width: 99 } }]);
  first.close("t1");
  first.dispose();
  const restored = recorder({ recoveryFile });
  assert.deepEqual(restored.changes("t1", "c1", doc).entries.map((e) => [e.id, e.fields]), [["a", ["width"]]]);
});

test("U5: editar dentro de un componente anidado en un catálogo cuenta el componente en cada commit", async () => {
  await commitAs("Tú", [{ op: "insert", node: { type: "frame", id: "catalogo", name: "Catálogo", width: 400, height: 200, children: [
    { type: "frame", id: "chip", name: "Chip", reusable: true, width: 80, height: 24, children: [{ type: "text", id: "chip-label", text: "Hola" }] },
    { type: "frame", id: "tag", name: "Tag", reusable: true, width: 80, height: 24, children: [] },
  ] } }]);
  const r = recorder();
  r.open("t1", 1, [NOVA]);
  await commitAs(NOVA, [{ op: "update", id: "chip-label", props: { text: "Adiós" } }]);
  assert.deepEqual(r.infos("t1")[0]!.review!.roots, [{ id: "catalogo" }]);
  assert.equal(r.infos("t1")[0]!.review!.global?.components, 1);
  // Otro componente bajo la misma raíz ya registrada también cuenta.
  await commitAs(NOVA, [{ op: "update", id: "tag", props: { width: 90 } }]);
  assert.deepEqual(r.close("t1")[0]!.review!.global, { variables: 0, themes: 0, pages: 0, components: 2 });
});
