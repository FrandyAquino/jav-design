import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { selectionDetails, tokensSummary, TOKEN_SUMMARY_LIMITS } from "../../../src/server/api/agentSummaries.ts";
import { captureLayoutText } from "../../../src/server/api/captureLayoutText.ts";
import { AGENT_CAPTURE_LIMITS } from "../../../src/core/agents/toolLimits.ts";

test("tokensSummary: agrupa por prefijo, excluye brand.guide.*, recorta valores y omite data:", () => {
  const doc = blankDocument("Prueba");
  doc.variables = {
    "style.color.primary": { type: "color", value: "#0055ff", axis: "mode", values: { dark: "#88aaff" } },
    "style.radius.md": { type: "number", value: 8 },
    "jav.ink": { type: "color", value: "#111111" },
    "brand.guide.part0": { type: "string", value: "secreto de la guía" },
    "long": { type: "string", value: "x".repeat(500) },
    "img": { type: "string", value: "data:image/png;base64,AAAA" },
  };
  const s = tokensSummary(doc);
  assert.equal(s.total, 5);
  assert.equal(s.truncated, false);
  assert.deepEqual(Object.keys(s.groups)[0], "style");
  assert.deepEqual(s.groups.style.map((t) => t.name), ["style.color.primary", "style.radius.md"]);
  assert.equal(s.groups.style[0].themed, true);
  assert.equal(JSON.stringify(s).includes("brand.guide"), false);
  assert.equal(JSON.stringify(s).includes("base64"), false);
  const long = Object.values(s.groups).flat().find((t) => t.name === "long")!;
  assert.ok(String(long.value).length <= TOKEN_SUMMARY_LIMITS.valueChars);
  assert.ok(s.systems.some((x) => x.includes("style.*")));
});

test("tokensSummary: tope de 60 repartido entre prefijos", () => {
  const doc = blankDocument("Prueba");
  doc.variables = {};
  for (let i = 0; i < 100; i++) doc.variables[`a.t${String(i).padStart(3, "0")}`] = { type: "number", value: i };
  for (let i = 0; i < 5; i++) doc.variables[`b.t${i}`] = { type: "number", value: i };
  const s = tokensSummary(doc);
  assert.equal(s.shown, TOKEN_SUMMARY_LIMITS.tokens);
  assert.equal(s.truncated, true);
  assert.equal(s.groups.b.length, 5);
  assert.deepEqual(s.prefixes, { a: 100, b: 5 });
});

test("selectionDetails: tipo, nombre y tamaño; ignora ids que no existen; tope 20", () => {
  const doc = blankDocument("Prueba");
  doc.pages[0].children = Array.from({ length: 30 }, (_, i) => ({ id: `n${i}`, type: "frame" as const, name: `Caja\n${i}`, width: 10, height: 20 }));
  const d = selectionDetails(doc, ["missing", "__proto__", ...doc.pages[0].children.map((n) => n.id)]);
  assert.equal(d.length, 20);
  assert.deepEqual(d[0], { id: "n0", type: "frame", name: "Caja 0", width: 10, height: 20 });
});

test("captureLayoutText: acotado en caracteres e indica cuántas quedan", () => {
  const layers = Array.from({ length: 40 }, (_, i) => ({ id: `capa-${i}`, name: "N".repeat(60), type: "frame", x: i, y: i, width: 10, height: 10, flags: ["clipped"] }));
  const text = captureLayoutText(layers);
  assert.ok(text.length <= AGENT_CAPTURE_LIMITS.layoutChars);
  assert.match(text, /… y \d+ más/);
  assert.match(text, /capa-0 «N+» frame 0,0 10×10 \[clipped\]/);
  assert.equal(captureLayoutText([]), "");
});

test("tokensSummary: prefijos hostiles (__proto__, toString) no rompen ni contaminan; nombres y prefijos acotados", () => {
  const doc = blankDocument("Prueba");
  doc.variables = {
    "__proto__-a": { type: "number", value: 1 },
    "toString-a": { type: "number", value: 2 },
    "toString-b": { type: "number", value: 2 },
    "__proto__-b": { type: "number", value: 1 },
    "constructor.x": { type: "number", value: 3 },
    [`n${"x".repeat(200)}.y`]: { type: "number", value: 4 },
  };
  for (let i = 0; i < 50; i++) doc.variables[`p${i}-t`] = { type: "number", value: i };
  const s = tokensSummary(doc);
  assert.equal(Object.getPrototypeOf(s.groups), Object.prototype);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.ok(Object.keys(s.prefixes).length <= TOKEN_SUMMARY_LIMITS.prefixes);
  assert.equal(s.prefixesOmitted, 54 - TOKEN_SUMMARY_LIMITS.prefixes);
  assert.equal(Object.hasOwn(s.prefixes, "__proto__"), true);
  assert.equal(s.groups["__proto__"]?.[0]?.name, "__proto__-a");
  assert.equal(s.groups["toString"]?.[0]?.value, 2);
  for (const entry of Object.values(s.groups).flat()) assert.ok(entry.name.length <= TOKEN_SUMMARY_LIMITS.nameChars);
  for (const key of Object.keys(s.prefixes)) assert.ok(key.length <= TOKEN_SUMMARY_LIMITS.nameChars);
  assert.doesNotThrow(() => JSON.stringify(s));
});

test("selectionDetails: no recorre más de selectionScan entradas", () => {
  const doc = blankDocument("Prueba");
  doc.pages[0].children = [{ id: "real", type: "frame", width: 1, height: 1 }];
  const ids = [...Array.from({ length: TOKEN_SUMMARY_LIMITS.selectionScan }, (_, i) => `missing-${i}`), "real"];
  assert.deepEqual(selectionDetails(doc, ids), []);
});

test("tokensSummary: los tokens de Jav no se confunden con el kit Referencias, que los amplía", () => {
  const doc = blankDocument("Prueba");
  const systems = tokensSummary(doc).systems;
  assert.ok(!systems.some((x) => x.includes("referencias")), JSON.stringify(systems));
  doc.variables["ref.positive"] = { type: "color", value: "#0a7a3d" };
  doc.variables["ref.negative"] = { type: "color", value: "#b42318" };
  assert.ok(tokensSummary(doc).systems.some((x) => x.includes("referencias")), "con sus tokens propios sí se detecta");
});
