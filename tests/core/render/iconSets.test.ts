import assert from "node:assert/strict";
import { test } from "node:test";
import { ICON_SHARDS } from "../../../src/core/render/iconsets/index.gen.ts";
import {
  cachedIconGlyph,
  ensureIconCatalogs,
  ICON_PATH_PATTERN,
  ICON_SET_INFO,
  ICON_SETS,
  iconCatalogIfLoaded,
  iconSetOf,
  isIconSet,
  loadIconCatalog,
  loadIconGlyph,
  parseShard,
  preloadIconGlyphs,
  shardIndexOf,
} from "../../../src/core/render/iconSets.ts";
import { LUCIDE_ICONS, LUCIDE_VERSION } from "../../../src/core/render/lucideIcons.gen.ts";

test("información de las tres familias", () => {
  assert.deepEqual([...ICON_SETS], ["lucide", "material", "phosphor"]);
  assert.deepEqual(
    ICON_SETS.map((s) => [ICON_SET_INFO[s].name, ICON_SET_INFO[s].short, ICON_SET_INFO[s].version, ICON_SET_INFO[s].license, ICON_SET_INFO[s].fallback, ICON_SET_INFO[s].example, ICON_SET_INFO[s].mode]),
    [
      ["Lucide", "Lucide", LUCIDE_VERSION, "ISC", "circle-question-mark", "arrow-right", "stroke"],
      ["Material Symbols", "Material", "0.48.0", "Apache-2.0", "help", "arrow_forward", "fill"],
      ["Phosphor", "Phosphor", "2.1.1", "MIT", "question", "arrow-right", "fill"],
    ],
  );
  assert.equal(ICON_SET_INFO.material.viewBox, "0 -960 960 960");
  assert.equal(ICON_SET_INFO.phosphor.viewBox, "0 0 256 256");
  assert.equal(ICON_SHARDS.lucide.version, LUCIDE_VERSION);
  assert.ok(isIconSet("material") && !isIconSet("ph") && !isIconSet(undefined));
  assert.equal(iconSetOf({}), "lucide");
  assert.equal(iconSetOf({ iconSet: null }), "lucide");
  assert.equal(iconSetOf({ iconSet: "phosphor" }), "phosphor");
});

test("búsqueda de fragmento por `first`", () => {
  const first = ["a", "f", "m"];
  assert.equal(shardIndexOf(first, "0"), -1);
  assert.equal(shardIndexOf(first, "a"), 0);
  assert.equal(shardIndexOf(first, "e"), 0);
  assert.equal(shardIndexOf(first, "f"), 1);
  assert.equal(shardIndexOf(first, "zz"), 2);
  for (const set of ICON_SETS) {
    const f = ICON_SHARDS[set].first;
    assert.deepEqual([...f], [...f].sort(), `${set}: first ordenado`);
    assert.equal(f.length, ICON_SHARDS[set].load.length);
  }
});

test("parseShard descarta los d fuera de ICON_PATH_PATTERN", () => {
  const parsed = parseShard("ok\tM0 0h1\nmalo\tM0 0\"/><script>\nmixto\tM1 1\tx(1)\n");
  assert.deepEqual([...parsed.keys()], ["ok", "mixto"]);
  assert.deepEqual(parsed.get("mixto"), ["M1 1"]);
});

test("Lucide va cargado siempre; Material y Phosphor al pedirlos", async () => {
  assert.ok(iconCatalogIfLoaded("lucide"));
  await ensureIconCatalogs();
  const material = await loadIconCatalog("material");
  const phosphor = await loadIconCatalog("phosphor");
  assert.equal(material.names.length, 3929);
  assert.equal(phosphor.names.length, 1512);
  assert.deepEqual([...material.names], [...material.names].sort());
  assert.equal(await loadIconCatalog("material"), material, "catálogo en caché");
});

test("canonicalización por familia", async () => {
  await ensureIconCatalogs();
  const m = iconCatalogIfLoaded("material")!;
  const p = iconCatalogIfLoaded("phosphor")!;
  assert.equal(m.canonical("ArrowForward"), "arrow_forward");
  assert.equal(m.canonical("arrow-forward"), "arrow_forward");
  assert.equal(m.canonical(" arrow_forward "), "arrow_forward");
  assert.equal(m.canonical("10k"), "10k");
  assert.equal(m.canonical("magnifying-glass"), null);
  assert.equal(p.canonical("ArrowRightIcon"), "arrow-right");
  assert.equal(p.canonical("ArrowRight"), "arrow-right");
  assert.equal(p.canonical("arrow_right"), "arrow-right");
  assert.equal(p.canonical("magnifyingglass"), "magnifying-glass");
  assert.equal(p.canonical("nada-de-nada"), null);
  assert.equal(iconCatalogIfLoaded("lucide")!.canonical("ArrowRight"), "arrow-right");
});

