import assert from "node:assert/strict";
import { test } from "node:test";
import { CAPTURE_ERROR_CODES, CAPTURE_REGIONS, type CaptureStep as CoreStep } from "../../../src/core/editorProtocol.ts";
import { captureCopyOf } from "../../../src/core/web/captureCopy.ts";
import {
  CaptureError,
  type CaptureStep,
  NOT_OWNER_MESSAGE,
  type V2FallbackReason,
  V2_FALLBACK_REASONS,
  captureErrorMessage,
  liveErrorOf,
} from "../../../src/server/web/captureSource.ts";
import { CHROME_MISSING_MESSAGE } from "../../../src/server/web/chrome.ts";

// El paso del servidor es el mismo tipo que el del núcleo (en los dos sentidos).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameStep: Same<CaptureStep, CoreStep> = true;

test("CaptureStep del servidor = el del núcleo", () => {
  assert.equal(sameStep, true);
});

test("liveErrorOf cubre los 11 motivos con la tabla de la spec", () => {
  assert.equal(V2_FALLBACK_REASONS.length, 11);
  const want: Record<V2FallbackReason, { viewport: string; page: string; element: string }> = {
    tooManyElements: { viewport: "tooComplex", page: "pageTooBig", element: "tooComplex" },
    tooBig: { viewport: "tooComplex", page: "tooComplex", element: "tooComplex" },
    workerMemory: { viewport: "tooComplex", page: "tooComplex", element: "tooComplex" },
    workerTimeout: { viewport: "tooComplex", page: "tooComplex", element: "tooComplex" },
    cdpError: { viewport: "convert", page: "convert", element: "convert" },
    contract: { viewport: "convert", page: "convert", element: "convert" },
    treeInvalid: { viewport: "convert", page: "convert", element: "convert" },
    workerUnavailable: { viewport: "convert", page: "convert", element: "convert" },
    selectorMap: { viewport: "convert", page: "convert", element: "convert" },
    disabled: { viewport: "convert", page: "convert", element: "convert" },
    preferV1: { viewport: "convert", page: "convert", element: "convert" },
  };
  assert.deepEqual(Object.keys(want).sort(), [...V2_FALLBACK_REASONS].sort());
  for (const reason of V2_FALLBACK_REASONS) {
    for (const region of CAPTURE_REGIONS) {
      const code = liveErrorOf(reason, region);
      assert.equal(code, want[reason][region], `${reason}/${region}`);
      assert.ok((CAPTURE_ERROR_CODES as readonly string[]).includes(code));
    }
  }
});

test("captureErrorMessage: chromeMissing del servidor, notOwner sin texto, el resto de captureCopy", () => {
  for (const code of CAPTURE_ERROR_CODES) {
    const text = captureErrorMessage(code);
    if (code === "notOwner") assert.equal(text, null);
    else if (code === "chromeMissing") assert.equal(text, CHROME_MISSING_MESSAGE);
    else assert.equal(text, captureCopyOf(code));
  }
});

test("CaptureError: el mensaje es siempre el texto fijo del código", () => {
  const e = new CaptureError("busy");
  assert.ok(e instanceof Error);
  assert.equal(e.code, "busy");
  assert.equal(e.name, "CaptureError");
  assert.equal(e.message, captureCopyOf("busy"));
  assert.equal(new CaptureError("chromeMissing").message, CHROME_MISSING_MESSAGE);
  // notOwner no se enseña en la barra, pero su `message` es un texto neutro fijo, nunca el código crudo.
  assert.equal(captureErrorMessage("notOwner"), null);
  assert.equal(new CaptureError("notOwner").message, NOT_OWNER_MESSAGE);
  assert.notEqual(new CaptureError("notOwner").message, "notOwner");
  // Ningún código deja su identificador crudo como mensaje.
  for (const code of CAPTURE_ERROR_CODES) assert.notEqual(new CaptureError(code).message, code, code);
});
