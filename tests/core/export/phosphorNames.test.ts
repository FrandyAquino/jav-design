// Spec 033 · D9: todo nombre del catálogo de Phosphor (core 2.1.1) tiene su `<Pascal>Icon` en @phosphor-icons/react 2.1.10.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { iconComponent } from "../../../src/core/render/icons.ts";
import { loadIconCatalog } from "../../../src/core/render/iconSets.ts";

test("cada icono de Phosphor del catálogo existe como <Pascal>Icon en @phosphor-icons/react", async () => {
  const require = createRequire(import.meta.url);
  const pkg = require.resolve("@phosphor-icons/react/package.json");
  const dts = readFileSync(join(dirname(pkg), "dist", "index.d.ts"), "utf8");
  const exported = new Set<string>();
  // Barril `export * from './csr/House'`; cada archivo hace `export { I as HouseIcon }`.
  for (const m of dts.matchAll(/export \* from '\.\/csr\/([A-Za-z0-9]+)'/g)) {
    const file = readFileSync(join(dirname(pkg), "dist", "csr", `${m[1]}.d.ts`), "utf8");
    for (const e of file.matchAll(/\bas ([A-Z][A-Za-z0-9]*Icon)\b/g)) exported.add(e[1]);
  }
  const catalog = await loadIconCatalog("phosphor");
  assert.ok(catalog.names.length > 1400, `catálogo con ${catalog.names.length} nombres`);
  const missing = catalog.names.filter((n) => !exported.has(iconComponent(n, "phosphor")));
  assert.deepEqual(missing, [], `sin export en @phosphor-icons/react: ${missing.slice(0, 20).join(", ")}`);
});

test("cada import de Phosphor que sale del catálogo es un identificador seguro (^[A-Za-z0-9]+Icon$)", async () => {
  const catalog = await loadIconCatalog("phosphor");
  const unsafe = catalog.names.map((n) => iconComponent(n, "phosphor")).filter((c) => !/^[A-Za-z0-9]+Icon$/.test(c));
  assert.deepEqual(unsafe, [], `nombres no seguros para un import: ${unsafe.slice(0, 20).join(", ")}`);
});
