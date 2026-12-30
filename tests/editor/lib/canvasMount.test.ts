import assert from "node:assert/strict";
import { test } from "node:test";

const mount = await import("../../../src/editor/lib/canvasMount.ts");

test("cancelar una captura libera el montaje aunque el render no haya terminado", async () => {
  const controller = new AbortController();
  let finish!: () => void;
  const rendering = new Promise<void>((resolve) => { finish = resolve; });
  const pending = mount.withMaterialized({ full: true }, () => rendering, controller.signal);
  await Promise.resolve();
  assert.equal(mount.mountRequest().full, true);
  controller.abort();
  assert.equal(mount.mountRequest().full, false);
  finish();
  await pending;
});

test("materializar sin confirmación falla y libera la petición, nunca captura contenido incompleto", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const detach = mount.attachCanvas();
  try {
    const pending = mount.materialize({ full: true });
    const rejected = assert.rejects(pending, /no pudo preparar/);
    t.mock.timers.tick(10_000);
    await rejected;
    assert.equal(mount.mountRequest().full, false);
  } finally {
    detach();
    t.mock.timers.reset();
  }
});

test("materialize: sin Canvas resuelve sin esperar y soltar limpia la petición", async () => {
  const release = await mount.materialize({ ids: ["a"] });
  assert.deepEqual([...mount.mountRequest().ids], ["a"]);
  release();
  release();
  assert.equal(mount.mountRequest().ids.size, 0);
});

test("materialize: con Canvas espera a que confirme la versión pedida; peticiones se combinan", async () => {
  const detach = mount.attachCanvas();
  let seen = 0;
  const unsub = mount.subscribeMount(() => seen++);
  let done = false;
  const p = mount.materialize({ full: true }).then((r) => {
    done = true;
    return r;
  });
  const regionRelease = mount.materialize({ region: { x: 0, y: 0, w: 10, h: 10 } });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(done, false, "no resuelve antes de que el Canvas pinte");
  const req = mount.mountRequest();
  assert.equal(req.full, true);
  assert.equal(req.regions.length, 1);
  mount.reportMounted(req.version);
  const release = await p;
  assert.equal(done, true);
  release();
  (await regionRelease)();
  assert.equal(mount.mountRequest().full, false);
  assert.equal(mount.mountRequest().regions.length, 0);
  assert.ok(seen >= 4);
  unsub();
  detach();
});

test("withMaterialized suelta también si la función falla", async () => {
  await assert.rejects(mount.withMaterialized({ ids: ["x"] }, () => {
    throw new Error("falla");
  }), /falla/);
  assert.equal(mount.mountRequest().ids.size, 0);
});

test("desmontar el Canvas libera a quien esperaba", async () => {
  const detach = mount.attachCanvas();
  const p = mount.materialize({ ids: ["y"] });
  detach();
  (await p)();
  assert.equal(mount.mountRequest().ids.size, 0);
});

test("measuredRootBox: solo la caja del mismo objeto nodo que se midió, y una copia", () => {
  const node = { id: "a" };
  mount.publishMeasuredBoxes(new Map([["a", { node, box: { x: 1, y: 2, w: 3, h: 4 } }]]));
  const box = mount.measuredRootBox(node);
  assert.deepEqual(box, { x: 1, y: 2, w: 3, h: 4 });
  box!.x = 99;
  assert.equal(mount.measuredRootBox(node)!.x, 1, "quien la lee no altera la publicada");
  assert.equal(mount.measuredRootBox({ id: "a" }), null, "otro objeto (nodo editado): sin caja");
  assert.equal(mount.measuredRootBox({ id: "b" }), null);
  mount.publishMeasuredBoxes(new Map());
  assert.equal(mount.measuredRootBox(node), null);
});

test("la reserva de presencia cambia de lote sin soltar f0 ni las capturas independientes", async () => {
  const detach = mount.attachCanvas();
  const retain = mount.retainCanvasIds();
  const capture = mount.materialize({ ids: ["export"] });
  const seen: string[][] = [];
  const off = mount.subscribeMount(() => seen.push([...mount.mountRequest().ids]));
  try {
    retain(["f0"]);
    retain(["f0", "f1", "f2", "f3", "f4"]);
    retain(["f4", "f3", "f2", "f1", "f0", "f0"]);
    retain(["f0"]);
    assert.deepEqual(seen, [["export", "f0"], ["export", "f0", "f1", "f2", "f3", "f4"], ["export", "f0"]]);
    retain([]);
    retain([]);
    assert.equal(seen.length, 4);
    assert.deepEqual(seen.at(-1), ["export"]);
    mount.reportMounted(mount.mountRequest().version);
  } finally {
    off();
    retain([]);
    detach();
    (await capture)();
  }
  assert.equal(mount.mountRequest().ids.size, 0);
});
