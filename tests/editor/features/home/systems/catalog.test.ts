import assert from "node:assert/strict";
import { test } from "node:test";
import { KITS } from "../../../../../src/core/library/kits.ts";
import { homeKitSource, inspectHomeSystem } from "../../../../../src/core/library/homeSystemPlan.ts";
import { libraryUnits } from "../../../../../src/core/library/shared.ts";
import { ARC_SECTIONS, filterCatalog, SAMPLES } from "../../../../../src/editor/features/home/systems/catalog.ts";

test("las muestras cuentan unidades publicables sin duplicar variantes", () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(),Object.keys(KITS).sort());
  for (const [id, sample] of Object.entries(SAMPLES)) {
    assert.equal(sample.count, libraryUnits(homeKitSource(id).primary).length, id);
  }
  const groups = inspectHomeSystem(homeKitSource("arc").primary).groups;
  const slices = [[0,2],[2,5],[5,8],[11,13],[8,10],[10,11]];
  assert.deepEqual(ARC_SECTIONS.map(([,n]) => n), slices.map(([a,b]) => groups.slice(a,b).reduce((n,g) => n+g.count,0)));
});

test("filtra las extensiones de Arc por dependencia, mantiene destacados y busca sin tildes", () => {
  const kits = Object.values(KITS);
  const result = filterCatalog(kits,"","arc");
  assert.deepEqual(result.featured.map(kit => kit.id),["jav","shadcn","arc"]);
  assert.deepEqual(result.counts,{all:12,complete:3,arc:8,guides:1});
  assert.equal(result.tiles.length,8);
  assert.ok(result.tiles.every(kit => kit.requires?.includes("arc")));
  assert.deepEqual(filterCatalog(kits,"graficas","arc").tiles.map(kit => kit.id),["arc-charts"]);
  assert.deepEqual(filterCatalog(kits,"inexistente","all").tiles,[]);
});
