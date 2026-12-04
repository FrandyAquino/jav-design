import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import { componentCycles } from "../../../src/core/model/componentCycles.ts";
import type { NodeInput } from "../../../src/core/model/schema.ts";
import { locate, walk } from "../../../src/core/model/tree.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { describeBatch } from "../../../src/core/operations/batchReport.ts";
import { MAX_CREATED_PER_BATCH } from "../../../src/core/operations/limits.ts";
import { applyOps } from "../../../src/core/operations/ops.ts";
import { expandInstance, findResolved } from "../../../src/core/render/resolve.ts";
import { COMPONENTIZE_MIN, componentizeImport } from "../../../src/core/web/webComponentize.ts";

// Spec 066 · F3-T2: ≥ 8 hermanos con la misma firma → componente principal en su sitio + instancias con overrides de
// texto e imagen; nombres fijos y nada de la página en nombres ni en el texto de actividad.

const CANARIO = "CANARIO-066-FILA";
const PNG_A = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const PNG_B = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

/** Fila como las que da `webTreeToNode`: frame pintado con un texto y una imagen (sin ids). */
function row(i: number, extra: { fill?: string; textX?: number; free?: boolean } = {}): NodeInput {
  const free = extra.free ?? true;
  return {
    type: "frame",
    name: "Elemento de lista",
    ...(free ? { x: 0, y: i * 40 } : {}),
    width: 400,
    height: 40,
    fill: extra.fill ?? "#ffffff",
    stroke: { color: "#e5e7eb", width: 1 },
    children: [
      { type: "text", text: `Fila ${i} · ${CANARIO}`, x: extra.textX ?? 8, y: 10.4, width: "hug", height: "hug", fontSize: 14, color: "#111111", fontFamily: "Inter" },
      { type: "image", name: "Imagen", src: i % 2 === 0 ? PNG_A : PNG_B, fit: "cover", x: 360, y: 8, width: 24, height: 24 },
    ],
  } as NodeInput;
}

const page = (children: NodeInput[], extra: Partial<NodeInput> = {}): NodeInput =>
  ({ type: "frame", name: "localhost · Escritorio 1440", x: 0, y: 0, width: 1440, height: 30_000, fill: "#ffffff", clip: true, children, ...extra }) as NodeInput;

function* nodesOf(n: NodeInput): Generator<NodeInput> {
  const stack = [n];
  while (stack.length > 0) {
    const x = stack.pop()!;
    yield x;
    if (x.children) stack.push(...x.children);
  }
}

function insert(root: NodeInput, doc: JavDocument = blankDocument("Prueba"), maxCreated?: number) {
  return applyOps(doc, [{ op: "insert", node: root, as: "web" }], maxCreated ? { maxCreated } : {});
}

test("600 filas → 1 componente + 599 instancias con overrides de texto e imagen", () => {
  const input = page(Array.from({ length: 600 }, (_, i) => row(i)));
  const before = JSON.stringify(input);
  const { root, components, instances } = componentizeImport(input);
  assert.equal(JSON.stringify(input), before, "la entrada no se muta");
  assert.equal(components, 1);
  assert.equal(instances, 599);
  const kids = root.children!;
  const main = kids[0]!;
  assert.equal(main.id, "web-c1");
  assert.equal(main.reusable, true);
  assert.equal(main.name, "Repetición 1");
  assert.deepEqual(main.children!.map((c) => c.id), ["web-c1-1", "web-c1-2"]);
  assert.deepEqual({ x: main.x, y: main.y }, { x: 0, y: 0 }, "el principal se queda en su sitio");
  for (let i = 1; i < 600; i++) {
    const inst = kids[i]!;
    assert.equal(inst.type, "instance");
    assert.equal(inst.ref, "web-c1");
    assert.equal(inst.name, "Repetición 1");
    assert.equal(inst.children, undefined);
    assert.deepEqual({ x: inst.x, y: inst.y }, { x: 0, y: i * 40 });
    const patch: Record<string, unknown> = { "web-c1-1": { text: `Fila ${i} · ${CANARIO}` } };
    if (i % 2 === 1) patch["web-c1-2"] = { src: PNG_B };
    assert.deepEqual(inst.overrides, patch, `fila ${i}`);
    // Solo texto e imagen en los overrides.
    for (const p of Object.values(inst.overrides!)) for (const key of Object.keys(p)) assert.ok(key === "text" || key === "src", key);
  }
  // 1 raíz + 3 del principal + 599 instancias, en lugar de 1 + 1800.
  assert.equal([...nodesOf(root)].length, 1 + 3 + 599);
});

