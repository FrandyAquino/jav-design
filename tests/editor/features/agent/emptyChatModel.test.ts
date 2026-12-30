import assert from "node:assert/strict";
import { test } from "node:test";
import type { JavDocument, JavNode } from "../../../../src/core/model/types.ts";
import { emptyContext, emptySuggestions, groupDescription, groupModeLine, selectionChipContext } from "../../../../src/editor/features/agent/emptyChatModel.ts";
import { findResolved } from "../../../../src/core/render/resolve.ts";
import { cloneDocumentData } from "../../../../src/core/model/clone.ts";

const frame = (id: string, name?: string): JavNode => ({ id, type: "frame", name });
const rect = (id: string, name?: string): JavNode => ({ id, type: "rect", name });
const docOf = (children: JavNode[], pageName = "Página 1"): JavDocument => ({
  format: "jav",
  version: 2,
  name: "Doc",
  variables: {},
  pages: [{ id: "p1", name: pageName, children }],
  meta: { createdWith: "Jav Design", createdAt: "", updatedAt: "" },
});
const ctxOf = (doc: JavDocument | null, selection: string[] = [], withSelection = true, role: "designer" | "critic" = "designer") =>
  emptyContext({ doc, pageId: "p1", selection, withSelection, role });
const titles = (doc: JavDocument | null, selection: string[] = [], withSelection = true, role: "designer" | "critic" = "designer") =>
  emptySuggestions(ctxOf(doc, selection, withSelection, role), role).map((s) => s.title);

test("contexto: sin documento, página vacía, página con contenido", () => {
  assert.equal(ctxOf(null).kind, "none");
  assert.deepEqual(ctxOf(docOf([])), { kind: "page-empty", count: 0, page: "Página 1", elements: 0, role: "designer" });
  const c = ctxOf(docOf([frame("a"), frame("b")]));
  assert.equal(c.kind, "page");
  assert.equal(c.count, 2);
});

test("contexto: 1 capa con tipo en español, varias con recuento", () => {
  const doc = docOf([frame("a", "Login"), rect("b", "Fondo"), rect("c")]);
  const one = ctxOf(doc, ["a"]);
  assert.deepEqual([one.kind, one.name, one.typeLabel, one.frame], ["one", "Login", "Frame", true]);
  assert.equal(ctxOf(doc, ["b"]).typeLabel, "Rectángulo");
  const many = ctxOf(doc, ["a", "b", "c"]);
  assert.deepEqual([many.kind, many.name, many.second, many.count], ["many", "Login", "Fondo", 3]);
});

test("resumir quince instancias solo expande las dos etiquetas visibles", () => {
  let expansions = 0;
  const component: JavNode = { id: "component", type: "frame", name: "Tarjeta", reusable: true, children: [], get fill() { expansions++; return "#ffffff"; } };
  const instances: JavNode[] = Array.from({ length: 15 }, (_, i) => ({ id: `i${i}`, type: "instance", ref: "component" }));
  const doc = docOf([component, ...instances]);
  const selection = instances.map(node => node.id);
  const ctx = ctxOf(doc, selection);
  assert.deepEqual([ctx.kind, ctx.count, ctx.name, ctx.second], ["many", 15, "Tarjeta", "Tarjeta"]);
  assert.equal(expansions, 2, "contar la selección no necesita expandir sus quince árboles");
  assert.deepEqual(ctxOf(doc, selection), ctx);
  assert.equal(expansions, 2, "otra lectura del snapshot reutiliza las etiquetas resueltas");
});

test("el contexto sin enviar cuenta instancias sin expandirlas", () => {
  let expansions = 0;
  const component: JavNode = { id: "component", type: "frame", reusable: true, children: [], get fill() { expansions++; return "#ffffff"; } };
  const doc = docOf([component, ...Array.from({ length: 15 }, (_, i): JavNode => ({ id: `i${i}`, type: "instance", ref: "component" }))]);
  const ctx = ctxOf(doc, Array.from({ length: 15 }, (_, i) => `i${i}`), false);
  assert.deepEqual([ctx.kind, ctx.count], ["unsent", 15]);
  assert.equal(expansions, 0);
});

test("el chip conserva total y fallback, resolviendo solo dos nombres canónicos", () => {
  let expansions = 0;
  const component: JavNode = { id: "component", type: "frame", name: "Tarjeta", reusable: true, children: [], get fill() { expansions++; return "#ffffff"; } };
  const instances: JavNode[] = Array.from({ length: 15 }, (_, i) => ({ id: `i${i}`, type: "instance", ref: "component", ...(i === 1 ? { name: "Nombre propio" } : {}) }));
  const doc = docOf([component, ...instances]);
  const ids = instances.map(node => node.id);
  assert.deepEqual(selectionChipContext(doc, ids), { names: ["Tarjeta", "Nombre propio"], count: 15 });
  assert.equal(expansions, 2);
  assert.deepEqual(selectionChipContext(doc, ids), { names: ["Tarjeta", "Nombre propio"], count: 15 });
  assert.equal(expansions, 2);
  assert.deepEqual(selectionChipContext(doc, ["missing", "i1", "i0", "i0"]), { names: ["missing", "Nombre propio"], count: 4 });
  assert.deepEqual(selectionChipContext(null, ids), { names: [], count: 0 });
  assert.deepEqual(selectionChipContext(doc, []), { names: [], count: 0 });
});

