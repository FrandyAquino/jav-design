import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { CAPTURE_TOKEN_CHARS, captureTokenMessage, isCaptureToken, shellPathMessage } from "../../src/server/desktopIpc.ts";

// Spec 066 · F4-T4: el token del puente de captura llega por el canal IPC de `spawn` con forma exacta.

test("captureTokenMessage: solo `{type: \"jav:captureToken\", token}` con 32 bytes en base64url (43 caracteres)", () => {
  const token = randomBytes(32).toString("base64url");
  assert.equal(token.length, CAPTURE_TOKEN_CHARS);
  assert.equal(captureTokenMessage({ type: "jav:captureToken", token }), token);
  assert.equal(isCaptureToken(token), true);
  const bad: unknown[] = [
    null,
    token,
    { type: "jav:captureToken" },
    { type: "jav:path", token },
    { type: "jav:captureToken", token, extra: 1 },
    { type: "jav:captureToken", token: token.slice(0, 42) },
    { type: "jav:captureToken", token: `${token}A` },
    { type: "jav:captureToken", token: randomBytes(32).toString("base64") },
    { type: "jav:captureToken", token: `${token.slice(0, 42)}=` },
    { type: "jav:captureToken", token: `${token.slice(0, 42)}\n` },
    { type: "jav:captureToken", token: 42 },
    [{ type: "jav:captureToken", token }],
  ];
  for (const m of bad) assert.equal(captureTokenMessage(m), null, JSON.stringify(m));
  // Último carácter no canónico (bits sobrantes): no es la codificación de 32 bytes.
  const last = token.at(-1)!;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
  const twin = alphabet[(alphabet.indexOf(last) ^ 1) & 63]!;
  assert.equal(isCaptureToken(token.slice(0, 42) + twin), false);
});

test("los dos mensajes IPC no se confunden", () => {
  const token = randomBytes(32).toString("base64url");
  assert.equal(shellPathMessage({ type: "jav:captureToken", token }), null);
  assert.equal(captureTokenMessage({ type: "jav:path", path: "/usr/bin" }), null);
});
