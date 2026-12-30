import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SYSTEM_FONT_STACK, systemFontRule } from '../../../../src/editor/features/responsive/systemFonts.ts';

test('la regla solo alcanza a la copia del escenario y usa familias genéricas sin comillas', () => {
  const rule = systemFontRule('jav-compare-7');
  assert.match(rule, /^\[data-jav-stage\] \[data-jav-id="jav-compare-7"\], /);
  for (const part of ['*,', '*::before,', '*::after {']) assert.ok(rule.includes(`[data-jav-id="jav-compare-7"] ${part}`));
  assert.ok(rule.endsWith(`{ font-family: ${SYSTEM_FONT_STACK} !important; }`));
  // Genéricas sin comillas: un `@font-face` web nunca coincide con ellas.
  assert.equal(SYSTEM_FONT_STACK, 'system-ui, sans-serif');
  assert.doesNotMatch(SYSTEM_FONT_STACK, /["']/);
});
