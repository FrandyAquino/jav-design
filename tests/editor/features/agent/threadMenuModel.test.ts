import assert from "node:assert/strict";
import { test } from "node:test";
import { groupThreads, threadDate, threadGroupLabel } from "../../../../src/editor/features/agent/threadMenuModel.ts";

const now = new Date(2026, 11, 15, 16, 0).getTime();
const iso = (d: number, h = 12, m = 0, y = 2026, mo = 11) => new Date(y, mo, d, h, m).toISOString();

test("threadGroupLabel: últimos 7 días juntos, luego por mes (con año si no es el actual)", () => {
  assert.equal(threadGroupLabel(iso(15), now), "Esta semana");
  assert.equal(threadGroupLabel(iso(9, 0, 1), now), "Esta semana");
  assert.equal(threadGroupLabel(iso(8, 23), now), "Diciembre");
  assert.equal(threadGroupLabel(iso(21, 12, 0, 2026, 10), now), "Noviembre");
  assert.equal(threadGroupLabel(iso(21, 12, 0, 2025, 10), now), "Noviembre 2025");
  assert.equal(threadGroupLabel("no es fecha", now), "Antes");
});

test("threadDate: Ahora, la hora de hoy o el día", () => {
  assert.equal(threadDate(new Date(now - 30_000).toISOString(), now), "Ahora");
  assert.equal(threadDate(iso(15, 9, 5), now), "09:05");
  assert.equal(threadDate(iso(14), now), "14 dic");
  assert.equal(threadDate(iso(3, 12, 0, 2025, 0), now), "3 ene 2025");
});

test("groupThreads filtra sin tildes y agrupa del más reciente al más antiguo", () => {
  const threads = [
    { id: "a", title: "Dashboard con los componentes", updatedAt: iso(19, 12, 0, 2026, 10) },
    { id: "b", title: "Dame el darkmode", updatedAt: iso(14) },
    { id: "c", title: "Diseño de la tabla", updatedAt: iso(15) },
  ];
  assert.deepEqual(groupThreads(threads, "", now).map((g) => [g.label, g.items.map((t) => t.id)]), [
    ["Esta semana", ["c", "b"]],
    ["Noviembre", ["a"]],
  ]);
  assert.deepEqual(groupThreads(threads, "DISENO", now).flatMap((g) => g.items.map((t) => t.id)), ["c"]);
  assert.deepEqual(groupThreads(threads, "zzz", now), []);
});
