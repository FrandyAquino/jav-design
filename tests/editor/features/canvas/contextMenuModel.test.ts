import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread } from "../../../../src/core/agents/chat.ts";
import { applyOps } from "../../../../src/core/operations/ops.ts";
import { starterDocument } from "../../../../src/core/library/starter.ts";
import { buildMenu, isOutsideMenu, type MenuItem } from "../../../../src/editor/features/canvas/contextMenuModel.ts";

const noParent = () => null;
const flat = (sections: MenuItem[][]) => sections.flat();
const item = (sections: MenuItem[][], action: MenuItem["action"]) => flat(sections).find((i) => i.action === action);

test("lienzo vacío: pegar, seleccionar todo, ajustar y paneles", () => {
  const menu = buildMenu(starterDocument(), [], noParent, true);
  assert.deepEqual(flat(menu).map((i) => i.action), ["paste", "selectAll", "fit", "togglePanels"]);
  assert.equal(item(menu, "togglePanels")!.label, "Ocultar paneles");
  assert.equal(item(buildMenu(starterDocument(), [], noParent, false), "togglePanels")!.label, "Mostrar paneles");
});

test("instancia: acciones de componente; restablecer solo con cambios", () => {
  const doc = starterDocument();
  const menu = buildMenu(doc, ["cta"], noParent, true);
  assert.equal(item(menu, "goToComponent")!.disabled, undefined);
  assert.equal(item(menu, "detach")!.disabled, undefined);
  assert.equal(item(menu, "resetInstance")!.disabled, undefined, "cta trae overrides");
  assert.equal(item(menu, "makeComponent"), undefined);
  const plain = buildMenu(doc, ["stat-1"], noParent, true);
  assert.match(item(plain, "resetInstance")!.disabled!, /no tiene cambios/);
});

test("ocultar y bloquear cambian de texto según la selección", () => {
  const doc = applyOps(starterDocument(), [{ op: "update", id: "cta", props: { locked: true, visible: false } }]).doc;
  const menu = buildMenu(doc, ["cta"], noParent, true);
  assert.equal(item(menu, "toggleLock")!.label, "Desbloquear");
  assert.equal(item(menu, "toggleVisible")!.label, "Mostrar");
});

test("hijo de instancia: solo mirar; contenedor según parentOf", () => {
  const menu = buildMenu(starterDocument(), ["cta/btn-label"], () => "cta", true);
  assert.ok(item(menu, "copy")!.disabled);
  assert.ok(item(menu, "delete")!.disabled);
  assert.equal(item(menu, "selectParent")!.disabled, undefined);
  assert.equal(item(menu, "zoomSelection")!.disabled, undefined);
});

test("voltear y girar: tras auto layout, con sus atajos; deshabilitadas si todo está bloqueado", () => {
  const doc = starterDocument();
  const menu = buildMenu(doc, ["cta"], noParent, true);
  const group = menu.find((s) => s.some((i) => i.action === "autoLayout"))!;
  assert.deepEqual(group.slice(-4).map((i) => [i.action, i.label, i.keys]), [
    ["flipH", "Voltear en horizontal", "Shift+H"],
    ["flipV", "Voltear en vertical", "Shift+V"],
    ["rotateRight", "Girar 90° a la derecha", undefined],
    ["rotateLeft", "Girar 90° a la izquierda", undefined],
  ]);
  assert.equal(item(menu, "flipH")!.disabled, undefined);
  // Dentro de una instancia también se puede (override).
  assert.equal(item(buildMenu(doc, ["cta/btn-label"], () => "cta", true), "flipV")!.disabled, undefined);

  const locked = applyOps(doc, [{ op: "update", id: "cta", props: { locked: true } }]).doc;
  const blocked = buildMenu(locked, ["cta", "cta/btn-label"], noParent, true);
  assert.equal(item(blocked, "flipH")!.disabled, "Las capas bloqueadas no se pueden voltear");
  assert.equal(item(blocked, "flipV")!.disabled, "Las capas bloqueadas no se pueden voltear");
  // Con alguna sin bloquear, se puede (las bloqueadas se saltan).
  assert.equal(item(buildMenu(locked, ["cta", "stat-1"], noParent, true), "flipH")!.disabled, undefined);
});