test("el resumen conserva instancias, internos, IDs ausentes, duplicados y nuevos snapshots", () => {
  const doc = docOf([
    { id: "component", type: "frame", name: "Tarjeta", reusable: true, children: [{ id: "label", type: "text", name: "Texto heredado", text: "Hola" }] },
    { id: "i0", type: "instance", ref: "component" },
    { id: "i1", type: "instance", ref: "component", name: "Nombre propio", overrides: { label: { name: "Texto propio" } } },
    { id: "broken", type: "instance", ref: "missing-component" },
  ]);
  const single = ctxOf(doc, ["i0"]);
  assert.deepEqual([single.name, single.typeLabel, single.frame], ["Tarjeta", "Frame", true]);
  const broken = ctxOf(doc, ["broken"]);
  assert.deepEqual([broken.name, broken.typeLabel, broken.frame], ["Instancia", "Instancia", false]);
  const inner = ctxOf(doc, ["i1/label"]);
  assert.deepEqual([inner.name, inner.typeLabel, inner.frame], ["Texto propio", "Texto", false]);
  for (const ids of [["missing", "i1", "i0/label", "i0/absent", "i0"], ["i0", "i0", "i1"], ["missing", "i0/absent"]]) {
    const live = ids.map(id => findResolved(doc, id)).filter(node => node !== null);
    const ctx = ctxOf(doc, ids);
    assert.equal(ctx.count, live.length || doc.pages[0]!.children.length);
    if (live.length > 1) assert.deepEqual([ctx.name, ctx.second], live.slice(0, 2).map(node => node.name));
    assert.deepEqual(selectionChipContext(doc, ids), { count: ids.length, names: ids.slice(0, 2).map(id => findResolved(doc, id)?.name ?? id) });
  }
  const changed = cloneDocumentData(doc);
  changed.pages[0]!.children[0]!.name = "Tarjeta nueva";
  assert.equal(ctxOf(changed, ["i0"]).name, "Tarjeta nueva");
  assert.equal(selectionChipContext(changed, ["i0"]).names[0], "Tarjeta nueva");
  assert.equal(ctxOf(doc, ["i0"]).name, "Tarjeta");
});

test("Diseñador · 1 frame: 4 ideas con el nombre en cada prompt", () => {
  const s = emptySuggestions(ctxOf(docOf([frame("a", "Login")]), ["a"]), "designer");
  assert.deepEqual(s.map((x) => x.title), ["Estados de «Login»", "Versión móvil", "2 variantes", "Revisar y corregir"]);
  assert.deepEqual(s.map((x) => x.icon), ["Layers", "Smartphone", "Shuffle", "ScanSearch"]);
  assert.equal(s[0]!.prompt, "Añade a «Login» sus estados vacío, carga y error como frames al lado.");
  assert.equal(s[3]!.prompt, "Revisa «Login»: jerarquía, contraste, espaciado y copy. Corrige lo que falle.");
  assert.ok(s.every((x) => x.prompt.includes("Login")));
});

test("Diseñador · 1 capa que no es frame: Mejorar y Revisar", () => {
  const s = emptySuggestions(ctxOf(docOf([rect("a", "Botón")]), ["a"]), "designer");
  assert.deepEqual(s.map((x) => x.title), ["Mejorar «Botón»", "Revisar y corregir"]);
  assert.equal(s[0]!.prompt, "Mejora «Botón» para que encaje con el resto de la pantalla.");
});

test("Diseñador · 2+ capas: 3 ideas con K", () => {
  const s = emptySuggestions(ctxOf(docOf([frame("a"), frame("b"), frame("c")]), ["a", "b", "c"]), "designer");
  assert.deepEqual(s.map((x) => x.title), ["Unificar estilo", "Hacer componente", "Revisar la selección"]);
  assert.equal(s[0]!.prompt, "Unifica el estilo de las 3 capas seleccionadas: colores, radios y tipografía.");
  assert.equal(s[2]!.prompt, "Revisa las 3 capas seleccionadas y corrige lo que falle.");
});

test("Diseñador · página vacía: 4 ideas de arranque", () => {
  const s = emptySuggestions(ctxOf(docOf([])), "designer");
  assert.deepEqual(s.map((x) => x.title), ["Login móvil", "Landing de producto", "Onboarding", "Dashboard"]);
  assert.equal(s[1]!.prompt, "Diseña una landing de producto con hero, precios y preguntas frecuentes.");
});

