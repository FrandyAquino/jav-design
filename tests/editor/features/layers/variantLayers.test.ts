import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { bindMark, childPropNames, isSetRow, variantChips } from "../../../../src/editor/features/layers/variantLayers.ts";

/** Conjunto «Botón» (Tamaño, Estado) con tres variantes, un hijo que no es componente y propiedades. */
function set(): JavNode {
  return {
    id: "set",
    type: "frame",
    name: "Botón",
    variantSet: {
      axes: [
        { id: "size", name: "Tamaño", values: ["sm", "md"] },
        { id: "state", name: "Estado", values: ["normal", "hover"] },
      ],
    },
    componentProps: [
      { id: "label", name: "Etiqueta", type: "text", default: "Comprar" },
      { id: "showIcon", name: "Icono", type: "boolean", default: true },
    ],
    children: [
      { id: "v1", type: "frame", name: "sm normal", reusable: true, variant: { size: "sm", state: "normal" }, children: [{ id: "v1-l", type: "text", text: "Comprar", bind: { text: "label" } }] },
      { id: "v2", type: "frame", name: "sm hover", reusable: true, variant: { size: "sm", state: "hover" } },
      { id: "v3", type: "frame", name: "solo tamaño", reusable: true, variant: { size: "md" } },
      { id: "loose", type: "rect", name: "Suelto" },
      { id: "nov", type: "frame", name: "Sin variant", reusable: true },
    ],
  } as JavNode;
}

test("isSetRow: solo un frame con variantSet que no es componente", () => {
  assert.equal(isSetRow(set()), true);
  assert.equal(isSetRow({ id: "c", type: "frame", reusable: true, variantSet: { axes: [] } } as JavNode), false);
  assert.equal(isSetRow({ id: "f", type: "frame" } as JavNode), false);
  assert.equal(isSetRow({ id: "r", type: "rect", variantSet: { axes: [] } } as unknown as JavNode), false);
});

test("variantChips: valores en orden de ejes, tip con nombres y nombre accesible", () => {
  const chips = variantChips(set())!;
  assert.deepEqual(chips.get("v2"), { chip: "sm · hover", tip: "Tamaño: sm · Estado: hover", suffix: ", variante sm, hover" });
  assert.equal(chips.get("v1")!.chip, "sm · normal");
  // Un eje sin valor se salta (documento a medias): el chip no inventa nada.
  assert.deepEqual(chips.get("v3"), { chip: "md", tip: "Tamaño: md", suffix: ", variante md" });
  assert.equal(chips.has("loose"), false);
  assert.equal(chips.has("nov"), false);
  assert.equal(variantChips({ id: "f", type: "frame", children: [] } as JavNode), null);
});

test("variantChips: eje sin nombre usa su id; claves heredadas no cuentan", () => {
  const s = set();
  (s.variantSet!.axes[0] as { name: string }).name = "";
  const proto = Object.create({ state: "hover" }) as Record<string, string>;
  proto.size = "sm";
  s.children![1]!.variant = proto;
  assert.deepEqual(variantChips(s)!.get("v2"), { chip: "sm", tip: "size: sm", suffix: ", variante sm" });
});

test("childPropNames: el conjunto da sus nombres a sus variantes; un componente suelto los suyos; una instancia corta", () => {
  const s = set();
  const fromSet = childPropNames(s, false, null)!;
  assert.equal(fromSet.get("label"), "Etiqueta");
  const variant = s.children![0]!;
  assert.equal(childPropNames(variant, true, fromSet), fromSet);
  const loose = { id: "c", type: "frame", reusable: true, componentProps: [{ id: "x", name: "Equis", type: "boolean", default: true }] } as JavNode;
  assert.equal(childPropNames(loose, false, fromSet)!.get("x"), "Equis");
  assert.equal(childPropNames(loose, false, fromSet)!.has("label"), false);
  assert.equal(childPropNames({ id: "f", type: "frame" } as JavNode, false, fromSet), fromSet);
  assert.equal(childPropNames({ id: "i", type: "instance", ref: "c" } as JavNode, false, fromSet), null);
});

test("bindMark: tip y nombre accesible con el nombre de la propiedad", () => {
  const names = new Map([
    ["label", "Etiqueta"],
    ["showIcon", "Icono"],
  ]);
  assert.deepEqual(bindMark({ id: "t", type: "text", bind: { text: "label" } } as JavNode, names), { tip: "Vinculada a «Etiqueta»", suffix: ", vinculada a Etiqueta" });
  assert.deepEqual(bindMark({ id: "i", type: "instance", bind: { visible: "showIcon", ref: "icon" } } as JavNode, names), {
    tip: "Vinculada a «Icono» y «icon»",
    suffix: ", vinculada a Icono y icon",
  });
  // Dos campos a la misma propiedad: un nombre.
  assert.equal(bindMark({ id: "t", type: "text", bind: { text: "label", visible: "label" } } as JavNode, names)!.tip, "Vinculada a «Etiqueta»");
  assert.equal(bindMark({ id: "t", type: "text" } as JavNode, names), null);
  assert.equal(bindMark({ id: "t", type: "text", bind: {} } as JavNode, names), null);
  assert.equal(bindMark({ id: "t", type: "text", bind: { text: "label" } } as JavNode, null)!.suffix, ", vinculada a label");
});
