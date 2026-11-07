import assert from "node:assert/strict";
import { test } from "node:test";
import {
  VERSION_ERRORS,
  VERSION_NAME_MAX,
  autoVersionName,
  parseHistoryView,
  planVersionAdd,
  versionNameProblem,
} from "../../../src/core/model/history.ts";

// Sprint 7 · contratos puros del historial y las versiones.

const v = (id: string, kind: "manual" | "auto", createdAt: string, bytes = 10) => ({ id, kind, createdAt, bytes });
const LIMITS = { manual: 2, auto: 2, bytes: 100 };

test("versionNameProblem: vacío, control, largo; un nombre normal pasa", () => {
  assert.equal(versionNameProblem("Hito"), null);
  assert.ok(versionNameProblem(""));
  assert.ok(versionNameProblem("   "));
  assert.ok(versionNameProblem(42));
  assert.ok(versionNameProblem("a\nb"));
  assert.ok(versionNameProblem("a\u2028b"));
  assert.ok(versionNameProblem("x".repeat(VERSION_NAME_MAX + 1)));
  assert.equal(versionNameProblem(`  ${"x".repeat(VERSION_NAME_MAX)}  `), null);
});

test("autoVersionName cabe en el tope", () => {
  assert.equal(autoVersionName("Base"), "Antes de restaurar «Base»");
  assert.ok(autoVersionName("x".repeat(VERSION_NAME_MAX)).length <= VERSION_NAME_MAX);
});

test("planVersionAdd: las manuales nunca desalojan; al tope de número o de bytes, error", () => {
  assert.deepEqual(planVersionAdd([], { kind: "manual", bytes: 10 }, LIMITS), { ok: true, evict: [] });
  const two = [v("v-a", "manual", "1"), v("v-b", "manual", "2")];
  assert.deepEqual(planVersionAdd(two, { kind: "manual", bytes: 1 }, LIMITS), { ok: false, error: VERSION_ERRORS.manualFull });
  assert.deepEqual(planVersionAdd([v("v-a", "auto", "1", 95)], { kind: "manual", bytes: 10 }, LIMITS), { ok: false, error: VERSION_ERRORS.bytesFull });
});

test("planVersionAdd: las automáticas desalojan las automáticas más antiguas, nunca manuales ni la protegida", () => {
  const list = [v("v-old", "auto", "1"), v("v-mid", "auto", "2"), v("v-man", "manual", "0")];
  assert.deepEqual(planVersionAdd(list, { kind: "auto", bytes: 10 }, LIMITS), { ok: true, evict: ["v-old"] });
  assert.deepEqual(planVersionAdd(list, { kind: "auto", bytes: 10 }, LIMITS, "v-old"), { ok: true, evict: ["v-mid"] });
  // Por bytes: hay que quitar dos.
  const heavy = [v("v-1", "auto", "1", 40), v("v-2", "auto", "2", 40)];
  assert.deepEqual(planVersionAdd(heavy, { kind: "auto", bytes: 50 }, { ...LIMITS, auto: 5 }), { ok: true, evict: ["v-1"] });
  assert.deepEqual(planVersionAdd(heavy, { kind: "auto", bytes: 90 }, { ...LIMITS, auto: 5 }), { ok: true, evict: ["v-1", "v-2"] });
  // Solo queda la protegida y no cabe otra: error (nunca se desaloja la que se restaura).
  assert.equal(planVersionAdd([v("v-p", "auto", "1")], { kind: "auto", bytes: 10 }, { ...LIMITS, auto: 1 }, "v-p").ok, false);
  // Las manuales ocupan bytes que una automática no puede liberar.
  assert.equal(planVersionAdd([v("v-m", "manual", "1", 95)], { kind: "auto", bytes: 10 }, LIMITS).ok, false);
});

test("parseHistoryView: acepta la forma buena y rechaza la mala", () => {
  const good = {
    docId: "doc",
    revision: "abc-1",
    undo: [{ summary: "x", agent: "Tú", at: "t" }],
    redo: [],
    versions: [{ id: "v-abcdefghijkl", name: "Hito", kind: "manual", createdAt: "t", agent: "Tú", bytes: 3 }],
    warnings: [{ id: "w-abcdefghijkl", kind: "recovered", at: "t" }],
    limits: { steps: 100, manual: 50, auto: 10, versionBytes: 1 },
  };
  assert.deepEqual(parseHistoryView(good), good);
  assert.equal(parseHistoryView({ ...good, versions: [{ ...good.versions[0], id: "../x" }] }), null);
  assert.equal(parseHistoryView({ ...good, warnings: [{ id: "w-abcdefghijkl", kind: "otro", at: "t" }] }), null);
  assert.equal(parseHistoryView({ ...good, limits: {} }), null);
  assert.equal(parseHistoryView(null), null);
});
