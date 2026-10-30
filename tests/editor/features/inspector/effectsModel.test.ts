import assert from "node:assert/strict";
import { test } from "node:test";
import type { Shadow } from "../../../../src/core/model/types.ts";
import {
  DEFAULT_SHADOW,
  EFFECT_REASONS,
  addEffect,
  addEffectBlocker,
  changeEffectType,
  clampBlur,
  effectRows,
  effectTypeBlocker,
  moveShadow,
  removeEffect,
  setShadow,
  toggleShadow,
} from "../../../../src/editor/features/inspector/effectsModel.ts";

const s1: Shadow = { x: 0, y: 1, blur: 2, color: "#000" };
const s2: Shadow = { x: 0, y: 12, blur: 32, spread: -8, color: "#111", inset: true };

test("effectRows: sombras en orden, luego desenfoque de capa y de fondo", () => {
  assert.deepEqual(effectRows({}), []);
  assert.deepEqual(
    effectRows({ shadow: [s1, s2], blur: 8, backdropBlur: "$blur.md" }).map((r) => [r.type, r.shadowIndex]),
    [
      ["shadow", 0],
      ["inner", 1],
      ["blur", undefined],
      ["backdrop", undefined],
    ],
  );
  assert.deepEqual(effectRows({ shadow: s1 }).map((r) => r.type), ["shadow"], "forma simple");
});

test("addEffect: sombra arriba; con 8 sombras, el desenfoque que falte; lleno → bloqueado", () => {
  assert.deepEqual(addEffect({}), { shadow: DEFAULT_SHADOW });
  assert.deepEqual(addEffect({ shadow: s1 }), { shadow: [DEFAULT_SHADOW, s1] });
  const eight = Array.from({ length: 8 }, () => s1);
  assert.deepEqual(addEffect({ shadow: eight }), { blur: 8 });
  assert.deepEqual(addEffect({ shadow: eight, blur: 4 }), { backdropBlur: 16 });
  assert.equal(addEffect({ shadow: eight, blur: 4, backdropBlur: 16 }), null);
  assert.equal(addEffectBlocker({ shadow: eight, blur: 4, backdropBlur: 16 }), "No caben más efectos");
  assert.equal(addEffectBlocker({ shadow: eight, blur: 4 }), null);
});

test("changeEffectType: sombra ↔ interior, sombra ↔ desenfoque, capa ↔ fondo", () => {
  const node = { shadow: [s1, s2] };
  const [r0, r1] = effectRows(node);
  assert.deepEqual(changeEffectType(node, r0!, "inner"), { shadow: [{ ...s1, inset: true }, s2] });
  assert.deepEqual(changeEffectType(node, r1!, "shadow"), { shadow: [s1, { x: 0, y: 12, blur: 32, spread: -8, color: "#111" }] });
  assert.deepEqual(changeEffectType(node, r0!, "blur"), { shadow: s2, blur: 8 });
  assert.deepEqual(changeEffectType({ shadow: s1 }, effectRows({ shadow: s1 })[0]!, "backdrop"), { shadow: null, backdropBlur: 16 });

  const blurred = { shadow: s1, blur: 12 };
  const blurRow = effectRows(blurred)[1]!;
  assert.deepEqual(changeEffectType(blurred, blurRow, "shadow"), { blur: null, shadow: [s1, DEFAULT_SHADOW] });
  assert.deepEqual(changeEffectType(blurred, blurRow, "inner"), { blur: null, shadow: [s1, { ...DEFAULT_SHADOW, inset: true }] });
  assert.deepEqual(changeEffectType(blurred, blurRow, "backdrop"), { blur: null, backdropBlur: 12 }, "conserva el radio");
  assert.equal(changeEffectType(blurred, blurRow, "blur"), null);
});

test("effectTypeBlocker: desenfoques ya presentes y tope de sombras", () => {
  const node = { shadow: s1, blur: 8, backdropBlur: 16 };
  const [shadowRow, blurRow, backdropRow] = effectRows(node);
  assert.equal(effectTypeBlocker(node, shadowRow!, "blur"), "Ya hay un desenfoque de capa");
  assert.equal(effectTypeBlocker(node, shadowRow!, "backdrop"), "Ya hay un desenfoque de fondo");
  assert.equal(effectTypeBlocker(node, blurRow!, "blur"), null, "su propio tipo no se bloquea");
  assert.equal(effectTypeBlocker(node, backdropRow!, "blur"), EFFECT_REASONS.blurTaken);
  assert.equal(changeEffectType(node, shadowRow!, "blur"), null);
  const full = { shadow: Array.from({ length: 8 }, () => s1), blur: 8 };
  assert.equal(effectTypeBlocker(full, effectRows(full)[8]!, "shadow"), "Máximo 8 sombras");
});

test("quitar, ojo, campos y reordenar sombras", () => {
  const node = { shadow: [s1, s2], blur: 8, backdropBlur: 16 };
  const rows = effectRows(node);
  assert.deepEqual(removeEffect(node, rows[0]!), { shadow: s2 });
  assert.deepEqual(removeEffect(node, rows[2]!), { blur: null });
  assert.deepEqual(removeEffect(node, rows[3]!), { backdropBlur: null });
  assert.deepEqual(removeEffect({ shadow: s1 }, effectRows({ shadow: s1 })[0]!), { shadow: null });

  assert.deepEqual(toggleShadow({ shadow: s1 }, 0), { shadow: { ...s1, visible: false } });
  assert.deepEqual(toggleShadow({ shadow: { ...s1, visible: false } }, 0), { shadow: s1 });

  assert.deepEqual(setShadow({ shadow: s1 }, 0, { x: 4 }), { shadow: { ...s1, x: 4 } });
  assert.deepEqual(setShadow({ shadow: s1 }, 0, { spread: -6, blur: -3 }), { shadow: { ...s1, spread: -6, blur: 0 } });
  assert.deepEqual(setShadow({ shadow: s1 }, 0, { color: "$jav.ink" }), { shadow: { ...s1, color: "$jav.ink" } });
  assert.deepEqual(setShadow({ shadow: s1 }, 0, { x: Number.NaN }), { shadow: s1 });

  assert.deepEqual(moveShadow(node, 0, 1), { shadow: [s2, s1] });
  assert.deepEqual(moveShadow(node, 1, 1), { shadow: [s1, s2] });
});

test("clampBlur: 0–250 y $variable tal cual", () => {
  assert.equal(clampBlur(300), 250);
  assert.equal(clampBlur(-4), 0);
  assert.equal(clampBlur(24), 24);
  assert.equal(clampBlur("$blur.md"), "$blur.md");
});