test("Diseñador · página vacía: las ideas rotan con la semilla y no repiten dentro de un bloque", () => {
  const ctx = ctxOf(docOf([]));
  const next = emptySuggestions(ctx, "designer", 1).map((x) => x.title);
  assert.deepEqual(next, ["Ajustes de cuenta", "Carrito de compra", "Perfil público", "Reservas"]);
  assert.deepEqual(emptySuggestions(ctx, "designer", 2).map((x) => x.title), ["Login móvil", "Landing de producto", "Onboarding", "Dashboard"]);
  assert.equal(new Set(next).size, 4);
  assert.ok(emptySuggestions(ctx, "designer", 7).every((x) => !/shadcn/i.test(x.prompt)));
});

test("Diseñador · página con contenido y sin selección: usa el nombre de la página", () => {
  const s = emptySuggestions(ctxOf(docOf([frame("a")], "Inicio")), "designer");
  assert.deepEqual(s.map((x) => x.title), ["Revisar la página", "Pantalla nueva", "Versión móvil", "Pasar a variables"]);
  assert.equal(s[0]!.prompt, "Revisa la página «Inicio» y lista los problemas por prioridad.");
  assert.equal(s[2]!.prompt, "Crea la versión móvil (390 px) de cada pantalla de «Inicio».");
});

test("nombres de más de 32 caracteres se recortan con «…»", () => {
  const long = "Pantalla de inicio de sesión con verificación en dos pasos";
  const c = ctxOf(docOf([frame("a", long)]), ["a"]);
  assert.equal(c.name!.length, 32);
  assert.ok(c.name!.endsWith("…"));
  assert.ok(emptySuggestions(c, "designer")[0]!.title.includes(c.name!));
  assert.equal(ctxOf(docOf([frame("a", "x".repeat(32))]), ["a"]).name, "x".repeat(32));
});

test("selección apagada: contexto «unsent» y ideas de página", () => {
  const doc = docOf([frame("a", "Login")]);
  const c = ctxOf(doc, ["a"], false);
  assert.deepEqual([c.kind, c.count, c.elements], ["unsent", 1, 1]);
  assert.deepEqual(titles(doc, ["a"], false), ["Revisar la página", "Pantalla nueva", "Versión móvil", "Pasar a variables"]);
  const emptyPage = docOf([]);
  assert.deepEqual(titles(emptyPage, ["zz"], false), ["Login móvil", "Landing de producto", "Onboarding", "Dashboard"]);
});

test("Crítico: con selección 2 ideas, sin selección 2 ideas", () => {
  const doc = docOf([frame("a", "Login")], "Inicio");
  const sel = emptySuggestions(ctxOf(doc, ["a"], true, "critic"), "critic");
  assert.deepEqual(sel.map((x) => x.title), ["Criticar «Login»", "Contraste y toque"]);
  assert.equal(sel[0]!.prompt, "Critica «Login» con capturas y ordena los problemas por severidad.");
  assert.equal(sel[1]!.prompt, "Comprueba contraste AA y tamaños de toque en «Login».");
  const none = emptySuggestions(ctxOf(doc, [], true, "critic"), "critic");
  assert.deepEqual(none.map((x) => x.title), ["Revisar la página", "Revisar el documento"]);
  assert.equal(none[0]!.prompt, "Revisa la página «Inicio» y lista los problemas por severidad.");
  assert.equal(none[1]!.prompt, "Revisa todo el documento y lista los problemas.");
  assert.deepEqual(titles(doc, ["a"], false, "critic"), ["Revisar la página", "Revisar el documento"]);
});

test("nunca más de 4 ideas", () => {
  for (const sel of [[], ["a"], ["a", "b"]]) assert.ok(titles(docOf([frame("a"), rect("b")]), sel).length <= 4);
});

test("modo grupo: línea de modo propia (sin el flujo Diseñador → Crítico de un agente) y descripción por modo", () => {
  assert.equal(groupModeLine({ mode: "split", count: 3, rounds: 1 }), "Repartir · 3 agentes · 1 ronda de crítica cada uno");
  assert.equal(groupModeLine({ mode: "compare", count: 2, rounds: 0 }), "Lado a lado · 2 agentes · sin crítica automática");
  assert.equal(groupModeLine({ mode: "split", count: 1, rounds: 2 }), "Repartir · 1 agente · 2 rondas de crítica cada uno");
  assert.match(groupDescription("split"), /su parte/);
  assert.match(groupDescription("compare"), /su propia versión/);
  assert.equal(groupModeLine({ mode: "variants", count: 3, rounds: 1 }), "Variantes · 3 agentes · 1 ronda de crítica cada uno");
  assert.equal(groupModeLine({ mode: "variants", count: 6, rounds: 1, judge: true }), "Variantes · 6 agentes · 1 ronda de crítica cada uno · el Crítico puntúa");
  // El juez solo existe en Variantes.
  assert.equal(groupModeLine({ mode: "split", count: 2, rounds: 0, judge: true }), "Repartir · 2 agentes · sin crítica automática");
  // No repite «una copia de…»: lo dice la ayuda del lanzador.
  assert.equal(groupDescription("variants"), "Escribe qué quieres explorar (opcional).");
  assert.doesNotMatch(groupDescription("variants"), /copia/);
});