test("agrupar: ⌘G y «Envolver en frame» ⌥⌘G con los mismos requisitos", () => {
  const doc = starterDocument();
  const menu = buildMenu(doc, ["cta"], noParent, true);
  assert.deepEqual([item(menu, "group")!.label, item(menu, "group")!.keys], ["Agrupar", "Meta+G"]);
  const wrap = item(menu, "wrapFrame")!;
  assert.deepEqual([wrap.label, wrap.keys, wrap.disabled], ["Envolver en frame", "Alt+Meta+G", undefined]);
  // Va justo después de Agrupar.
  const section = menu.find((s) => s.some((i) => i.action === "group"))!;
  assert.equal(section[section.findIndex((i) => i.action === "group") + 1]!.action, "wrapFrame");
  // Dentro de una instancia, igual que Agrupar.
  const inside = buildMenu(doc, ["cta/btn-label"], () => "cta", true);
  assert.equal(item(inside, "wrapFrame")!.disabled, item(inside, "group")!.disabled);
  assert.ok(item(inside, "wrapFrame")!.disabled);
});

test("desagrupar: en grupos y en frames con hijos", () => {
  const base = starterDocument();
  const pageId = base.pages[0]!.id;
  const doc = applyOps(base, [
    {
      op: "insert",
      parent: null,
      page: pageId,
      node: { id: "g1", type: "group", name: "Logo", x: 0, y: 0, children: [{ id: "g1a", type: "rect", width: 10, height: 10 }] },
    },
  ]).doc;
  const ungroup = item(buildMenu(doc, ["g1"], noParent, true), "ungroup")!;
  assert.deepEqual([ungroup.label, ungroup.keys], ["Desagrupar", "Shift+Meta+G"]);
  // Una hoja no se desagrupa.
  assert.equal(item(buildMenu(doc, ["g1a"], () => "g1", true), "ungroup"), undefined);
});

test("seleccionar similares: ⌥⌘A, junto a Seleccionar contenedor; deshabilitado dentro de instancias", () => {
  const doc = starterDocument();
  const menu = buildMenu(doc, ["cta"], noParent, true);
  const similar = item(menu, "selectSimilar")!;
  assert.deepEqual([similar.label, similar.keys, similar.disabled], ["Seleccionar similares", "Alt+Meta+A", undefined]);
  assert.ok(menu.find((s) => s.some((i) => i.action === "selectParent"))!.some((i) => i.action === "selectSimilar"));
  assert.ok(item(buildMenu(doc, ["cta/btn-label"], () => "cta", true), "selectSimilar")!.disabled);
  // Con alguna capa editable, se puede (las internas se ignoran como semilla).
  assert.equal(item(buildMenu(doc, ["cta", "cta/btn-label"], noParent, true), "selectSimilar")!.disabled, undefined);
});

function docWithShapes() {
  const base = starterDocument();
  const page = base.pages[0]!.id;
  return applyOps(base, [
    { op: "insert", parent: null, page, node: { id: "vs-a", type: "rect", x: 0, y: 40000, width: 40, height: 40 } },
    { op: "insert", parent: null, page, node: { id: "vs-b", type: "ellipse", x: 20, y: 40000, width: 40, height: 40 } },
  ]).doc;
}

test("vectores: una sola forma ofrece Editar puntos (Enter) y Convertir en trazado (⌘E) tras Agrupar", () => {
  const menu = buildMenu(docWithShapes(), ["vs-a"], noParent, true);
  const edit = item(menu, "editPoints")!;
  const flatten = item(menu, "flatten")!;
  assert.deepEqual([edit.label, edit.keys, edit.disabled], ["Editar puntos", "Enter", undefined]);
  assert.deepEqual([flatten.label, flatten.keys, flatten.disabled], ["Convertir en trazado", "Meta+E", undefined]);
  const at = menu.findIndex((s) => s.some((i) => i.action === "editPoints"));
  assert.equal(at, menu.findIndex((s) => s.some((i) => i.action === "group")) + 1);
  assert.equal(item(menu, "union"), undefined, "con una sola capa no hay booleanas");
});

