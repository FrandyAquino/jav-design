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
  for (const p of ["media", "geolocation", "clipboard-read", "openExternal", "fileSystem", "hid", "usb", "serial", "pointerLock", "fullscreen", "display-capture", "unknown", "Notifications"]) {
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