test("el resultado pasa applyOps (ids únicos, refs válidas, sin ciclos) y editar el componente cambia todas las filas", () => {
  const { root } = componentizeImport(page(Array.from({ length: 600 }, (_, i) => row(i))));
  const result = insert(root);
  const doc = result.doc;
  const ids = new Set<string>();
  let count = 0;
  walk(doc.pages[0]!.children, (n) => {
    count++;
    ids.add(n.id);
  });
  assert.equal(ids.size, count, "ids únicos");
  assert.deepEqual(componentCycles(doc.pages), []);
  const instancesIn = (d: JavDocument) => {
    const list: JavNode[] = [];
    walk(d.pages[0]!.children, (n) => void (n.type === "instance" && list.push(n)));
    return list;
  };
  assert.equal(instancesIn(doc).length, 599);
  for (const inst of instancesIn(doc)) assert.equal(locate(doc, inst.ref!)?.node.reusable, true);

  // Editar el componente: color del texto y borde de la fila.
  const edited = applyOps(doc, [
    { op: "update", id: "web-c1-1", props: { color: "#ff0000" } },
    { op: "update", id: "web-c1", props: { fill: "#00ff00" } },
  ]).doc;
  const list = instancesIn(edited);
  list.forEach((inst, j) => {
    const i = j + 1;
    const expanded = expandInstance(edited, inst)!;
    assert.equal(expanded.fill, "#00ff00");
    const label = findResolved(edited, `${inst.id}/web-c1-1`)!;
    assert.equal(label.color, "#ff0000", "el cambio del componente llega a la instancia");
    assert.equal(label.text, `Fila ${i} · ${CANARIO}`, "el override de texto se conserva");
    assert.equal(findResolved(edited, `${inst.id}/web-c1-2`)!.src, i % 2 === 0 ? PNG_A : PNG_B);
  });
});

test("7 repeticiones no bastan; 8 sí", () => {
  const seven = componentizeImport(page(Array.from({ length: 7 }, (_, i) => row(i))));
  assert.deepEqual([seven.components, seven.instances], [0, 0]);
  assert.ok(seven.root.children!.every((c) => c.type === "frame" && c.reusable === undefined && c.id === undefined));
  const eight = componentizeImport(page(Array.from({ length: COMPONENTIZE_MIN }, (_, i) => row(i))));
  assert.deepEqual([eight.components, eight.instances], [1, 7]);
});

test("firmas distintas por estilo o por la caja de un hijo → nada", () => {
  // 8 filas, una con otro fondo: 7 + 1.
  const style = componentizeImport(page(Array.from({ length: 8 }, (_, i) => row(i, { fill: i === 3 ? "#fafafa" : "#ffffff" }))));
  assert.deepEqual([style.components, style.instances], [0, 0]);
  // 8 filas, la mitad con el texto 5 px más a la derecha: 4 + 4.
  const geometry = componentizeImport(page(Array.from({ length: 8 }, (_, i) => row(i, { textX: i % 2 ? 13 : 8 }))));
  assert.deepEqual([geometry.components, geometry.instances], [0, 0]);
  // Diferencias por debajo de 1 px se redondean y sí agrupan.
  const subpixel = componentizeImport(page(Array.from({ length: 8 }, (_, i) => row(i, { textX: i % 2 ? 8.3 : 8 }))));
  assert.deepEqual([subpixel.components, subpixel.instances], [1, 7]);
});

test("grupos distintos bajo el mismo padre: un componente por firma, con ids sin chocar", () => {
  const a = Array.from({ length: 8 }, (_, i) => row(i));
  const b = Array.from({ length: 9 }, (_, i) => row(100 + i, { fill: "#f3f4f6" }));
  const { root, components, instances } = componentizeImport(page([...a, ...b]));
  assert.deepEqual([components, instances], [2, 15]);
  const refs = new Set(root.children!.filter((c) => c.type === "instance").map((c) => c.ref));
  assert.deepEqual([...refs].sort(), ["web-c1", "web-c2"]);
  assert.equal(root.children![8]!.id, "web-c2");
  assert.equal(root.children![8]!.name, "Repetición 2");
  insert(root);
});

test("hijos de un auto layout: instancias sin x/y; `absolute` de cada repetición se conserva", () => {
  const rows = Array.from({ length: 10 }, (_, i) => row(i, { free: false }));
  rows[9]!.absolute = true;
  const { root, components, instances } = componentizeImport(page(rows, { layout: "vertical" }));
  assert.deepEqual([components, instances], [1, 9]);
  for (const inst of root.children!.slice(1)) {
    assert.equal(inst.x, undefined);
    assert.equal(inst.y, undefined);
  }
  assert.equal(root.children![9]!.absolute, true);
  assert.equal(root.children![8]!.absolute, undefined);
  insert(root);
});

