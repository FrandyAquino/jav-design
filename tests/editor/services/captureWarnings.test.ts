import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKDROP_BLEND_WARNING, BACKDROP_WARNING, BLEND_WARNING, combinedCaptureWarnings, isolatedCaptureWarnings } from "../../../src/editor/services/captureWarnings.ts";

test("isolatedCaptureWarnings: sin efectos de fondo no avisa", () => {
  assert.deepEqual(isolatedCaptureWarnings({ backdropFilter: "none", webkitBackdropFilter: "", mixBlendMode: "normal" }), []);
  assert.deepEqual(isolatedCaptureWarnings({}), []);
});

test("isolatedCaptureWarnings: desenfoque de fondo (estándar o -webkit-) y fusión del nodo", () => {
  assert.deepEqual(isolatedCaptureWarnings({ backdropFilter: "blur(24px)", mixBlendMode: "normal" }), [BACKDROP_WARNING]);
  assert.deepEqual(isolatedCaptureWarnings({ backdropFilter: "none", webkitBackdropFilter: "blur(8px)" }), [BACKDROP_WARNING]);
  assert.deepEqual(isolatedCaptureWarnings({ backdropFilter: "blur(4px)", mixBlendMode: "multiply" }), [BACKDROP_WARNING, BLEND_WARNING]);
  assert.deepEqual(isolatedCaptureWarnings({ mixBlendMode: "screen" }), [BLEND_WARNING]);
});

test("con contexto avisa solo si un nodo combina desenfoque de fondo y fusión", () => {
  assert.deepEqual(combinedCaptureWarnings([{ backdropFilter: "blur(8px)", mixBlendMode: "normal" }, { backdropFilter: "none", mixBlendMode: "multiply" }]), []);
  assert.deepEqual(combinedCaptureWarnings([{ backdropFilter: "blur(8px)", mixBlendMode: "multiply" }]), [BACKDROP_BLEND_WARNING]);
});
