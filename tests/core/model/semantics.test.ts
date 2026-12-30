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
