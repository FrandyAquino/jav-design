import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { EMPTY_LAYER_QUERY, filterLayers, nextMatch } from "../../../../src/editor/features/layers/layerFilter.ts";

const roots: JavNode[] = [
  { id: "hero", type: "frame", name: "Portada", children: [
    { id: "t1", type: "text", name: "Título", text: "Reserva tu mesa en Málaga" },
    { id: "t2", type: "text", text: "Otra cosa" },
  ] },
];
const find = (text: string) => [...(filterLayers(roots, { ...EMPTY_LAYER_QUERY, text })?.matches ?? [])];

test("busca en el texto aunque la capa tenga nombre propio, y por id exacto", () => {
  assert.deepEqual(find("malaga"), ["t1"]);
  assert.deepEqual(find("t2"), ["t2"]);
  assert.deepEqual(find("her"), []);
});

test("nextMatch recorre en el orden de las filas y da la vuelta", () => {
  const rows = ["a", "b", "c", "d"];
  const hits = new Set(["d", "b"]);
  assert.equal(nextMatch(rows, hits, undefined, 1), "b");
  assert.equal(nextMatch(rows, hits, "b", 1), "d");
  assert.equal(nextMatch(rows, hits, "d", 1), "b");
  assert.equal(nextMatch(rows, hits, undefined, -1), "d");
  assert.equal(nextMatch(rows, new Set(), "a", 1), undefined);
});
