import assert from "node:assert/strict";
import { test } from "node:test";
import {
  allowAudienceWindow,
  AUDIENCE_FRAME,
  audienceWindowOptions,
  createAudienceRegistry,
  type AudienceOpenRequest,
} from "../../desktop/audience.ts";

const EDITOR = "http://127.0.0.1:4573";
const TOKEN = "a".repeat(43);
const ok: AudienceOpenRequest = { url: "about:blank", frameName: AUDIENCE_FRAME, fromEditorWindow: true, openerUrl: `${EDITOR}/`, audienceOpen: false };

test("permite solo about:blank con jav-audience desde el editor y sin otra abierta", () => {
  assert.equal(allowAudienceWindow(ok, EDITOR), true);
  assert.equal(allowAudienceWindow({ ...ok, openerUrl: `${EDITOR}/?doc=x` }, EDITOR), true);
});

test("niega cualquier otra URL", () => {
  for (const url of ["about:blank#x", "about:blank?x", "about:srcdoc", "ABOUT:BLANK", " about:blank", "", `${EDITOR}/`, `${EDITOR}/s/${TOKEN}`, "data:text/html,<script>1</script>", "javascript:alert(1)", "https://evil.test/", "file:///etc/passwd", "blob:http://127.0.0.1:4573/x"]) {
    assert.equal(allowAudienceWindow({ ...ok, url }, EDITOR), false, url);
  }
});

test("niega otro frameName", () => {
  for (const frameName of ["", "_blank", "_self", "jav-audience2", "Jav-Audience", "jav-audience ", "audience"]) {
    assert.equal(allowAudienceWindow({ ...ok, frameName }, EDITOR), false, frameName);
  }
});

test("niega una segunda ventana del público", () => {
  assert.equal(allowAudienceWindow({ ...ok, audienceOpen: true }, EDITOR), false);
});

test("niega peticiones que no salen de la ventana principal del editor", () => {
  assert.equal(allowAudienceWindow({ ...ok, fromEditorWindow: false }, EDITOR), false);
  for (const openerUrl of [`${EDITOR}/s/${TOKEN}`, `${EDITOR}/s/${TOKEN}/download`, "about:blank", "", "http://127.0.0.1:4574/", "http://localhost:4573/", "https://evil.test/", "file:///x"]) {
    assert.equal(allowAudienceWindow({ ...ok, openerUrl }, EDITOR), false, openerUrl);
  }
});

test("niega un envío de formulario con target", () => {
  assert.equal(allowAudienceWindow({ ...ok, hasPostBody: true }, EDITOR), false);
});

test("registro: una ventana, por id, y solo ella se libera", () => {
  const reg = createAudienceRegistry();
  assert.equal(reg.open, false);
  assert.equal(reg.has(7), false);
  reg.register(7);
  assert.equal(reg.open, true);
  assert.equal(reg.has(7), true);
  assert.equal(reg.has(8), false);
  assert.equal(reg.has(undefined), false);
  assert.equal(reg.has(null), false);
  reg.unregister(8);
  assert.equal(reg.has(7), true);
  reg.unregister(7);
  assert.equal(reg.open, false);
  assert.equal(reg.has(7), false);
});

test("opciones fijadas: fondo negro, título y webPreferences endurecido sin preload", () => {
  const o = audienceWindowOptions();
  assert.equal(o.backgroundColor, "#000000");
  assert.equal(o.title, "Presentación · Jav Design");
  assert.equal(o.webPreferences.contextIsolation, true);
  assert.equal(o.webPreferences.sandbox, true);
  assert.equal(o.webPreferences.nodeIntegration, false);
  assert.equal(o.webPreferences.webviewTag, false);
  assert.equal("preload" in o.webPreferences, false);
});