test("vectores: un trazado no se convierte; frames e hijos de instancia no se editan", () => {
  const base = docWithShapes();
  const doc = applyOps(base, [
    {
      op: "insert",
      parent: null,
      page: base.pages[0]!.id,
      node: { id: "vs-path", type: "path", x: 0, y: 40100, width: 10, height: 10, paths: [{ points: [{ x: 0, y: 0 }, { x: 10, y: 10 }] }] },
    },
  ]).doc;
  const menu = buildMenu(doc, ["vs-path"], noParent, true);
  assert.ok(item(menu, "editPoints"));
  assert.equal(item(menu, "flatten"), undefined);
  assert.equal(item(buildMenu(doc, ["cta"], noParent, true), "editPoints"), undefined);
  assert.equal(item(buildMenu(doc, ["cta/btn-label"], () => "cta", true), "editPoints"), undefined);
});

test("vectores: una capa bloqueada explica por qué no se edita", () => {
  const doc = applyOps(docWithShapes(), [{ op: "update", id: "vs-a", props: { locked: true } }]).doc;
  const menu = buildMenu(doc, ["vs-a"], noParent, true);
  assert.equal(item(menu, "editPoints")!.disabled, "La capa está bloqueada");
  assert.equal(item(menu, "flatten")!.disabled, "La capa está bloqueada");
});

test("booleanas: cuatro opciones con ≥ 2 capas, con sus atajos y el motivo de booleanProblem", () => {
  const doc = docWithShapes();
  const menu = buildMenu(doc, ["vs-a", "vs-b"], noParent, true);
  assert.deepEqual(
    (["union", "subtract", "intersect", "exclude"] as const).map((a) => [item(menu, a)!.label, item(menu, a)!.keys, item(menu, a)!.disabled]),
    [
      ["Unir selección", "Alt+Shift+U", undefined],
      ["Restar selección", "Alt+Shift+S", undefined],
      ["Intersecar selección", "Alt+Shift+I", undefined],
      ["Excluir selección", "Alt+Shift+X", undefined],
    ],
  );
  assert.equal(item(menu, "editPoints"), undefined);
  assert.equal(item(buildMenu(doc, ["vs-a", "cta"], noParent, true), "union")!.disabled, "Solo formas: rectángulos, elipses, polígonos, estrellas y trazados");
  assert.match(item(buildMenu(doc, ["vs-a", "cta/btn-label"], noParent, true), "subtract")!.disabled!, /parte de una instancia/);
});

test("Pedir variantes…: activa con un frame; desactivada con motivo en los demás casos", async () => {
  const { variantItems } = await import("../../../../src/editor/features/canvas/contextMenuModel.ts");
  const doc = starterDocument();
  const frame = doc.pages[0]!.children.find((n) => n.type === "frame" && !n.reusable)!;
  const ok = variantItems(doc, [frame.id], {}).find((i) => i.action === "requestVariants")!;
  assert.equal(ok.label, "Pedir variantes…");
  assert.equal(ok.disabled, undefined);
  assert.match(variantItems(doc, ["a", "b"], {})[0]!.disabled!, /Selecciona un frame/);
  assert.ok(variantItems(doc, ["cta"], {})[0]!.disabled, "instancia");
  assert.ok(variantItems(doc, ["cta/btn-label"], {})[0]!.disabled, "hijo de instancia");
});

test("Usar esta variante: solo en un contenedor de variante; desactivada si alguien trabaja", async () => {
  const { variantItems } = await import("../../../../src/editor/features/canvas/contextMenuModel.ts");
  const doc = starterDocument();
  const at = "2026-10-30T12:00:00.000Z";
  const thread = (name: string, i: number, status: "idle" | "running"): ChatThread => ({
    id: name,
    provider: "claude",
    model: "claude-sonnet-5-5",
    title: name,
    agentName: name,
    status,
    items: [{ id: 0, kind: "assistant", text: "Hecho", at }],
    sessions: {},
    createdAt: at,
    updatedAt: at,
    group: {
      id: "gabc",
      mode: "variants",
      origin: "editor",
      index: i,
      size: 2,
      color: i,
      part: `Dirección ${i}`,
      zoneId: `z${i}`,
      zoneName: `${name} · Dirección ${i}`,
      docId: "d1",
      variant: { sourceId: "cta", sourceName: "Hero", pageId: "p1", axis: "layout", judge: false },
    },
  });
  const idle = Object.fromEntries([thread("Nova", 0, "idle"), thread("Lía", 1, "idle")].map((t) => [t.id, t]));
  const pick = variantItems(doc, ["z1"], idle, "d1").find((i) => i.action === "pickVariant");
  assert.ok(pick, "contenedor de variante");
  assert.equal(pick.disabled, undefined);
  assert.equal(variantItems(doc, ["cta"], idle, "d1").some((i) => i.action === "pickVariant"), false);
  assert.equal(variantItems(doc, ["z1"], idle, "otro").some((i) => i.action === "pickVariant"), false);
  const busy = Object.fromEntries([thread("Nova", 0, "running"), thread("Lía", 1, "idle")].map((t) => [t.id, t]));
  assert.match(variantItems(doc, ["z1"], busy, "d1").find((i) => i.action === "pickVariant")!.disabled!, /Espera a que terminen/);
  assert.equal(buildMenu(doc, [], noParent, true).flat().some((i) => i.action === "requestVariants"), false);
});

