import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureIconCatalogs, iconCatalogIfLoaded } from "../../../../src/core/render/iconSets.ts";
import {
  cellLabel,
  familyPatch,
  hintText,
  ICON_SET_KEY,
  ICON_SET_OPTIONS,
  iconPlaceholder,
  iconSetTip,
  missingHint,
  noMatchesText,
  otherMatches,
  otherMatchesText,
  readIconSet,
  saveIconSet,
  seeInText,
  totalMatches,
} from "../../../../src/editor/features/libraries/iconPicker.ts";

const memory = (init: Record<string, string> = {}) => {
  const data = new Map(Object.entries(init));
  return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), data };
};

test("familia guardada: la recordada, Lucide si falta, es rara o el almacenamiento lanza", () => {
  assert.equal(readIconSet(memory({ [ICON_SET_KEY]: "phosphor" })), "phosphor");
  assert.equal(readIconSet(memory()), "lucide");
  assert.equal(readIconSet(memory({ [ICON_SET_KEY]: "fontawesome" })), "lucide");
  assert.equal(readIconSet(null), "lucide");
  const throwing = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("QuotaExceeded"); } };
  assert.equal(readIconSet(throwing), "lucide");
  assert.doesNotThrow(() => saveIconSet("material", throwing));
  const store = memory();
  saveIconSet("material", store);
  assert.equal(store.data.get(ICON_SET_KEY), "material");
});

test("opciones del segmentado: etiquetas cortas y tooltips con versión y licencia", () => {
  assert.deepEqual(ICON_SET_OPTIONS.map((o) => o.label), ["Lucide", "Material", "Phosphor"]);
  assert.equal(iconSetTip("lucide"), "Lucide 1.62.0 · ISC");
  assert.equal(iconSetTip("material"), "Material Symbols Outlined 0.48.0 · Apache-2.0");
  assert.equal(iconSetTip("phosphor"), "Phosphor Regular 2.1.1 · MIT");
  assert.equal(cellLabel("arrow_forward", "material"), "Insertar icono arrow_forward de Material Symbols");
  assert.equal(hintText("arrow_forward", "material"), "arrow_forward · Material");
  assert.deepEqual([iconPlaceholder("lucide"), iconPlaceholder("material"), iconPlaceholder("phosphor")], ["arrow-right", "arrow_forward", "arrow-right"]);
});

test("contadores de otras familias y copy de «Sin coincidencias»", () => {
  const counts = { lucide: 0, material: 1, phosphor: 1 };
  const others = otherMatches(counts, "lucide");
  assert.deepEqual(others, [{ set: "material", count: 1 }, { set: "phosphor", count: 1 }]);
  assert.equal(noMatchesText("lucide"), "Sin coincidencias en Lucide.");
  assert.equal(otherMatchesText(others), "En Material: 1 · En Phosphor: 1");
  assert.equal(seeInText("material"), "Ver en Material");
  assert.deepEqual(otherMatches({ lucide: 4, material: 0, phosphor: null }, "material"), [{ set: "lucide", count: 4 }]);
  assert.equal(totalMatches(counts), 2);
  assert.equal(totalMatches({ lucide: 0, material: null, phosphor: 0 }), null);
  assert.equal(totalMatches({ lucide: 0, material: 0, phosphor: 0 }), 0);
});

test("inspector: cambiar de familia y pista de nombre inexistente", async () => {
  // Sin catálogo cargado no se avisa de lo que no se sabe.
  assert.equal(missingHint("magnifying-glass", "material", null), null);
  await ensureIconCatalogs();
  const material = iconCatalogIfLoaded("material");
  const phosphor = iconCatalogIfLoaded("phosphor");
  const lucide = iconCatalogIfLoaded("lucide");
  assert.deepEqual(familyPatch("arrow-right", "phosphor", phosphor), { iconSet: "phosphor", icon: "arrow-right" });
  // Existe en la nueva familia con otra forma: su canónico (sin separadores ni mayúsculas).
  assert.deepEqual(familyPatch("magnifying-glass", "phosphor", phosphor), { iconSet: "phosphor", icon: "magnifying-glass" });
  assert.deepEqual(familyPatch("ArrowForward", "material", material), { iconSet: "material", icon: "arrow_forward" });
  // No existe: se conserva el nombre y solo cambia la familia; Lucide nunca se escribe.
  assert.deepEqual(familyPatch("magnifying-glass", "material", material), { iconSet: "material" });
  assert.deepEqual(familyPatch("house", "lucide", lucide), { iconSet: null, icon: "house" });
  assert.equal(missingHint("magnifying-glass", "material", material), "No está en Material Symbols: se verá como «help».");
  assert.equal(missingHint("arrow_forward", "material", material), null);
  assert.equal(missingHint("", "material", material), null);
});
