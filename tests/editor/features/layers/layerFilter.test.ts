import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavNode } from "../../../../src/core/model/types.ts";
import { foldText } from "../../../../src/core/model/text.ts";
import {
  EMPTY_LAYER_QUERY,
  filterLayers,
  isLayerQueryActive,
  layerFilterStatus,
  layerKindOf,
  type LayerQuery,
} from "../../../../src/editor/features/layers/layerFilter.ts";
import { firstMatchRowId, isOpen, neighborFocus, pathTo, tabbableRowId, visibleRows } from "../../../../src/editor/features/layers/layerTreeModel.ts";

/**
 * Página: «Pantalla» (frame) › «Cabecera» (frame) › «Título Única» (texto) + «Logo» (icono oculto);
 * «Pantalla» › «Botón» (instancia) › «Etiqueta» (texto, contenido de slot); «Fondo» (rect bloqueado) en la raíz;
 * «Tarjeta» (componente) › «Cuerpo» (frame slot).
 */
function roots(): JavNode[] {
  return [
    {
      type: "frame",
      id: "screen",
      name: "Pantalla",
      children: [
        {
          type: "frame",
          id: "header",
          name: "Cabecera",
          children: [
            { type: "text", id: "title", name: "Título Única", text: "Hola" },
            { type: "icon", id: "logo", name: "Logo", icon: "star", visible: false },
          ],
        },
        { type: "instance", id: "btn", name: "Botón", ref: "card", children: [{ type: "text", id: "lbl", name: "Etiqueta", text: "OK", slotOf: "card-body" }] },
      ],
    },
    { type: "rect", id: "bg", name: "Fondo", locked: true },
    { type: "frame", id: "card", name: "Tarjeta", reusable: true, children: [{ type: "frame", id: "card-body", name: "Cuerpo", slot: {} }] },
  ] as JavNode[];
}

const q = (p: Partial<LayerQuery>): LayerQuery => ({ ...EMPTY_LAYER_QUERY, ...p });

test("normaliza sin mayúsculas, acentos ni espacios de los bordes", () => {
  assert.equal(foldText("  TÍTULO Única "), "titulo unica");
  assert.equal(foldText("Botón"), foldText("boton"));
  assert.equal(foldText("ñandú"), "nandu");
});

test("sin consulta activa no filtra", () => {
  assert.equal(isLayerQueryActive(EMPTY_LAYER_QUERY), false);
  assert.equal(isLayerQueryActive(q({ text: "   " })), false);
  assert.equal(filterLayers(roots(), q({ text: "  " })), null);
  assert.equal(isLayerQueryActive(q({ kind: "text" })), true);
  assert.equal(isLayerQueryActive(q({ state: "hidden" })), true);
});

test("busca por nombre sin mayúsculas ni acentos y conserva los ancestros como contexto", () => {
  const r = filterLayers(roots(), q({ text: "titulo unica" }))!;
  assert.deepEqual([...r.matches], ["title"]);
  assert.deepEqual([...r.keep].sort(), ["header", "screen", "title"]);
  assert.equal(r.matchCount, 1);
  assert.equal(r.total, 9);
});

test("varias coincidencias en ramas distintas y coincidencia en un ancestro", () => {
  const r = filterLayers(roots(), q({ text: "ta" }))!;
  // «Pantalla», «Etiqueta», «Tarjeta»: el padre que coincide también es coincidencia, no solo contexto.
  assert.deepEqual([...r.matches].sort(), ["card", "lbl", "screen"]);
  assert.ok(r.keep.has("btn"), "la instancia que contiene el slot es contexto");
  assert.ok(!r.keep.has("header"));
});

test("sin coincidencias: conjunto vacío con el total", () => {
  const r = filterLayers(roots(), q({ text: "zzz" }))!;
  assert.equal(r.matchCount, 0);
  assert.equal(r.keep.size, 0);
  assert.equal(r.total, 9);
});

test("filtro por tipo", () => {
  assert.equal(layerKindOf({ type: "frame", id: "a", reusable: true } as JavNode), "component");
  assert.equal(layerKindOf({ type: "instance", id: "a", ref: "x" } as JavNode), "component");
  assert.equal(layerKindOf({ type: "frame", id: "a", variantSet: { axes: [] } } as unknown as JavNode), "component");
  assert.equal(layerKindOf({ type: "path", id: "a" } as JavNode), "shape");
  assert.equal(layerKindOf({ type: "icon", id: "a" } as JavNode), "media");
  assert.equal(layerKindOf({ type: "group", id: "a" } as JavNode), "group");
  const texts = filterLayers(roots(), q({ kind: "text" }))!;
  assert.deepEqual([...texts.matches].sort(), ["lbl", "title"]);
  const comps = filterLayers(roots(), q({ kind: "component" }))!;
  assert.deepEqual([...comps.matches].sort(), ["btn", "card"]);
});