test("repeticiones anidadas: se agrupa el nivel más alto y no se crean componentes dentro de otros", () => {
  // 8 listas iguales, cada una con 8 filas iguales.
  const list = (k: number): NodeInput => ({ type: "frame", name: "Lista", x: k * 500, y: 0, width: 400, height: 320, children: Array.from({ length: 8 }, (_, i) => row(i)) }) as NodeInput;
  const { root, components, instances } = componentizeImport(page(Array.from({ length: 8 }, (_, k) => list(k))));
  assert.deepEqual([components, instances], [1, 7]);
  const main = root.children![0]!;
  assert.ok([...nodesOf(main)].every((n) => n === main || (n.reusable === undefined && n.type !== "instance")));
  insert(root);
});

test("taken: los ids nuevos saltan los prefijos que ya usa el documento", () => {
  const first = componentizeImport(page(Array.from({ length: 8 }, (_, i) => row(i))));
  const doc = insert(first.root).doc;
  const taken = new Set<string>();
  walk(doc.pages[0]!.children, (n) => void taken.add(n.id));
  taken.add("web-c2-9");
  const second = componentizeImport(page(Array.from({ length: 8 }, (_, i) => row(i))), { taken });
  assert.equal(second.root.children![0]!.id, "web-c3");
  assert.equal(second.root.children![0]!.name, "Repetición 3");
  // Mismo documento, segunda importación: entra sin «el id ya existe».
  insert(second.root, doc);
});

test("nombres fijos: el canario de las filas no sale en ningún name ni en el texto de actividad", () => {
  const rows = Array.from({ length: 12 }, (_, i) => row(i));
  // Aunque la fila trajera un nombre con texto de la página, el componente y las instancias no lo heredan.
  rows.forEach((r) => (r.name = `${CANARIO} nombre`));
  const { root } = componentizeImport(page(rows));
  for (const n of nodesOf(root)) {
    if (n.reusable || n.type === "instance") assert.doesNotMatch(String(n.name), new RegExp(CANARIO));
  }
  const result = insert(root);
  // Texto de actividad (feed): el resumen del lote. El árbol `created` sí lista los textos de las capas (como en
  // cualquier importación), pero no es actividad y la respuesta de importar no lo incluye.
  const persona = describeBatch(result.doc, result.entries, result.bindings, { ids: false });
  const agente = describeBatch(result.doc, result.entries, result.bindings);
  for (const text of [...persona.summary, ...agente.summary]) assert.doesNotMatch(text, new RegExp(CANARIO), text);
  assert.match(persona.created, /Repetición 1/);
});

test("lo que no es un frame con hijos, o ya trae ids/instancias, no se agrupa", () => {
  const texts = Array.from({ length: 10 }, (_, i) => ({ type: "text", text: `t${i}`, x: 0, y: i * 20, width: "hug", height: "hug" }) as NodeInput);
  assert.equal(componentizeImport(page(texts)).components, 0);
  const empty = Array.from({ length: 10 }, (_, i) => ({ type: "frame", x: 0, y: i * 20, width: 10, height: 10 }) as NodeInput);
  assert.equal(componentizeImport(page(empty)).components, 0);
  const withIds = Array.from({ length: 10 }, (_, i) => ({ ...row(i), id: `fila-${i}` }) as NodeInput);
  assert.equal(componentizeImport(page(withIds)).components, 0);
});

test("min configurable (≥ 2); un valor inválido usa 8", () => {
  const rows = () => Array.from({ length: 3 }, (_, i) => row(i));
  assert.equal(componentizeImport(page(rows()), { min: 3 }).components, 1);
  for (const bad of [0, 1, -5, 2.5, Number.NaN]) assert.equal(componentizeImport(page(rows()), { min: bad }).components, 0, String(bad));
});

test("el ahorro hace que una importación que pasaba del tope del lote quepa", () => {
  // 700 filas × 3 nodos = 2101 sin componentes: el lote de siempre no las admite; con componentes, 1 + 3 + 699.
  const input = page(Array.from({ length: 700 }, (_, i) => row(i)));
  assert.throws(() => insert(input), /el lote crea más de 2000 nodos/);
  assert.ok([...nodesOf(input)].length > MAX_CREATED_PER_BATCH);
  insert(componentizeImport(input).root);
});
