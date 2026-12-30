import assert from "node:assert/strict";
import { test } from "node:test";
import { semanticIssues, semanticSupport } from "../../../src/core/model/semantics.ts";
import type { JavNode } from "../../../src/core/model/types.ts";

const frame = (extra: Partial<JavNode> = {}): JavNode => ({ id: "f", type: "frame", ...extra });

test("soporte por tipo: texto sin regiones, imagen solo alt, grupo/icono nada", () => {
  assert.ok(semanticSupport("text").semantics.includes("h1"));
  assert.ok(!semanticSupport("text").semantics.includes("nav"));
  assert.deepEqual(semanticSupport("image"), { semantics: [], alt: true });
  assert.deepEqual(semanticSupport("group"), { semantics: [], alt: false });
  assert.deepEqual(semanticSupport("icon"), { semantics: [], alt: false });
});

test("anidación inválida: li fuera de lista, lista con hijos ajenos, encabezado con estructura dentro", () => {
  assert.match(semanticIssues({ id: "t", type: "text", text: "x", semantic: "li" }, [frame()]).join(), /dentro de una lista/);
  assert.deepEqual(semanticIssues({ id: "t", type: "text", text: "x", semantic: "li" }, [{ id: "g", type: "group" }, frame({ semantic: "ul" })]), []);
  assert.match(semanticIssues(frame({ semantic: "ol", children: [{ id: "a", type: "text", text: "x" }] }), []).join(), /elementos de lista/);
  assert.match(semanticIssues(frame({ semantic: "h2", children: [{ id: "a", type: "text", text: "x", semantic: "p" }] }), []).join(), /no debería contener/);
  assert.match(semanticIssues(frame({ semantic: "main" }), [frame({ semantic: "main" })]).join(), /otro contenido principal/);
});

test("prioridades honestas: enlace gana, alt gana a etiqueta, frame imagen oculta capas, encabezado vacío", () => {
  assert.match(semanticIssues(frame({ semantic: "nav", href: "#a" }), []).join(), /enlace/);
  assert.match(semanticIssues(frame({ semantic: "nav", alt: "x", children: [{ id: "a", type: "rect" }] }), []).join(), /prioridad.*oculto/s);
  assert.match(semanticIssues({ id: "t", type: "text", text: " ", semantic: "h1" }, []).join(), /sin texto/);
  assert.match(semanticIssues({ id: "r", type: "rect", semantic: "nav" }, []).join(), /no se exporta/);
});

test("nunca usa el nombre: una capa llamada «Botón» o «Nav» no recibe avisos ni semántica", () => {
  assert.deepEqual(semanticIssues(frame({ name: "Botón comprar" }), [frame({ name: "Nav" })]), []);
});

test("imagen sin alt: se avisa sin inventar descripción; decorativa o descrita no avisan", () => {
  const img = (extra: Partial<JavNode>): JavNode => ({ id: "i", type: "image", name: "Retrato de Ana", ...extra });
  assert.match(semanticIssues(img({}), []).join(), /Sin texto alternativo/);
  assert.deepEqual(semanticIssues(img({ alt: "" }), []), []);
  assert.deepEqual(semanticIssues(img({ alt: "Ana sonríe" }), []), []);
  assert.doesNotMatch(semanticIssues(img({}), []).join(), /Retrato/);
});

test("avisos según el comportamiento efectivo: con enlace solo cuentan los del enlace", () => {
  const n = frame({ href: "#a", semantic: "nav", alt: "x", children: [{ id: "c", type: "text", text: "Ir" }] });
  const issues = semanticIssues(n, []);
  assert.equal(issues.length, 1, issues.join(" | "));
  assert.match(issues[0], /se exporta como enlace/);
});

test("enlace sin nombre accesible: frame vacío o con capas ocultas/decorativas avisa; texto o imagen descrita no", () => {
  assert.match(semanticIssues(frame({ href: "#a" }), []).join(), /no tendrá nombre accesible/);
  assert.match(semanticIssues(frame({ href: "#a", name: "Comprar ahora", children: [{ id: "i", type: "image", alt: "" }, { id: "t", type: "text", text: "Hola", visible: false }] }), []).join(), /no tendrá nombre accesible/);
  assert.deepEqual(semanticIssues(frame({ href: "#a", children: [{ id: "i", type: "image", alt: "Carrito" }] }), []), []);
  assert.deepEqual(semanticIssues({ id: "t", type: "text", text: "Ver más", href: "#a" }, []), []);
  assert.match(semanticIssues({ id: "t", type: "text", text: "x", href: "#b" }, [frame({ href: "#a" })]).join(), /dentro de otro enlace/);
});

test("estructura con etiquetas efectivas: un padre ul anulado por alt o enlace no valida sus li", () => {
  const li: JavNode = { id: "t", type: "text", text: "x", semantic: "li" };
  assert.match(semanticIssues(li, [frame({ semantic: "ul", alt: "Lista" })]).join(), /dentro de una lista/);
  assert.match(semanticIssues(li, [frame({ semantic: "ul", href: "#a" })]).join(), /dentro de una lista/);
  assert.match(semanticIssues(frame({ semantic: "ul", children: [{ id: "a", type: "text", text: "x", semantic: "li", href: "#a" }] }), []).join(), /elementos de lista/);
});

test("contexto de enlace heredado: un enlace interno con alt vacío deja sin nombre al exterior y no dice «alt ignorado»", () => {
  const inner: JavNode = { id: "in", type: "frame", href: "#dentro", alt: "", children: [{ id: "t", type: "text", text: "Comprar" }] };
  const outer = frame({ href: "#fuera", children: [inner] });
  assert.match(semanticIssues(outer, []).join(), /no tendrá nombre accesible/);
  const issues = semanticIssues(inner, [outer]).join(" | ");
  assert.match(issues, /dentro de otro enlace/);
  assert.match(issues, /Decorativo/);
  assert.doesNotMatch(issues, /se ignoran/);
  // Sin el exterior, el mismo frame es un enlace con nombre (su texto) y sí ignora el alt.
  assert.match(semanticIssues(inner, []).join(), /se ignoran/);
  assert.doesNotMatch(semanticIssues(inner, []).join(), /nombre accesible/);
});

test("árbol no evaluado entero: sin expansor o con presupuesto agotado es «desconocido», nunca «sin nombre»", () => {
  const withInstance = frame({ href: "#a", children: [{ id: "i", type: "instance", ref: "x" }] });
  const issues = semanticIssues(withInstance, []).join();
  assert.match(issues, /No se pudo comprobar/);
  assert.doesNotMatch(issues, /no tendrá nombre accesible/);
  const deep: JavNode = frame({ href: "#a", children: Array.from({ length: 6000 }, (_, i) => ({ id: `r${i}`, type: "rect" as const })) });
  assert.doesNotMatch(semanticIssues(deep, []).join(), /no tendrá nombre accesible/);
  assert.match(semanticIssues(deep, []).join(), /No se pudo comprobar/);
});
