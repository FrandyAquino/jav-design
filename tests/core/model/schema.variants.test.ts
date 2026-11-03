import assert from "node:assert/strict";
import { test } from "node:test";
import { JavValidationError, parseNodeInput, parseUpdateProps } from "../../../src/core/model/schema.ts";

const frame = (props: Record<string, unknown>) => ({ type: "frame", id: "f", ...props });
const ok = (props: Record<string, unknown>) => assert.doesNotThrow(() => parseNodeInput(frame(props)));
const bad = (props: Record<string, unknown>, pattern?: RegExp) =>
  assert.throws(() => parseNodeInput(frame(props)), (err: unknown) => err instanceof JavValidationError && (!pattern || pattern.test(err.message)));

const axis = (id: string, values: string[] = ["a"]) => ({ id, name: id, values });

test("variantSet: forma válida, ids inválidos y reservados, repetidos y topes", () => {
  ok({ variantSet: { axes: [axis("size", ["sm", "md"]), axis("state", ["normal"])] } });
  bad({ variantSet: { axes: [] } }, /entre 1 y 4 ejes/);
  bad({ variantSet: { axes: [axis("a"), axis("b"), axis("c"), axis("d"), axis("e")] } }, /entre 1 y 4 ejes/);
  ok({ variantSet: { axes: [axis("a", Array.from({ length: 16 }, (_, i) => `v${i}`))] } });
  bad({ variantSet: { axes: [axis("a", Array.from({ length: 17 }, (_, i) => `v${i}`))] } }, /entre 1 y 16 valores/);
  bad({ variantSet: { axes: [axis("Size")] } }, /camelCase/);
  bad({ variantSet: { axes: [axis("size-x")] } }, /camelCase/);
  bad({ variantSet: { axes: [axis("class")] } }, /reservado/);
  bad({ variantSet: { axes: [axis("size"), axis("size")] } }, /"size" está repetido/);
  bad({ variantSet: { axes: [axis("size", ["sm", "sm"])] } }, /"sm" está repetido en "size"/);
  bad({ variantSet: { axes: [axis("size", ["x".repeat(41)])] } }, /de 1 a 40 caracteres/);
  bad({ variantSet: { axes: [axis("size", ["a\nb"])] } }, /en una línea/);
  bad({ variantSet: { axes: [{ ...axis("size"), name: " " }] } }, /nombre del eje/);
  bad({ variantSet: { axes: [axis("size")], extra: 1 } });
});

test("variant: registro de ejes, __proto__ y valores", () => {
  ok({ reusable: true, variant: { size: "sm", state: "hover" } });
  bad({ variant: JSON.parse('{"__proto__": "x"}') }, /clave reservada/);
  bad({ variant: { constructor: "x" } });
  bad({ variant: { size: "" } });
  bad({ variant: { size: 1 } });
  bad({ variant: { a: "1", b: "1", c: "1", d: "1", e: "1" } }, /máximo 4 ejes/);
});

test("componentProps: uniones por tipo, topes y preferidos", () => {
  ok({
    reusable: true,
    componentProps: [
      { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
      { id: "showIcon", name: "Icono", type: "boolean", default: true },
      { id: "icon", name: "Icono", type: "swap", default: "ico-arrow", preferred: ["ico-heart"] },
    ],
  });
  bad({ componentProps: [{ id: "x", name: "X", type: "number", default: 1 }], }, /boolean, text o swap/);
  bad({ componentProps: [{ id: "x", name: "X", type: "boolean", default: "true" }] });
  bad({ componentProps: [{ id: "x", name: "X", type: "boolean", default: true, preferred: [] }] });
  bad({ componentProps: [{ id: "key", name: "X", type: "boolean", default: true }] }, /reservado/);
  bad({ componentProps: [{ id: "x", name: "X", type: "text", default: "a".repeat(2001) }] }, /2000/);
  ok({ componentProps: [{ id: "x", name: "X", type: "text", default: "a".repeat(2000) }] });
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, type: "boolean", default: true }));
  ok({ componentProps: many(24) });
  bad({ componentProps: many(25) }, /máximo 24 propiedades/);
  const pref = (n: number) => Array.from({ length: n }, (_, i) => `c${i}`);
  ok({ componentProps: [{ id: "s", name: "S", type: "swap", default: "c", preferred: pref(8) }] });
  bad({ componentProps: [{ id: "s", name: "S", type: "swap", default: "c", preferred: pref(9) }] }, /máximo 8 preferidos/);
  bad({ componentProps: [{ id: "s", name: "S", type: "swap", default: "c", preferred: ["a", "a"] }] }, /repetidos/);
  bad({ componentProps: [{ id: "s", name: "S", type: "swap", default: "__proto__" }] });
});

test("bind: objeto estricto con ids", () => {
  ok({ bind: { visible: "showIcon" } });
  bad({ bind: { visible: "Show" } }, /camelCase/);
  bad({ bind: { color: "x" } });
});

test("propValues: registro con __proto__ rechazado, tipos y 2000 caracteres", () => {
  const inst = (propValues: unknown) => () => parseNodeInput({ type: "instance", id: "i", ref: "c", propValues });
  assert.doesNotThrow(inst({ label: "Pagar", showIcon: false, icon: "ico-heart" }));
  assert.throws(inst(JSON.parse('{"__proto__": true}')), /clave reservada/);
  assert.throws(inst({ prototype: true }));
  assert.throws(inst({ label: 1 }));
  assert.throws(inst({ label: "a".repeat(2001) }), /2000/);
  assert.doesNotThrow(inst({ label: "a".repeat(2000) }));
});

test("ninguna de las cinco claves entra en overrides", () => {
  for (const key of ["variantSet", "variant", "componentProps", "bind", "propValues"]) {
    assert.throws(
      () => parseNodeInput({ type: "instance", id: "i", ref: "c", overrides: { hijo: { [key]: {} } } }),
      JavValidationError,
      key,
    );
    assert.throws(() => parseUpdateProps({ overrides: { hijo: { [key]: {} } } }), JavValidationError, key);
  }
  // Y en un update directo valen (con null para borrar).
  assert.doesNotThrow(() => parseUpdateProps({ propValues: { label: "x" }, bind: null, variant: null }));
});
