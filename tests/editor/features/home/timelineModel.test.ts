import assert from "node:assert/strict";
import { test } from "node:test";
import { calendarDay, placeGroups, savedLabel, timelineGroups, timelineItems, timelineWindow } from "../../../../src/editor/features/home/timelineModel.ts";

const today = calendarDay(new Date(2026, 11, 15));
const fixture = (ages: number[]) => timelineItems(ages.map((age, i) => ({
  id: String(i), name: "Proyecto Jav", updatedAt: new Date(2026, 11, 15 - age, 18, 42).toISOString(),
})));

test("a 1440 × 900 reproduce las posiciones de las tres portadas y la pila del diseño", () => {
  const data = timelineWindow(fixture([1, 22, 49, 48, 47, 46]), today, 56);
  const groups = timelineGroups(data.visible, 0);
  assert.deepEqual(groups.map(g => g.count), [1, 1, 4]);
  assert.deepEqual(placeGroups(groups, data, 1144).map(g => [Math.round(g.x), g.w]), [[713, 380], [408, 280], [25, 200]]);
  assert.equal(data.ticks[0], "20 oct");
  assert.equal(savedLabel(data.visible[0]!.updatedAt, today), "Ayer, 18:42");
});

test("los rangos usan días locales y omiten fechas ilegibles sin alterar el orden", () => {
  const items = fixture([0, 28, 29, 56, 57, 730]);
  assert.equal(timelineWindow(items, today, 28).visible.length, 2);
  assert.equal(timelineWindow(items, today, 56).visible.length, 4);
  const all = timelineWindow(items, today, "all");
  assert.equal(all.days, 730);
  assert.equal(all.visible.length, 6);
  assert.equal(timelineItems([{ id: "x", name: "X", updatedAt: "incorrecta" }]).length, 0);
  assert.deepEqual(timelineGroups([], 0), []);
});

test("el seleccionado siempre queda visible, incluso con fechas coincidentes y cientos de proyectos", () => {
  const data = timelineWindow(fixture(Array.from({ length: 600 }, (_, i) => i % 2)), today, 56);
  for (const index of [0, 1, 350, 598, 599]) {
    const groups = timelineGroups(data.visible, index);
    assert.equal(groups.reduce((total, g) => total + g.count, 0), 600);
    assert.equal(groups.find(g => g.active)?.covers[0]?.id, data.visible[index]?.id);
    assert.ok(groups.flatMap(g => g.covers).length <= 9);
    for (const width of [900, 1144, 1816]) {
      const cards = placeGroups(groups, data, width);
      assert.ok(cards.every((card, i) => card.x >= 23.99 && card.x + card.w <= (cards[i - 1]?.x ?? width)));
    }
  }
});
