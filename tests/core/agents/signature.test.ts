import assert from "node:assert/strict";
import { test } from "node:test";
import { EXTERNAL_SIGNATURE, signatureForms, signatureOf } from "../../../src/core/agents/signature.ts";

test("signatureForms: tal cual, NFC y sin controles/formato", () => {
  const forms = signatureForms("Lía​ · Dis");
  assert.ok(forms.includes("Lía · Dis"));
  assert.ok(forms.includes("Lía​ · Dis"));
});

test("signatureOf: texto no vacío o la firma de un agente externo", () => {
  assert.equal(signatureOf({ agent: "Nova · Diseñador" }), "Nova · Diseñador");
  for (const agent of [undefined, "", 42, null]) assert.equal(signatureOf({ agent }), EXTERNAL_SIGNATURE);
});
