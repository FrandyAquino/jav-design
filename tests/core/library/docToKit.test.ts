import assert from "node:assert/strict";
import { test } from "node:test";
import { docToKit } from "../../../src/core/library/docToKit.ts";
import { kitDocument } from "../../../src/core/library/kits.ts";
import { firstPage } from "../../../src/core/library/starter.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

function source(extra: { kit?: JavNode[]; demo?: JavNode[]; roots?: JavNode[]; fonts?: JavDocument["fonts"] } = {}): JavDocument {
  const kit: JavNode = {
    id: "ac-kit",
    type: "frame",
    name: "Acme · Kit",
    x: 300,
    y: 80,
    width: 480,
    layout: "vertical",
    children: [
      { id: "ac-button", type: "frame", name: "Acme/Button", reusable: true, fill: "$brand", children: [{ id: "ac-button-label", type: "text", text: "Botón" }] },
      ...(extra.kit ?? []),
    ],
  };
  const demo: JavNode = {
    id: "ac-demo",
    type: "frame",
    name: "Acme · Demo",
    x: 900,
    width: 800,
    height: 600,
    children: [{ id: "ac-demo-cta", type: "instance", ref: "ac-button", overrides: { "ac-button-label": { text: "Entrar" } } }, ...(extra.demo ?? [])],
  };
  return {
    format: "jav",
    version: 2,
    name: "Acme",
    variables: { brand: { type: "color", value: "#FF5500" } },
    pages: [firstPage(extra.roots ?? [kit, demo])],
    meta: { createdWith: "Jav Design", createdAt: "2026-10-30T00:00:00.000Z", updatedAt: "2026-10-30T00:00:00.000Z" },
    ...(extra.fonts ? { fonts: extra.fonts } : {}),
  };
}

const OPTS = { id: "acme", name: "Acme", prefix: "ac-" };

test("docToKit: kit y demo por defecto, colocados como los demás kits y con las variables del documento", () => {
  const kit = docToKit(source(), OPTS);
  assert.equal(kit.kit.id, "ac-kit");
  assert.equal(kit.demo.id, "ac-demo");
  assert.deepEqual([kit.kit.x, kit.kit.y, kit.demo.x, kit.demo.y], [0, 0, 600, 0]);
  assert.equal(kit.variables.brand?.value, "#FF5500");
  assert.match(kit.description, /1 componentes/);
});

test("docToKit: el kit resultante es un documento válido", () => {
  const kit = docToKit(source(), OPTS);
  const doc = { ...kitDocument("shadcn", "x"), variables: kit.variables, themes: kit.themes, pages: [firstPage([kit.kit, kit.demo])] };
  assert.doesNotThrow(() => validateDocument(doc));
});

test("docToKit: acepta --kit y --demo explícitos, y la página por nombre", () => {
  const kit = docToKit(source(), { ...OPTS, kit: "ac-kit", demo: "ac-demo", page: "página 1" });
  assert.equal(kit.demo.id, "ac-demo");
  assert.throws(() => docToKit(source(), { ...OPTS, page: "Otra" }), /no hay página "Otra"/);
  assert.throws(() => docToKit(source(), { ...OPTS, demo: "ac-kit" }), /misma raíz/);
});

test("docToKit: reúne todos los problemas en un solo error", () => {
  const err = (() => {
    try {
      docToKit(
        source({
          kit: [{ id: "boton", type: "frame", reusable: true }],
          demo: [
            { id: "ac-demo-img", type: "image", src: "attachment:abc.png" },
            { id: "ac-demo-x", type: "instance", ref: "sh-button" },
            { id: "ac-demo-t", type: "text", text: "Hola", fontFamily: "Mía" },
          ],
          fonts: { Mía: { family: "Mía", files: [] } } as unknown as JavDocument["fonts"],
        }),
        { ...OPTS, takenIds: new Set(["ac-button"]) },
      );
    } catch (e) {
      return (e as Error).message;
    }
    return "";
  })();
  assert.match(err, /sin el prefijo "ac-": boton/);
  assert.match(err, /ya usa otro kit: ac-button/);
  assert.match(err, /no están en el kit: ac-demo-x → sh-button/);
  assert.match(err, /attachment:.*ac-demo-img\.src/);
  assert.match(err, /fuentes subidas.*Mía/);
});

test("docToKit: sin componentes reutilizables o sin demo no hay kit", () => {
  const plain: JavNode = { id: "ac-solo", type: "frame" };
  assert.throws(() => docToKit(source({ roots: [plain] }), OPTS), /ningún componente reutilizable/);
  const only: JavNode = { id: "ac-kit", type: "frame", children: [{ id: "ac-b", type: "frame", reusable: true }] };
  assert.throws(() => docToKit(source({ roots: [only] }), OPTS), /falta la pantalla de ejemplo/);
  assert.throws(() => docToKit(source(), { ...OPTS, id: "Acme" }), /inválido/);
});
