// Spec 033 · D12: listIcons (jav_list_icons) y avisos de iconos en batch (D7) desde el RPC.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { AttachmentStore } from "../../../src/server/storage/attachments.ts";
import { createRpc, listIcons, type EditorBridge } from "../../../src/server/api/rpc.ts";
import { DocStore } from "../../../src/server/storage/documents.ts";

const bridge: EditorBridge = { connected: () => true, request: async () => ({ ok: true }) };

let dir = "";
let store: DocStore;
let rpc: ReturnType<typeof createRpc>;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "jav-icons-"));
  store = new DocStore(dir);
  await store.init();
  await store.activate(await store.create("Iconos", "blank"));
  rpc = createRpc(store, bridge, new AttachmentStore(dir));
});

afterEach(async () => {
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});

type Out = Awaited<ReturnType<typeof listIcons>>;

test("una familia: exacto > prefijo > contiene, alfabético dentro de cada grupo, info de la familia", async () => {
  const out = (await rpc.listIcons!({ query: "arrow forward", set: "material", limit: 100 })) as Out;
  assert.deepEqual(out.sets.map((s) => s.id), ["material"]);
  assert.deepEqual(
    { ...out.sets[0], total: undefined },
    { id: "material", name: "Material Symbols", style: "Outlined 400", version: "0.48.0", license: "Apache-2.0", naming: "snake_case", example: "arrow_forward", fallback: "help", total: undefined },
  );
  assert.ok((out.sets[0].total as number) > 3000);
  const names = out.icons.map((i) => i.name);
  assert.equal(names[0], "arrow_forward");
  assert.ok(out.icons.every((i) => i.set === "material"));
  const prefix = names.slice(1).filter((n) => n.startsWith("arrow_forward"));
  const firstContains = names.findIndex((n, i) => i > 0 && !n.startsWith("arrow_forward"));
  if (firstContains > 0) assert.ok(names.slice(firstContains).every((n) => !n.startsWith("arrow_forward")), "los de prefijo van antes que los de contiene");
  assert.deepEqual(prefix, [...prefix].sort());
  // matches cuenta las tres familias aunque solo se listen las de una.
  assert.deepEqual(Object.keys(out.matches), ["lucide", "material", "phosphor"]);
  assert.ok(out.matches.material >= names.length);
});

test("sin set: hasta limit por familia, en orden lucide, material, phosphor; matches totales", async () => {
  const out = (await rpc.listIcons!({ query: "arrow", limit: 3 })) as Out;
  assert.deepEqual(out.sets.map((s) => s.id), ["lucide", "material", "phosphor"]);
  for (const set of ["lucide", "material", "phosphor"]) assert.equal(out.icons.filter((i) => i.set === set).length, 3, set);
  assert.deepEqual([...new Set(out.icons.map((i) => i.set))], ["lucide", "material", "phosphor"]);
  for (const set of ["lucide", "material", "phosphor"]) assert.ok(out.matches[set] > 3, `${set}: ${out.matches[set]}`);
  // Exacto primero en Phosphor ("arrow" no existe solo: prefijo alfabético).
  const phosphor = out.icons.filter((i) => i.set === "phosphor").map((i) => i.name);
  assert.deepEqual(phosphor, [...phosphor].sort());
});

test("límites: limit se acota a 1–100 (por defecto 30), set inválido y query de 65 → error", async () => {
  const def = (await rpc.listIcons!({ set: "phosphor" })) as Out;
  assert.equal(def.icons.length, 30);
  assert.equal(((await rpc.listIcons!({ set: "lucide", limit: 500 })) as Out).icons.length, 100);
  assert.equal(((await rpc.listIcons!({ set: "lucide", limit: 0 })) as Out).icons.length, 1);
  await assert.rejects(rpc.listIcons!({ set: "fontawesome" }), { message: "familia inválida; usa una de: lucide, material, phosphor" });
  await assert.rejects(rpc.listIcons!({ query: "a".repeat(65) }), /query demasiado larga/);
  assert.ok(((await rpc.listIcons!({ query: "a".repeat(64) })) as Out).icons.length >= 0);
});

test("batch con un icono Material inexistente: se aplica y avisa con el texto de D7", async () => {
  const out = (await rpc.batch!({
    agent: "Prueba",
    ops: [{ op: "insert", node: { id: "ic", type: "icon", icon: "magnifying-glass", iconSet: "material", width: 20, height: 20 } }],
  })) as { warnings: string[] };
  const warning = out.warnings.find((w) => w.includes("magnifying-glass"));
  assert.ok(warning, JSON.stringify(out.warnings));
  assert.match(warning, /^op\[0\] · icono "magnifying-glass" no existe en Material Symbols 0\.48\.0; se verá como help\./);
  assert.match(warning, / Existe en Phosphor: añade "iconSet": "phosphor"\.$/);
});

test("exportHtml / exportReact / exportCode del RPC precargan los glifos de Material y Phosphor", async () => {
  await rpc.batch!({
    agent: "Prueba",
    ops: [
      {
        op: "insert",
        node: {
          id: "scr",
          type: "frame",
          name: "Pantalla",
          width: 200,
          height: 100,
          layout: "horizontal",
          children: [
            { id: "m", type: "icon", icon: "arrow_forward", iconSet: "material", width: 20, height: 20 },
            { id: "ph", type: "icon", icon: "house", iconSet: "phosphor", width: 20, height: 20 },
          ],
        },
      },
    ],
  });
  const html = (await rpc.exportHtml!({ id: "scr" })) as { html: string };
  assert.match(html.html, /viewBox="0 -960 960 960"/);
  const react = (await rpc.exportReact!({ id: "scr" })) as { tsx: string };
  assert.match(react.tsx, /function MaterialArrowForward\(/);
  assert.match(react.tsx, /import \{ HouseIcon \} from "@phosphor-icons\/react";/);
  const many = (await rpc.exportReact!({ ids: ["scr"] })) as { tsx: string };
  assert.match(many.tsx, /MaterialArrowForward/);
  const code = (await rpc.exportCode!({ id: "scr", format: "html-css" })) as { code: string };
  assert.match(code.code, /viewBox="0 0 256 256"/);
});