test("exportar imagen: con cualquier selección, también varias capas e hijos de instancia", () => {
  const doc = starterDocument();
  for (const sel of [["cta"], ["cta", "stat-1"], ["cta/btn-label"]]) {
    const exp = item(buildMenu(doc, sel, noParent, true), "exportImage")!;
    assert.deepEqual([exp.label, exp.disabled], ["Exportar imagen", undefined]);
  }
  const section = buildMenu(doc, ["cta"], noParent, true).find((s) => s.some((i) => i.action === "copyPng"))!;
  const at = section.findIndex((i) => i.action === "copyPng");
  assert.equal(section[at + 1]!.action, "exportImage");
});

test("copiar como HTML: tras «Copiar como React», con ⌘⌥C y disponible con varias capas e hijos de instancia", () => {
  const doc = starterDocument();
  for (const sel of [["cta"], ["cta", "stat-1"], ["cta/btn-label"]]) {
    const menu = buildMenu(doc, sel, noParent, true);
    const html = item(menu, "copyHtml")!;
    assert.deepEqual([html.label, html.keys, html.disabled], ["Copiar como HTML", "Alt+Meta+C", undefined]);
    assert.equal(item(menu, "copyHtmlTailwind")?.disabled, html.disabled);
    assert.equal(item(menu, "copyTailwindCss")?.disabled, html.disabled);
  }
  const stale = buildMenu(doc, ["capa-que-ya-no-existe"], noParent, true);
  for (const action of ["copyHtml", "copyHtmlTailwind", "copyTailwindCss"] as const) assert.ok(item(stale, action)?.disabled);
  const section = buildMenu(doc, ["cta"], noParent, true).find((s) => s.some((i) => i.action === "copyReact"))!;
  const at = section.findIndex((i) => i.action === "copyReact");
  assert.equal(section[at + 1]!.action, "copyHtml");
  assert.equal(buildMenu(doc, [], noParent, true).flat().some((i) => i.action === "copyHtml"), false);
});

test("rueda: dentro del menú o de un submenú no lo cierra; fuera, sí", () => {
  type N = { parent: N | null };
  const root: N = { parent: null };
  const sub: N = { parent: root };
  const option: N = { parent: sub };
  const canvas: N = { parent: null };
  const fake = (r: N) => ({ contains: (n: N | null) => { for (let x = n; x; x = x.parent) if (x === r) return true; return false; } });
  assert.equal(isOutsideMenu(option, [fake(root)]), false);
  assert.equal(isOutsideMenu(canvas, [fake(root)]), true);
  // Sin raíz montada todo es «fuera».
  assert.equal(isOutsideMenu(option, [null]), true);
});

test("un frame raíz ofrece pantalla completa e interactuar; un hijo, no", () => {
  const doc = starterDocument();
  const root = doc.pages[0]!.children.find((n) => n.type === "frame" && !n.note)!;
  const menu = buildMenu(doc, [root.id], noParent, true);
  assert.equal(item(menu, "presentFrame")?.label, "Pantalla completa");
  assert.equal(item(menu, "presentFrame")?.keys, "Meta+Enter");
  assert.equal(item(menu, "liveFrame")?.keys, "Shift+I");
  const child = root.children?.[0];
  if (child) {
    const inner = buildMenu(doc, [child.id], () => root.id, true);
    assert.equal(item(inner, "presentFrame"), undefined);
    assert.equal(item(inner, "liveFrame"), undefined);
  }
});
