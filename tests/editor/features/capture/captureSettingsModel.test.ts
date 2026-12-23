import assert from "node:assert/strict";
import { test } from "node:test";
import { CaptureRequestError } from "../../../../src/editor/services/captureClient.ts";
import {
  CAPTURE_BUSY_REASON,
  CAPTURE_SECTION_DESCRIPTION,
  CLEAR_CONFIRM_LABEL,
  CLEAR_LABEL,
  CLEAR_WINDOW_MS,
  REMEMBER_HELP,
  REMEMBER_PENDING,
  REMEMBER_TIP,
  captureBlockedReason,
  clearHasTimer,
  clearHelp,
  clearLabel,
  isBrowserOpen,
  reduceClear,
  rememberHelp,
  settingsErrorText,
} from "../../../../src/editor/features/capture/captureSettingsModel.ts";

test("bloqueo de «Capturar web…»: sin conexión gana a captura en curso; en reposo no hay motivo", () => {
  assert.equal(captureBlockedReason(true, "idle"), null);
  assert.equal(captureBlockedReason(false, "idle"), "Sin conexión con el servidor Jav");
  assert.equal(captureBlockedReason(false, "running"), "Sin conexión con el servidor Jav");
  assert.equal(captureBlockedReason(true, "countdown"), CAPTURE_BUSY_REASON);
  assert.equal(captureBlockedReason(true, "running"), "Ya hay una captura en curso");
});

test("borrar datos: dos clics en el mismo sitio, con plazo de 4 s", () => {
  assert.equal(CLEAR_WINDOW_MS, 4000);
  let phase = reduceClear("idle", "click");
  assert.equal(phase, "confirm");
  assert.equal(clearLabel(phase), CLEAR_CONFIRM_LABEL);
  assert.equal(clearHasTimer(phase), true);
  assert.equal(reduceClear(phase, "expire"), "idle");
  phase = reduceClear(phase, "click");
  assert.equal(phase, "clearing");
  assert.equal(reduceClear(phase, "click"), "clearing", "clics durante el borrado no hacen nada");
  assert.equal(reduceClear(phase, "expire"), "clearing", "el plazo no corta un borrado en marcha");
  phase = reduceClear(phase, "ok");
  assert.equal(phase, "done");
  assert.equal(clearLabel(phase), CLEAR_LABEL, "«Datos borrados» es estado, el botón vuelve a su etiqueta");
  assert.equal(clearHasTimer(phase), true);
  assert.equal(reduceClear(phase, "expire"), "idle");
});

test("borrar datos: un fallo vuelve a reposo y `ok`/`fail` fuera del borrado se ignoran", () => {
  assert.equal(reduceClear("clearing", "fail"), "idle");
  assert.equal(reduceClear("idle", "ok"), "idle");
  assert.equal(reduceClear("confirm", "fail"), "confirm");
  assert.equal(reduceClear("done", "click"), "confirm", "se puede volver a borrar tras «Datos borrados»");
  assert.equal(clearHasTimer("idle"), false);
  assert.equal(clearHasTimer("clearing"), false);
});

test("ayudas: «próxima apertura» solo si se cambió con el navegador abierto; el borrado avisa del cierre", () => {
  assert.equal(rememberHelp(null), REMEMBER_HELP);
  assert.equal(rememberHelp(false), `${REMEMBER_HELP} ${REMEMBER_PENDING}`);
  assert.equal(rememberHelp(true), `${REMEMBER_HELP} ${REMEMBER_PENDING}`);
  assert.doesNotMatch(clearHelp(false), /Se cerrará el navegador de captura\./);
  assert.match(clearHelp(true), /Se cerrará el navegador de captura\.$/);
  assert.equal(isBrowserOpen("open"), true);
  assert.equal(isBrowserOpen("opening"), true);
  for (const s of ["closed", "crashed"] as const) assert.equal(isBrowserOpen(s), false);
});

test("copia de privacidad: búsquedas y visitas se guardan con el ajuste; apagarlo no borra; borrar limpia", () => {
  assert.match(REMEMBER_TIP, /búsquedas y visitas elegibles/);
  assert.match(REMEMBER_HELP, /Al apagarlo no se borra lo guardado/);
  assert.match(REMEMBER_HELP, /«Cerrar sesión y borrar datos»/);
  assert.match(clearHelp(false), /búsquedas y visitas guardadas/);
  for (const text of [REMEMBER_TIP, REMEMBER_HELP, clearHelp(true), CAPTURE_SECTION_DESCRIPTION]) assert.doesNotMatch(text, /solo en memoria|localStorage/);
});

test("errores: el texto fijo del servidor (otherOwner) pasa; cualquier otra cosa, el genérico sin su mensaje", () => {
  const owner = new CaptureRequestError("El navegador de captura está abierto en otra ventana del editor.", "otherOwner");
  assert.equal(settingsErrorText(owner, "genérico"), owner.message);
  assert.equal(settingsErrorText(new Error("CANARIO-secreto"), "genérico"), "genérico");
  assert.equal(settingsErrorText("x", "genérico"), "genérico");
});

test("descripción de la sección «Navegador de captura»", () => {
  assert.equal(CAPTURE_SECTION_DESCRIPTION, "Controla si el navegador de captura recuerda tus inicios de sesión y su historial.");
});
