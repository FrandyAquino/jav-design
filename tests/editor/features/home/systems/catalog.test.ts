import assert from "node:assert/strict";
import { test } from "node:test";
import { KITS } from "../../../../../src/core/library/kits.ts";
import { homeKitSource, inspectHomeSystem } from "../../../../../src/core/library/homeSystemPlan.ts";
import { libraryUnits, MAX_UNITS_LISTED } from "../../../../../src/core/library/shared.ts";
import { ARC_COMPONENT_COUNT, ARC_SECTIONS } from "../../../../../src/core/library/arc/manifest.ts";
import { filterCatalog, SAMPLES } from "../../../../../src/editor/features/home/systems/catalog.ts";

test("las muestras cuentan unidades publicables sin duplicar variantes", () => {
  assert.deepEqual(Object.keys(SAMPLES).sort(),Object.keys(KITS).sort());
  for (const [id, sample] of Object.entries(SAMPLES)) {
    assert.equal(sample.count, libraryUnits(homeKitSource(id).primary).length, id);
  }
  const groups = inspectHomeSystem(homeKitSource("arc").primary).groups;
  assert.ok(ARC_COMPONENT_COUNT <= MAX_UNITS_LISTED);
  assert.deepEqual(groups.map(g => [g.name, g.count]), ARC_SECTIONS.map(s => [s.name, s.count]));
});

test("Arc solo aparece destacado y buscar una sección encuentra la biblioteca completa", () => {
  const kits = Object.values(KITS);
  const result = filterCatalog(kits,"","all");
  assert.deepEqual(result.featured.map(kit => kit.id),["jav","shadcn","arc"]);
  assert.deepEqual(result.counts,{all:4,complete:3,guides:1});
  assert.equal(result.tiles.length,4);
  assert.ok(result.tiles.every(kit => !kit.id.startsWith("arc")));
  for (const query of ["graficas", "formularios", "IA+", "sitio"]) {
    assert.ok(filterCatalog(kits,query,"all").featured.some(kit => kit.id === "arc"), query);
  }
  assert.deepEqual(filterCatalog(kits,"inexistente","all").tiles,[]);
});
