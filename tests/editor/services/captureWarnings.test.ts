import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKDROP_BLEND_WARNING, BACKDROP_WARNING, BLEND_WARNING, combinedCaptureWarnings, EXPAND_CAPPED, isolatedCaptureWarnings, scrollHiddenWarning, scrollHiddenWarnings } from "../../../src/editor/services/captureWarnings.ts";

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

test("scrollHiddenWarning: texto exacto con el id", () => {
  assert.equal(
    scrollHiddenWarning("lista", 1240),
    'el frame "lista" tiene 1240 px de contenido con scroll que no salen en la captura; repite con expand: true para verlo entero',
  );
  assert.equal(EXPAND_CAPPED, "el contenido desplegado pasaba de 20000 px y se cortó");
});

test("scrollHiddenWarnings: uno por frame, máx. 3 y «…y N más»", () => {
  assert.deepEqual(scrollHiddenWarnings([]), []);
  const two = [{ id: "a", px: 10 }, { id: "b", px: 20 }];
  assert.deepEqual(scrollHiddenWarnings(two), [scrollHiddenWarning("a", 10), scrollHiddenWarning("b", 20)]);
  const five = ["a", "b", "c", "d", "e"].map((id, i) => ({ id, px: i + 1 }));
  const out = scrollHiddenWarnings(five);
  assert.equal(out.length, 4);
  assert.deepEqual(out.slice(0, 3), [scrollHiddenWarning("a", 1), scrollHiddenWarning("b", 2), scrollHiddenWarning("c", 3)]);
  assert.equal(out[3], "…y 2 más");
  assert.equal(scrollHiddenWarnings(five.slice(0, 3)).length, 3);
});
