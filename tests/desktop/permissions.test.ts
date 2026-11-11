import assert from "node:assert/strict";
import { test } from "node:test";
import { allowPermissionCheck, allowPermissionRequest, originOf } from "../../desktop/permissions.ts";

const EDITOR = "http://127.0.0.1:4573";

test("originOf normaliza y rechaza lo que no es http(s)", () => {
  assert.equal(originOf("http://127.0.0.1:4573/"), EDITOR);
  assert.equal(originOf("http://127.0.0.1:4573/doc?x=1#y"), EDITOR);
  assert.equal(originOf("file:///etc/passwd"), null);
  assert.equal(originOf("null"), null);
  assert.equal(originOf(""), null);
  assert.equal(originOf(undefined), null);
});

test("solicitud: notifications y portapapeles solo para el editor", () => {
  assert.equal(allowPermissionRequest("notifications", EDITOR, `${EDITOR}/`), true);
  assert.equal(allowPermissionRequest("notifications", EDITOR, `${EDITOR}/`, `${EDITOR}/frame`), true);
  assert.equal(allowPermissionRequest("clipboard-sanitized-write", EDITOR, `${EDITOR}/`), true);
});

test("solicitud: otros orígenes se deniegan (puerto, host, esquema, subframe ajeno)", () => {
  for (const url of ["http://127.0.0.1:4574/", "http://localhost:4573/", "https://127.0.0.1:4573/", "http://evil.test/", "file:///x", "about:blank", ""]) {
    assert.equal(allowPermissionRequest("notifications", EDITOR, url), false, url);
  }
  assert.equal(allowPermissionRequest("notifications", EDITOR, `${EDITOR}/`, "https://evil.test/"), false);
  assert.equal(allowPermissionRequest("notifications", EDITOR, "https://evil.test/", `${EDITOR}/`), false);
});

test("solicitud: cualquier otro permiso se deniega aunque sea el editor", () => {
  for (const p of ["media", "geolocation", "clipboard-read", "openExternal", "fileSystem", "hid", "usb", "serial", "pointerLock", "automatic-fullscreen", "window-management", "display-capture", "unknown", "Notifications"]) {
    assert.equal(allowPermissionRequest(p, EDITOR, `${EDITOR}/`), false, p);
  }
});

test("comprobación: exige el origen exacto del editor", () => {
  assert.equal(allowPermissionCheck("notifications", EDITOR, EDITOR), true);
  assert.equal(allowPermissionCheck("notifications", EDITOR, `${EDITOR}/`), true);
  assert.equal(allowPermissionCheck("clipboard-sanitized-write", EDITOR, EDITOR), true);
  assert.equal(allowPermissionCheck("notifications", EDITOR, "http://127.0.0.1:4574"), false);
  assert.equal(allowPermissionCheck("notifications", EDITOR, "http://localhost:4573"), false);
  assert.equal(allowPermissionCheck("notifications", EDITOR, ""), false);
  assert.equal(allowPermissionCheck("media", EDITOR, EDITOR), false);
  assert.equal(allowPermissionCheck("geolocation", EDITOR, EDITOR), false);
});

const TOKEN = "a".repeat(43);

test("fullscreen: el editor en su origen exacto, también en la comprobación", () => {
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, `${EDITOR}/`), true);
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, `${EDITOR}/?doc=x`, `${EDITOR}/?doc=x`), true);
  assert.equal(allowPermissionCheck("fullscreen", EDITOR, EDITOR, { pageUrl: `${EDITOR}/` }), true);
});

test("fullscreen: denegado desde un snapshot, otro origen o un about:blank no registrado", () => {
  for (const url of [`${EDITOR}/s/${TOKEN}`, `${EDITOR}/s/${TOKEN}/download`, "http://127.0.0.1:4574/", "http://localhost:4573/", "https://evil.test/", "about:blank", "", "data:text/html,x"]) {
    assert.equal(allowPermissionRequest("fullscreen", EDITOR, url), false, url);
    assert.equal(allowPermissionCheck("fullscreen", EDITOR, EDITOR, { pageUrl: url }), false, url);
  }
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, `${EDITOR}/`, `${EDITOR}/s/${TOKEN}`), false);
  assert.equal(allowPermissionCheck("fullscreen", EDITOR, EDITOR), false);
  assert.equal(allowPermissionCheck("fullscreen", EDITOR, "http://127.0.0.1:4574", { pageUrl: `${EDITOR}/` }), false);
});

test("ventana del público registrada: solo fullscreen", () => {
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, "about:blank", undefined, true), true);
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, "about:blank", "about:blank", true), true);
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, "about:blank", `${EDITOR}/`, true), true);
  assert.equal(allowPermissionCheck("fullscreen", EDITOR, EDITOR, { pageUrl: "about:blank", audience: true }), true);
  for (const p of ["notifications", "clipboard-sanitized-write", "automatic-fullscreen", "media", "window-management"]) {
    assert.equal(allowPermissionRequest(p, EDITOR, "about:blank", undefined, true), false, p);
    assert.equal(allowPermissionCheck(p, EDITOR, EDITOR, { pageUrl: "about:blank", audience: true }), false, p);
  }
  // Si llegara a navegar (no debería: se niega), deja de ser la ventana en blanco y pierde el permiso.
  for (const url of ["https://evil.test/", `${EDITOR}/s/${TOKEN}`, "about:blank#x"]) {
    assert.equal(allowPermissionRequest("fullscreen", EDITOR, url, undefined, true), false, url);
  }
  assert.equal(allowPermissionRequest("fullscreen", EDITOR, "about:blank", "https://evil.test/", true), false);
  assert.equal(allowPermissionCheck("fullscreen", EDITOR, "https://evil.test", { pageUrl: "about:blank", audience: true }), false);
});

test("snapshot del mismo origen: tampoco recibe los permisos de siempre", () => {
  assert.equal(allowPermissionRequest("notifications", EDITOR, `${EDITOR}/s/${TOKEN}`), false);
});
