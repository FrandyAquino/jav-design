import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_BLOCK_KINDS, CAPTURE_ERROR_CODES } from "../../../src/core/editorProtocol.ts";
import {
  CAPTURE_BLOCK_MESSAGES,
  CAPTURE_CLOSED_MESSAGE,
  CAPTURE_CRASHED_MESSAGE,
  CAPTURE_ERROR_MESSAGES,
  CAPTURE_REOPEN_LABEL,
  CAPTURE_WARNING_CODES,
  CAPTURE_WARNINGS,
  captureCopyOf,
} from "../../../src/core/web/captureCopy.ts";

/** Español, una línea, sin nombres de herramientas de agentes. */
function assertCopy(text: string, where: string): void {
  assert.ok(text.length > 0 && text.length <= 200, `${where}: longitud`);
  assert.ok(!/[\r\n]/.test(text), `${where}: una línea`);
  assert.ok(!/jav_/.test(text), `${where}: sin jav_`);
  assert.equal(text.trim(), text, `${where}: sin espacios sobrantes`);
  assert.ok(/[áéíóúñ]|\b(la|el|de|que|en|se|no|una?)\b/i.test(text), `${where}: en español`);
}

test("cada código tiene texto fijo, salvo notOwner (no se enseña) y chromeMissing (lo pone el servidor)", () => {
  for (const code of CAPTURE_ERROR_CODES) {
    const text = captureCopyOf(code);
    if (code === "notOwner" || code === "chromeMissing") {
      assert.equal(text, null, code);
      continue;
    }
    assert.equal(typeof text, "string", code);
    assertCopy(text!, code);
  }
  // Ninguna clave fuera del catálogo.
  for (const key of Object.keys(CAPTURE_ERROR_MESSAGES)) assert.ok((CAPTURE_ERROR_CODES as readonly string[]).includes(key), key);
  assert.ok(Object.isFrozen(CAPTURE_ERROR_MESSAGES));
});

test("textos exactos de la spec", () => {
  assert.equal(captureCopyOf("noPage"), "No hay ninguna página que capturar.");
  assert.equal(captureCopyOf("notHttp"), "Solo se pueden capturar páginas http o https.");
  assert.equal(captureCopyOf("pageTooBig"), "La página es demasiado grande para capturarla entera; captura lo visible.");
  assert.equal(captureCopyOf("closedDuring"), "El navegador de captura se cerró durante la captura.");
  assert.equal(captureCopyOf("busy"), "Ya hay una captura en curso; espera a que termine.");
  assert.equal(captureCopyOf("disconnected"), "Se perdió la conexión con el servidor; la captura se canceló.");
  assert.equal(captureCopyOf("otherOwner"), "El navegador de captura está abierto en otra ventana del editor.");
  assert.equal(captureCopyOf("profileLocked"), "El navegador de captura está abierto en otra instancia de Jav Design.");
  assert.equal(captureCopyOf("convert"), "No se pudo convertir la página; vuelve a intentarlo.");
  assert.equal(captureCopyOf("tooComplex"), "La página es demasiado compleja para capturarla.");
  assert.equal(captureCopyOf("batch"), "No se pudieron crear las capas en el documento.");
  assert.equal(captureCopyOf("disabled"), "La captura de webs está desactivada (JAV_WEB_IMPORT=0).");
  assert.equal(CAPTURE_CRASHED_MESSAGE, "El navegador de captura se cerró de forma inesperada.");
  assert.equal(CAPTURE_CLOSED_MESSAGE, "El navegador se cerró");
  assert.equal(CAPTURE_REOPEN_LABEL, "Abrir de nuevo");
});

test("avisos de bloqueo y de captura: catálogos cerrados con texto", () => {
  assert.deepEqual(Object.keys(CAPTURE_BLOCK_MESSAGES).sort(), [...CAPTURE_BLOCK_KINDS].sort());
  assert.equal(CAPTURE_BLOCK_MESSAGES.jav, "Jav bloqueó una dirección: es la del propio Jav Design.");
  assert.equal(CAPTURE_BLOCK_MESSAGES.other, "Jav bloqueó una dirección no permitida.");
  assert.ok(Object.isFrozen(CAPTURE_WARNING_CODES) && Object.isFrozen(CAPTURE_WARNINGS));
  assert.equal(new Set(CAPTURE_WARNING_CODES).size, CAPTURE_WARNING_CODES.length);
  assert.deepEqual(Object.keys(CAPTURE_WARNINGS).sort(), [...CAPTURE_WARNING_CODES].sort());
  assert.equal(CAPTURE_WARNINGS.lazyForced, "Se cargaron las imágenes diferidas de la página para capturarla entera.");
  assert.equal(CAPTURE_WARNINGS.imageTooLarge, "Algunas imágenes eran demasiado grandes y quedaron como marcadores.");
  for (const [k, v] of [...Object.entries(CAPTURE_BLOCK_MESSAGES), ...Object.entries(CAPTURE_WARNINGS)]) assertCopy(v, k);
  assertCopy(CAPTURE_CRASHED_MESSAGE, "crashed");
});