test("filtro por estado: solo la marca propia de la capa", () => {
  assert.deepEqual([...filterLayers(roots(), q({ state: "hidden" }))!.matches], ["logo"]);
  assert.deepEqual([...filterLayers(roots(), q({ state: "locked" }))!.matches], ["bg"]);
  const visible = filterLayers(roots(), q({ state: "visible" }))!;
  assert.ok(!visible.matches.has("logo"));
  assert.equal(visible.matchCount, 8);
  assert.equal(filterLayers(roots(), q({ state: "unlocked" }))!.matchCount, 8);
});

test("los criterios se combinan con Y", () => {
  const r = filterLayers(roots(), q({ text: "o", kind: "media", state: "hidden" }))!;
  assert.deepEqual([...r.matches], ["logo"]);
  assert.equal(filterLayers(roots(), q({ text: "titulo", state: "hidden" }))!.matchCount, 0);
});

test("filas visibles: con filtro solo coincidencias y ancestros, desplegados sin tocar el plegado manual", () => {
  const open: Record<string, boolean> = { screen: false, card: false };
  const before = { ...open };
  assert.deepEqual(visibleRows(roots(), open, null).map((x) => x.node.id), ["screen", "bg", "card"]);
  const r = filterLayers(roots(), q({ text: "etiqueta" }))!;
  const rows = visibleRows(roots(), open, r);
  assert.deepEqual(
    rows.map((x) => [x.node.id, x.depth, x.pos, x.size, x.expanded, x.match]),
    [
      ["screen", 0, 1, 1, true, false],
      ["btn", 1, 1, 1, true, false],
      ["lbl", 2, 1, 1, false, true],
    ],
  );
  assert.deepEqual(open, before, "filtrar no escribe el plegado");
  // Al limpiar vuelve el plegado de antes.
  assert.deepEqual(
    visibleRows(roots(), open, null).map((x) => x.node.id),
    ["screen", "bg", "card"],
  );
});

test("filas visibles sin filtro respetan plegado y posiciones reales", () => {
  const rows = visibleRows(roots(), { header: true, card: false }, null);
  assert.deepEqual(
    rows.map((x) => [x.node.id, x.depth, x.pos, x.size, x.expanded]),
    [
      ["screen", 0, 1, 3, true],
      ["header", 1, 1, 2, true],
      ["title", 2, 1, 2, false],
      ["logo", 2, 2, 2, false],
      ["btn", 1, 2, 2, false],
      ["bg", 0, 2, 3, false],
      ["card", 0, 3, 3, false],
    ],
  );
  assert.equal(isOpen({}, "x", 0), true);
  assert.equal(isOpen({}, "x", 1), false);
});

test("una coincidencia con hijos que no coinciden no los muestra", () => {
  const r = filterLayers(roots(), q({ text: "cabecera" }))!;
  const rows = visibleRows(roots(), {}, r);
  assert.deepEqual(rows.map((x) => x.node.id), ["screen", "header"]);
  assert.equal(rows[1]!.expanded, false);
  assert.equal(rows[1]!.hasChildren, false, "sin hijos visibles no ofrece desplegar");
});

test("pathTo devuelve los ancestros o null", () => {
  assert.deepEqual(pathTo(roots(), "lbl"), ["screen", "btn"]);
  assert.deepEqual(pathTo(roots(), "bg"), []);
  assert.equal(pathTo(roots(), "nope"), null);
});

test("fila tabbable: enfocada visible, si no la primera seleccionada visible, si no la primera; null sin filas", () => {
  const visible = ["screen", "header", "title"];
  assert.equal(tabbableRowId(visible, "header", ["title"]), "header");
  assert.equal(tabbableRowId(visible, "gone", ["bg", "title"]), "title");
  assert.equal(tabbableRowId(visible, null, []), "screen");
  assert.equal(tabbableRowId([], "header", ["header"]), null, "sin coincidencias no queda un id de foco inválido");
});

