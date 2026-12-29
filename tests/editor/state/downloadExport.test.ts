import assert from "node:assert/strict";
import { test } from "node:test";
import { exportUrl } from "../../../src/editor/state/downloadExport.ts";

test("exportUrl: el nodo manda sobre la página y los ids se codifican", () => {
  assert.equal(exportUrl("react", { node: "a/b c", page: "p" }), "/api/export?format=react&node=a%2Fb%20c");
  assert.equal(exportUrl("html", { node: null, page: "página 1" }), "/api/export?format=html&page=p%C3%A1gina%201");
  assert.equal(exportUrl("theme", {}), "/api/export?format=theme");
});
