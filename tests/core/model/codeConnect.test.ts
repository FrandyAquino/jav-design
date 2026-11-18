import assert from "node:assert/strict";
import { test } from "node:test";
import { codeConnectProblem, checkCodeConnect } from "../../../src/core/model/codeConnect.ts";
import type { JavDocument } from "../../../src/core/model/types.ts";

test("Code Connect admite módulos de repo, named/default y mapeos declarativos", () => {
  assert.equal(codeConnectProblem({ module: "@/components/button", export: "Button", props: { label: "children" } }), null);
  assert.equal(codeConnectProblem({ module: "../components/Button", export: "default", slots: { Acciones: "footer" } }), null);
});

test("Code Connect rechaza código, URLs, claves peligrosas y destinos repetidos", () => {
  for (const module of ["https://evil.test/x", "x\";alert(1);//", "/etc/passwd", "x\n", "a?raw", "."]) {
    assert.ok(codeConnectProblem({ module, export: "Button" }), module);
  }
  for (const value of [
    { module: "ui", export: "x);evil(" },
    { module: "ui", export: "class" },
    { module: "ui", export: "Button", props: { label: "dangerouslySetInnerHTML" } },
    { module: "ui", export: "Button", props: { a: "title", b: "title" } },
    { module: "ui", export: "Button", extra: "expression" },
    JSON.parse('{"module":"ui","export":"Button","props":{"__proto__":"title"}}'),
  ]) assert.ok(codeConnectProblem(value));
});

test("Code Connect solo vive en componentes/conjuntos, nunca en frames normales", () => {
  const doc: JavDocument = { format: "jav", version: 2, name: "Test", variables: {}, meta: { createdWith: "Jav Design", createdAt: "2026-11-18", updatedAt: "2026-11-18" }, pages: [{ id: "p", name: "P", children: [{ id: "c", type: "frame", codeConnect: { module: "ui", export: "Card" } }] }] };
  assert.ok(checkCodeConnect(doc));
  doc.pages[0].children[0].reusable = true;
  assert.equal(checkCodeConnect(doc), null);
});