test("foco vecino cuando la fila enfocada deja de verse (borrada o fuera del filtro)", () => {
  const prev = ["screen", "header", "title", "logo"];
  assert.equal(neighborFocus(prev, ["screen", "header", "logo"], "title"), "logo");
  assert.equal(neighborFocus(prev, ["screen", "header"], "logo"), "header");
  assert.equal(neighborFocus(prev, [], "logo"), null);
  assert.equal(neighborFocus(prev, ["screen"], "nope"), null);
});

test("navegación por teclado: el orden de filas con filtro solo contiene filas visibles, ancestros antes que hijos", () => {
  const r = filterLayers(roots(), q({ kind: "text" }))!;
  const ids = visibleRows(roots(), {}, r).map((x) => x.node.id);
  assert.deepEqual(ids, ["screen", "header", "title", "btn", "lbl"]);
  for (const id of ids) assert.ok(r.keep.has(id));
});

test("contador y estado sin resultados", () => {
  assert.equal(layerFilterStatus(filterLayers(roots(), q({ text: "titulo" }))!), "1 de 9 capas");
  assert.equal(layerFilterStatus(filterLayers(roots(), q({ text: "zzz" }))!), "Sin coincidencias en 9 capas");
  assert.equal(layerFilterStatus(filterLayers([{ type: "rect", id: "a" } as JavNode], q({ text: "rect" }))!), "1 de 1 capa");
});

test("renombrar, ocultar o bloquear cambia el resultado (se deriva del árbol, sin caché)", () => {
  const tree = roots();
  assert.equal(filterLayers(tree, q({ text: "fondo nuevo" }))!.matchCount, 0);
  tree[1] = { ...tree[1]!, name: "Fondo nuevo" };
  assert.deepEqual([...filterLayers(tree, q({ text: "fondo nuevo" }))!.matches], ["bg"]);
  tree[1] = { ...tree[1]!, locked: undefined, visible: false };
  assert.deepEqual([...filterLayers(tree, q({ state: "locked" }))!.matches], []);
  assert.deepEqual([...filterLayers(tree, q({ state: "hidden" }))!.matches].sort(), ["bg", "logo"]);
});

test("primera coincidencia con filtro", () => {
  // Árbol del issue #54: los contenedores son contexto; ↓ desde el buscador debe ir a la primera coincidencia.
  const tree = [
    {
      type: "frame",
      id: "inicio",
      name: "Pantalla inicio",
      children: [
        { type: "frame", id: "cab", name: "Cabecera", children: [{ type: "rect", id: "cta", name: "Botón comprar" }] },
        { type: "frame", id: "hero", name: "Hero", children: [{ type: "rect", id: "ver", name: "Botón ver más" }] },
      ],
    },
    { type: "frame", id: "cart", name: "Carrito", children: [{ type: "rect", id: "pagar", name: "Botón pagar" }] },
  ] as JavNode[];
  const r = filterLayers(tree, q({ text: "boton" }))!;
  const rows = visibleRows(tree, {}, r);
  assert.deepEqual(rows.map((x) => [x.node.id, x.match]), [
    ["inicio", false],
    ["cab", false],
    ["cta", true],
    ["hero", false],
    ["ver", true],
    ["cart", false],
    ["pagar", true],
  ]);
  // Sin selección, con «Carrito» seleccionado o con foco previo en «Hero»: la primera coincidencia es «cta».
  assert.equal(firstMatchRowId(rows), "cta");
  assert.equal(tabbableRowId(rows.map((x) => x.node.id), "hero", ["cart"]), "hero", "la tabbable de Tab sigue igual");
  // Sin coincidencias no hay destino.
  assert.equal(firstMatchRowId(visibleRows(tree, {}, filterLayers(tree, q({ text: "zzz" })))), null);
  // Sin filtro no hay coincidencias que buscar: el caller usa la fila tabbable.
  assert.equal(firstMatchRowId(visibleRows(tree, {}, null)), "inicio");
});

test("sin nombre: busca por la etiqueta que se ve (texto o tipo)", () => {
  const tree = [{ type: "text", id: "t", text: "Precio final" }, { type: "ellipse", id: "e" }] as JavNode[];
  assert.deepEqual([...filterLayers(tree, q({ text: "precio" }))!.matches], ["t"]);
  assert.equal(filterLayers(tree, q({ text: "elipse" }))!.matchCount, 1);
});
