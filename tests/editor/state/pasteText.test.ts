import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPastedText, MAX_PASTED_TEXT } from "../../../src/editor/state/pasteText.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { cssHex, inkOver } from "../../../src/editor/state/readableInk.ts";

test("el texto pegado se limpia sin perder saltos ni tabuladores", () => {
  assert.equal(cleanPastedText("\r\nHola\r\n\tequipo\u0000 \n"), "Hola\n\tequipo");
  assert.equal(cleanPastedText("  \n "), "");
  assert.equal(cleanPastedText("x".repeat(MAX_PASTED_TEXT + 5)).length, MAX_PASTED_TEXT);
});

test("la tinta mira el fondo calculado y no adivina sobre transparente", () => {
  assert.equal(cssHex("rgb(20, 20, 24)"), "#141418");
  assert.equal(cssHex("rgba(0, 0, 0, 0)"), null);
  assert.equal(cssHex("oklch(0.2 0 0)"), null);
  // Negro al 50 % sobre blanco se ve gris: ahí se lee mejor la tinta oscura.
  assert.equal(cssHex("rgba(0, 0, 0, 0.5)", "rgba(0, 0, 0, 0)", "rgb(255, 255, 255)"), "#808080");
  assert.equal(cssHex("rgba(0, 0, 0, 0.5)"), null);
});

test("la tinta del documento solo vale si contrasta en el tema del destino", () => {
  const doc = blankDocument("Tinta");
  doc.variables = { "jav.ink": { type: "color", value: "#14131A", axis: "modo", values: { oscuro: "#F4F3EF" } } };
  doc.themes = [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }];
  doc.pages[0]!.children = [{ id: "c", type: "frame" }, { id: "o", type: "frame", theme: { modo: "oscuro" } }];
  assert.equal(inkOver(doc, "c", "#ffffff"), "$jav.ink");
  assert.equal(inkOver(doc, "o", "#ffffff"), "#14131A", "tinta clara sobre blanco no se lee");
  assert.equal(inkOver(doc, "o", "#101010"), "$jav.ink");
  assert.equal(inkOver(doc, "c", "#101010"), "#FFFFFF");
  doc.variables["jav.ink"] = { type: "color", value: "#808080" };
  assert.equal(inkOver(doc, "c", "#808080"), "#14131A", "una tinta igual al fondo no vale");
});
