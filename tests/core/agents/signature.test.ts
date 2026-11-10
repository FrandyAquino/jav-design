import assert from "node:assert/strict";
import { test } from "node:test";
import { anyForm, EXTERNAL_SIGNATURE, firstForm, isChatCaller, signatureForms, signatureOf } from "../../../src/core/agents/signature.ts";

test("signatureForms: tal cual, NFC y sin controles/formato", () => {
  const forms = signatureForms("Lía​ · Dis");
  assert.ok(forms.includes("Lía · Dis"));
  assert.ok(forms.includes("Lía​ · Dis"));
});

test("signatureOf: texto no vacío o la firma de un agente externo", () => {
  assert.equal(signatureOf({ agent: "Nova · Diseñador" }), "Nova · Diseñador");
  for (const agent of [undefined, "", 42, null]) assert.equal(signatureOf({ agent }), EXTERNAL_SIGNATURE);
});

test("anyForm y firstForm preguntan por cada forma de la firma", () => {
  const nova = (a: string) => a === "Nova · Diseñador";
  assert.equal(anyForm("No\u200Bva · Diseñador", nova), true);
  assert.equal(anyForm("Lumen · Diseñador", nova), false);
  assert.equal(firstForm("No\u200Bva · Diseñador", (a) => (nova(a) ? "z1" : null)), "z1");
  assert.equal(firstForm("Lumen · Diseñador", () => undefined), null);
});

test("isChatCaller: chat: true o una firma del chat en cualquiera de sus formas", () => {
  const chat = (a: string) => a === "Lía · Diseñador";
  assert.equal(isChatCaller({ chat: true }), true);
  assert.equal(isChatCaller({ agent: "Li\u0301a · Diseñador" }, chat), true);
  assert.equal(isChatCaller({ agent: "Lía · Diseñador" }), false, "sin isChatAgent solo cuenta chat: true");
  assert.equal(isChatCaller({ agent: "Otro", chat: "true" }, chat), false);
});
