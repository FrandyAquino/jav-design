import assert from "node:assert/strict";
import { test } from "node:test";
import { blankDocument } from "../../../src/core/library/starter.ts";
import {
  checkAgentImport,
  findRemoteResource,
  ImportDocumentError,
  importNameProblem,
  jsonDepthExceeds,
  MAX_AGENT_IMPORT_BYTES,
  MAX_IMPORT_JSON_DEPTH,
  MAX_IMPORT_NODE_DEPTH,
  utf8Bytes,
} from "../../../src/core/model/docImport.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";

// Sprint 7 · R7: contrato estricto de `jav_import_document` (puro).

function doc(children: JavNode[] = [{ id: "card", type: "frame", name: "Tarjeta", x: 0, y: 0, width: 100, height: 80, fill: "#FFFFFF" } as JavNode]): JavDocument {
  const d = blankDocument("Origen");
  d.pages[0]!.children = children;
  return d;
}
const text = (d: unknown) => JSON.stringify(d);
const rejects = (content: unknown, re: RegExp, noRemote = false) =>
  assert.throws(() => checkAgentImport(content, { noRemote }), (err: unknown) => err instanceof ImportDocumentError && re.test(err.message));

test("utf8Bytes cuenta como Buffer.byteLength (ASCII, acentos, emoji y sustituto suelto)", () => {
  for (const s of ["", "abc", "ñandú", "👩‍💻 hola", "a\uD800b", "€".repeat(1000)]) assert.equal(utf8Bytes(s), Buffer.byteLength(s, "utf8"), JSON.stringify(s));
});

test("jsonDepthExceeds ignora corchetes dentro de cadenas y para en el tope", () => {
  assert.equal(jsonDepthExceeds('{"a":"[[[[{{{{"}', 2), false);
  assert.equal(jsonDepthExceeds('{"a":"\\"[["}', 1), false);
  assert.equal(jsonDepthExceeds("[".repeat(5) + "]".repeat(5), 4), true);
  assert.equal(jsonDepthExceeds("[".repeat(4) + "]".repeat(4), 4), false);
});

test("documento válido: se importa tal cual, sin cambios", () => {
  const plan = checkAgentImport(text(doc()), { noRemote: true });
  assert.equal(plan.name, "Origen");
  assert.equal(plan.pages, 1);
  assert.equal(plan.nodes, 1);
  assert.deepEqual(plan.changes, []);
});

test("nombre pedido y nombres inválidos", () => {
  const plan = checkAgentImport(text(doc()), { noRemote: false, name: "  Copia  " });
  assert.equal(plan.name, "Copia");
  assert.equal(plan.doc.name, "Copia");
  assert.match(plan.changes.join("\n"), /Nombre del documento: «Copia»/);
  assert.equal(importNameProblem(undefined), null);
  assert.match(importNameProblem("a\nb")!, /saltos de línea/);
  assert.match(importNameProblem("x".repeat(121))!, /demasiado largo/);
  assert.match(importNameProblem("  ")!, /no vacío/);
  assert.match(importNameProblem(5)!, /no vacío/);
});

test("tamaño: por encima del tope (en bytes UTF-8) se rechaza antes de parsear", () => {
  rejects("x".repeat(MAX_AGENT_IMPORT_BYTES + 1), /demasiado grande/);
  // Caracteres por debajo del tope pero bytes por encima.
  rejects("€".repeat(Math.ceil(MAX_AGENT_IMPORT_BYTES / 3) + 1), /demasiado grande/);
  assert.throws(() => checkAgentImport(text(doc()), { noRemote: false, maxBytes: 10 }), /demasiado grande/);
});

test("JSON roto, no objeto, anidamiento hondo y vacío", () => {
  rejects("{", /JSON inválido/);
  rejects("[]", /se esperaba un objeto/);
  rejects("", /content debe ser/);
  rejects(42, /content debe ser/);
  rejects("[".repeat(MAX_IMPORT_JSON_DEPTH + 1) + "]".repeat(MAX_IMPORT_JSON_DEPTH + 1), /anidado demasiado hondo/);
});

test("valores inválidos: se rechaza, nunca se repara", () => {
  const bad = doc();
  (bad.pages[0]!.children[0] as unknown as Record<string, unknown>).fill = "url(javascript:alert(1))";
  rejects(text(bad), /no es válido y no se importa \(nada se repara\)/);
});

test("capas: ids repetidos y demasiados niveles", () => {
  const leaf = (id: string) => ({ id, type: "rect", x: 0, y: 0, width: 1, height: 1 }) as JavNode;
  rejects(text(doc([leaf("a"), leaf("a")])), /se repite/);
  let node: JavNode = leaf("hoja");
  for (let i = 0; i <= MAX_IMPORT_NODE_DEPTH; i++) node = { id: `f${i}`, type: "frame", x: 0, y: 0, width: 10, height: 10, children: [node] } as JavNode;
  rejects(text(doc([node])), /demasiado hondo/);
});

test("fuentes propias: rechazo explícito (solo las sube la persona); fonts vacío no cuenta", () => {
  const withFonts = { ...doc(), fonts: { f1: { family: "Mía", weight: 400, style: "normal", format: "woff2", data: "d09GMg==" } } };
  rejects(text(withFonts), /fuentes propias/);
  const plan = checkAgentImport(text({ ...doc(), fonts: {} }), { noRemote: true });
  assert.equal("fonts" in plan.doc, false);
});

test("recursos remotos: rechazo solo con noRemote (src, fill de imagen y valores de variable por modo)", () => {
  const remoteSrc = doc([{ id: "img", type: "image", x: 0, y: 0, width: 10, height: 10, src: "https://evil.example/x.png" } as JavNode]);
  rejects(text(remoteSrc), /recurso remoto \(https:\/\/evil\.example/, true);
  assert.equal(checkAgentImport(text(remoteSrc), { noRemote: false }).nodes, 1);

  assert.equal(findRemoteResource({ pages: [{ children: [{ fill: [{ type: "image", src: "//evil/x" }] }] }] }), "//evil/x");
  assert.equal(findRemoteResource({ variables: { bg: { type: "string", value: "a", values: { oscuro: "https://evil/x" } } } }), "https://evil/x");
  // Un texto o un enlace con URL no es un recurso que el editor cargue.
  assert.equal(findRemoteResource({ text: "https://ejemplo.com", href: "https://ejemplo.com" }), null);
});

test("transformaciones informadas: v1 → páginas, identidad de librería y meta", () => {
  const v1 = { format: "jav", version: 1, name: "Viejo", variables: {}, children: [{ id: "a", type: "rect", x: 0, y: 0, width: 1, height: 1 }] };
  const plan = checkAgentImport(text(v1), { noRemote: true });
  assert.equal(plan.pages, 1);
  assert.match(plan.changes.join("\n"), /Formato v1 migrado a páginas/);
  assert.match(plan.changes.join("\n"), /meta/);

  const lib = { ...doc(), library: { id: "lib-abcdefgh12", name: "Kit", publishedAt: new Date().toISOString() } };
  const libPlan = checkAgentImport(text(lib), { noRemote: true });
  assert.equal(libPlan.doc.library, undefined);
  assert.match(libPlan.changes.join("\n"), /identidad de librería/);
});
