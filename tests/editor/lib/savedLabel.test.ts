import assert from "node:assert/strict";
import { test } from "node:test";
import { SAVED_RECENT_MS, savedLabel } from "../../../src/editor/lib/savedLabel.ts";

const at = Date.parse("2026-12-16T12:00:00.000Z");
const iso = new Date(at).toISOString();

test("sin fecha válida no hay etiqueta", () => {
  assert.equal(savedLabel(undefined, at), null);
  assert.equal(savedLabel("no es fecha", at), null);
});

test("recién guardado: «hace un momento» hasta 45 s, también con el reloj del cliente por detrás", () => {
  assert.deepEqual(savedLabel(iso, at - 3000), { text: "Guardado hace un momento", nextInMs: SAVED_RECENT_MS });
  assert.deepEqual(savedLabel(iso, at + 10_000), { text: "Guardado hace un momento", nextInMs: SAVED_RECENT_MS - 10_000 });
});

test("minutos redondeados y temporizador hasta el siguiente cambio de texto", () => {
  const label = savedLabel(iso, at + 50_000)!;
  assert.equal(label.text, "Guardado hace 1 min");
  assert.equal(label.nextInMs, 90_000 - 50_000);
  assert.equal(savedLabel(iso, at + 12 * 60_000)!.text, "Guardado hace 12 min");
});

test("horas y fecha fija pasado un día", () => {
  const hours = savedLabel(iso, at + 3 * 3_600_000 + 60_000)!;
  assert.equal(hours.text, "Guardado hace 3 h");
  assert.equal(hours.nextInMs, 3_600_000 - 60_000);
  const old = savedLabel(iso, at + 3 * 86_400_000)!;
  assert.match(old.text, /^Guardado el 16 dic/);
  assert.equal(old.nextInMs, null);
});
