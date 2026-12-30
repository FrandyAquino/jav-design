import assert from "node:assert/strict";
import { test } from "node:test";
import { isMissingChunk, renderFailure } from "../../../src/editor/lib/renderFailure.ts";

test("reconoce un trozo diferido ausente en Chromium, WebKit y Firefox", () => {
  for (const message of [
    "Failed to fetch dynamically imported module: http://localhost:4730/assets/AgentChat-CaJdqg6l.js",
    "Importing a module script failed.",
    "error loading dynamically imported module: http://localhost/x.js",
    "Unable to preload CSS for /assets/x.css",
  ]) assert.ok(isMissingChunk(new TypeError(message)), message);
  assert.ok(!isMissingChunk(new Error("Cannot read properties of undefined (reading 'x')")));
  assert.ok(!isMissingChunk("dynamically imported module"));
});

test("un trozo ausente pide recargar; un fallo de render deja reintentar", () => {
  const stale = renderFailure(new TypeError("Importing a module script failed."), "el chat");
  assert.equal(stale.stale, true);
  assert.equal(stale.title, "No se pudo cargar el chat");
  const broken = renderFailure(new Error("x"), "el panel derecho");
  assert.equal(broken.stale, false);
  assert.equal(broken.title, "El panel derecho dejó de responder");
});