test("search: exacto > prefijo > contiene, alfabético dentro de cada grupo", async () => {
  await ensureIconCatalogs();
  const m = iconCatalogIfLoaded("material")!;
  assert.deepEqual(m.search("arrow forward", 5), { names: ["arrow_forward", "arrow_forward_ios"], total: 2 });
  const capped = m.search("arrow", 3);
  assert.equal(capped.names.length, 3);
  assert.ok(capped.total > 3, "total cuenta todas las coincidencias");
  const home = m.search("home", 100).names;
  assert.equal(home[0], "home");
  const prefixEnd = home.findIndex((n) => !n.startsWith("home"));
  const prefix = home.slice(1, prefixEnd);
  assert.deepEqual(prefix, [...prefix].sort());
  assert.equal(m.search("", 3).names.length, 3);
  assert.deepEqual(m.search("zzzz no existe", 10), { names: [], total: 0 });
});

test("loadIconGlyph real: arrow-right (Lucide, trazo), arrow_forward (Material), house (Phosphor)", async () => {
  const lucide = await loadIconGlyph("lucide", "arrow-right");
  assert.deepEqual(lucide, { viewBox: "0 0 24 24", mode: "stroke", paths: ["M5 12h14", "m12 5 7 7-7 7"] });
  const material = await loadIconGlyph("material", "ArrowForward");
  assert.equal(material?.viewBox, "0 -960 960 960");
  assert.equal(material?.mode, "fill");
  assert.deepEqual(material?.paths, ["M686-450H160v-60h526L438-758l42-42 320 320-320 320-42-42 248-248Z"]);
  const house = await loadIconGlyph("phosphor", "house");
  assert.equal(house?.viewBox, "0 0 256 256");
  assert.equal(house?.paths.length, 1);
  for (const g of [lucide, material, house]) for (const d of g!.paths) assert.match(d, ICON_PATH_PATTERN);
  assert.equal(await loadIconGlyph("material", "no_existe_jamas"), null);
  assert.equal(await loadIconGlyph("lucide", "circle-help"), await loadIconGlyph("lucide", "circle-question-mark"), "alias");
});

test("caché: dos llamadas, una carga; cachedIconGlyph síncrono", async () => {
  const before = cachedIconGlyph("phosphor", "acorn");
  assert.ok(before === undefined || before !== null);
  const a = await loadIconGlyph("phosphor", "acorn");
  const b = await loadIconGlyph("phosphor", "acorn");
  assert.ok(a);
  assert.equal(a, b, "mismo objeto: no se volvió a parsear");
  assert.equal(cachedIconGlyph("phosphor", "acorn"), a);
  assert.equal(cachedIconGlyph("phosphor", "no-existe-jamas"), null);
});

test("preloadIconGlyphs + resolutor: canónico, reserva de la familia y null sin precargar", async () => {
  const resolve = await preloadIconGlyphs([
    { set: "material", name: "home" },
    { set: "material", name: "no_existe" },
    { set: "phosphor", name: "HouseIcon" },
  ]);
  assert.equal(resolve("material", "home"), await loadIconGlyph("material", "home"));
  assert.equal(resolve("material", "no_existe"), await loadIconGlyph("material", "help"));
  assert.equal(resolve("phosphor", "HouseIcon"), await loadIconGlyph("phosphor", "house"));
  assert.ok(resolve("phosphor", "question"), "reserva de Phosphor precargada");
});

test("los nombres de los fragmentos de Lucide son exactamente LUCIDE_ICONS; los de Material y Phosphor, su catálogo", async () => {
  await ensureIconCatalogs();
  for (const set of ICON_SETS) {
    const names: string[] = [];
    for (const load of ICON_SHARDS[set].load) names.push(...(await load()).DATA.split("\n").map((l) => l.split("\t")[0]));
    const expected = set === "lucide" ? [...LUCIDE_ICONS] : [...iconCatalogIfLoaded(set)!.names];
    assert.deepEqual(names, expected, set);
    assert.ok(names.includes(ICON_SET_INFO[set].fallback), `${set}: reserva`);
  }
});
