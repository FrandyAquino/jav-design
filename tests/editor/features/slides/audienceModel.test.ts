import assert from "node:assert/strict";
import { test } from "node:test";
import { AUDIENCE_HINT_MS, dblClickTogglesFullscreen } from "../../../../src/editor/features/slides/audienceModel.ts";
import { presenterKeyCommand, type KeyTarget } from "../../../../src/editor/features/slides/presenterViewModel.ts";

const key = (k: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});
// Lo que construye `AudienceWindow` cuando el foco está en el escenario del público.
const body: KeyTarget = { tagName: "BODY", role: null, isContentEditable: false, hasHref: false };

test("la pista dura 3 s (D9)", () => {
  assert.equal(AUDIENCE_HINT_MS, 3000);
});

test("en la ventana del público: F (también mayúscula) y Enter con «ir a» pendiente", () => {
  assert.deepEqual(presenterKeyCommand(key("f"), body, false), { kind: "fullscreen" });
  assert.deepEqual(presenterKeyCommand(key("F", { shiftKey: true }), body, false), { kind: "fullscreen" });
  assert.deepEqual(presenterKeyCommand(key("Enter"), body, true), { kind: "goto" });
  assert.equal(presenterKeyCommand(key("Enter"), body, false), null);
});

test("⌘F y Ctrl+R siguen siendo del navegador en la ventana del público", () => {
  assert.equal(presenterKeyCommand(key("f", { metaKey: true }), body, false), null);
  assert.equal(presenterKeyCommand(key("r", { ctrlKey: true }), body, false), null);
});

test("doble clic: pantalla completa salvo dibujando", () => {
  assert.equal(dblClickTogglesFullscreen("none"), true);
  assert.equal(dblClickTogglesFullscreen("laser"), true);
  assert.equal(dblClickTogglesFullscreen("spotlight"), true);
  assert.equal(dblClickTogglesFullscreen("draw"), false);
});
