import assert from "node:assert/strict";
import { test } from "node:test";
import { ASSET_JOB_ID_RE, ASSET_LIMITS, AssetError, type AssetJobKind, type AssetJobView } from "../../../src/core/assets/assets.ts";
import { createAssetJobs, PROGRESS_THROTTLE_MS, type AssetJobSpec } from "../../../src/server/assets/jobs.ts";
import type { FetchTimers } from "../../../src/server/web/fetcher.ts";

/** Reloj falso: `tick(ms)` dispara los temporizadores vencidos en orden. */
function fakeClock() {
  let t = 1_000;
  let seq = 0;
  const pending = new Map<number, { at: number; fn: () => void }>();
  const timers: FetchTimers = {
    setTimeout(fn, ms) {
      const id = ++seq;
      pending.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout(h) {
      pending.delete(h as number);
    },
  };
  const tick = (ms: number) => {
    const end = t + ms;
    for (;;) {
      const next = [...pending.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      pending.delete(next[0]);
      t = next[1].at;
      next[1].fn();
    }
    t = end;
  };
  return { now: () => t, timers, tick, pending };
}

function setup() {
  const clock = fakeClock();
  const changes: AssetJobView[][] = [];
  const jobs = createAssetJobs({ onChange: (v) => changes.push(v), now: clock.now, timers: clock.timers });
  return { jobs, changes, clock };
}

const spec = (kind: AssetJobKind, extra: Partial<AssetJobSpec> = {}): AssetJobSpec => ({
  kind,
  docId: "doc",
  pageId: "p1",
  parentId: null,
  targetId: null,
  box: { x: 0, y: 0, width: 480, height: 480 },
  by: "Tú",
  owner: "Tú",
  timeoutMs: 60_000,
  ...extra,
});

const busy = (fn: () => unknown) => assert.throws(fn, (e: unknown) => e instanceof AssetError && e.code === "busy");

test("start: id «a» + 12 hex, vista sin dueño ni hilo, difusión al empezar", () => {
  const { jobs, changes } = setup();
  const { view, signal } = jobs.start(spec("image", { owner: "Nova · Diseñador", by: "Nova\n· Diseñador", threadId: "t1" }));
  assert.match(view.id, ASSET_JOB_ID_RE);
  assert.equal(view.step, "queued");
  assert.equal(view.progress, null);
  assert.equal(view.by, "Nova · Diseñador", "firma en una línea");
  assert.equal(signal.aborted, false);
  assert.equal(changes.length, 1);
  assert.deepEqual(Object.keys(changes[0]![0]!).sort(), ["box", "by", "docId", "id", "kind", "pageId", "parentId", "progress", "startedAt", "step", "targetId"]);
  assert.equal(jobs.get(view.id)?.owner, "Nova · Diseñador");
  assert.equal(jobs.get(view.id)?.threadId, "t1");
});

test("D13: uno por hueco (los procesos locales comparten) y como mucho 4 vivos", () => {
  const { jobs } = setup();
  jobs.start(spec("image"));
  busy(() => jobs.start(spec("image")));
  jobs.start(spec("stock"));
  busy(() => jobs.start(spec("stock")));
  jobs.start(spec("removeBackground", { targetId: "img", box: null }));
  busy(() => jobs.start(spec("vectorize", { targetId: "img", box: null })));
  jobs.start(spec("icon"));
  busy(() => jobs.start(spec("icon")));
  assert.equal(jobs.views().length, ASSET_LIMITS.maxJobs);
});

test("tiempo: al vencer falla con timeout, aborta la señal y difunde", async () => {
  const { jobs, clock, changes } = setup();
  const { view, signal } = jobs.start(spec("image", { timeoutMs: 5_000 }));
  const done = jobs.settled(view.id)!;
  clock.tick(4_999);
  assert.equal(signal.aborted, false);
  clock.tick(1);
  assert.equal(signal.aborted, true);
  assert.ok(signal.reason instanceof AssetError && signal.reason.code === "timeout");
  assert.equal(jobs.get(view.id), null);
  assert.deepEqual(changes.at(-1), []);
  assert.deepEqual(await done, { ok: false, code: "timeout" });
  // Libera su hueco.
  jobs.start(spec("image"));
});

test("cancelar: aborta con canceled, una vez; desconocido → false", async () => {
  const { jobs, clock } = setup();
  const { view, signal } = jobs.start(spec("stock"));
  const done = jobs.settled(view.id)!;
  assert.equal(jobs.cancel(view.id), true);
  assert.ok(signal.reason instanceof AssetError && signal.reason.code === "canceled");
  assert.equal(jobs.cancel(view.id), false);
  assert.equal(jobs.cancel("a000000000000"), false);
  assert.deepEqual(await done, { ok: false, code: "canceled" });
  assert.equal(clock.pending.size, 0, "sin relojes colgando");
});

test("finish: quita y difunde en el mismo turno, sin abortar; settled da el id", async () => {
  const { jobs, changes } = setup();
  const { view, signal } = jobs.start(spec("image"));
  const done = jobs.settled(view.id)!;
  const before = changes.length;
  jobs.finish(view.id, "nodo-1");
  // Síncrono: la difusión ya salió antes de devolver.
  assert.equal(changes.length, before + 1);
  assert.deepEqual(changes.at(-1), []);
  assert.equal(signal.aborted, false);
  assert.deepEqual(await done, { ok: true, id: "nodo-1" });
  assert.equal(jobs.settled(view.id), null);
});

test("progreso: acotado 0…1, difusión como mucho cada 250 ms y la última siempre llega", () => {
  const { jobs, changes, clock } = setup();
  const { view } = jobs.start(spec("image"));
  clock.tick(1_000);
  const base = changes.length;
  jobs.progress(view.id, 0.1);
  assert.equal(changes.length, base + 1);
  jobs.progress(view.id, 0.2);
  jobs.progress(view.id, 7);
  assert.equal(changes.length, base + 1, "dentro de la ventana no difunde");
  clock.tick(PROGRESS_THROTTLE_MS);
  assert.equal(changes.length, base + 2);
  assert.equal(changes.at(-1)![0]!.progress, 1, "acotado");
  jobs.progress(view.id, Number.NaN);
  clock.tick(PROGRESS_THROTTLE_MS);
  assert.equal(changes.at(-1)![0]!.progress, null);
});

test("claimIcon: solo su hilo, una vez; cancelado o caducado no; release permite reintentar", () => {
  const { jobs, clock } = setup();
  const { view } = jobs.start(spec("icon", { timeoutMs: ASSET_LIMITS.iconMs }));
  assert.equal(jobs.claimIcon(view.id, "t1"), null, "aún sin hilo encargado");
  jobs.assignThread(view.id, "t1");
  assert.equal(jobs.claimIcon(view.id, "t2"), null, "otro hilo");
  assert.equal(jobs.claimIcon(view.id, null), null, "sin hilo (externo)");
  const claimed = jobs.claimIcon(view.id, "t1");
  assert.ok(claimed);
  assert.equal(claimed.signal.aborted, false);
  assert.equal(jobs.claimIcon(view.id, "t1"), null, "una sola vez");
  jobs.releaseIcon(view.id);
  assert.ok(jobs.claimIcon(view.id, "t1"), "tras un lote fallido puede reintentar");

  const other = jobs.start(spec("image"));
  assert.equal(jobs.claimIcon(other.view.id, "t1"), null, "no es un icono");
  jobs.finish(other.view.id);
  jobs.finish(view.id);

  const second = jobs.start(spec("icon", { timeoutMs: 1_000 }));
  jobs.assignThread(second.view.id, "t1");
  clock.tick(1_000);
  assert.equal(jobs.claimIcon(second.view.id, "t1"), null, "caducado");
  const third = jobs.start(spec("icon"));
  jobs.assignThread(third.view.id, "t1");
  jobs.cancel(third.view.id);
  assert.equal(jobs.claimIcon(third.view.id, "t1"), null, "cancelado");
});

test("threadSettled: falla con agentQuit los iconos no entregados de ese hilo (no los reclamados ni otros)", async () => {
  const { jobs } = setup();
  const a = jobs.start(spec("icon"));
  jobs.assignThread(a.view.id, "t1");
  const done = jobs.settled(a.view.id)!;
  const img = jobs.start(spec("image", { threadId: "t1" }));
  jobs.threadSettled("t2");
  assert.ok(jobs.get(a.view.id));
  jobs.threadSettled("t1");
  assert.equal(jobs.get(a.view.id), null);
  assert.deepEqual(await done, { ok: false, code: "agentQuit" });
  assert.ok(jobs.get(img.view.id), "solo iconos");

  const b = jobs.start(spec("icon"));
  jobs.assignThread(b.view.id, "t1");
  assert.ok(jobs.claimIcon(b.view.id, "t1"));
  jobs.threadSettled("t1");
  assert.ok(jobs.get(b.view.id), "reclamado: se está entregando");
});

test("cancelAll: aborta todos y deja el registro vacío", () => {
  const { jobs, clock } = setup();
  const signals = [jobs.start(spec("image")).signal, jobs.start(spec("stock")).signal, jobs.start(spec("icon")).signal];
  jobs.cancelAll();
  assert.ok(signals.every((s) => s.aborted));
  assert.deepEqual(jobs.views(), []);
  assert.equal(clock.pending.size, 0);
});

test("setBox: la foto se recoloca con sus medidas; vistas devueltas son copias", () => {
  const { jobs } = setup();
  const { view } = jobs.start(spec("stock"));
  jobs.setBox(view.id, { x: 10, y: 20, width: 480, height: 320 }, "frame-1");
  const v = jobs.views()[0]!;
  assert.deepEqual(v.box, { x: 10, y: 20, width: 480, height: 320 });
  assert.equal(v.parentId, "frame-1");
  v.box!.x = 999;
  assert.equal(jobs.views()[0]!.box!.x, 10);
});
