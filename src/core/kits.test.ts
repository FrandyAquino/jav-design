import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "./exportReact.ts";
import { importKit, KIT_IDS, kitDocument } from "./kits/index.ts";
import { applyOps } from "./ops.ts";
import { expandInstance, findResolved } from "./resolve.ts";
import { starterDocument } from "./starter.ts";
import { walk } from "./tree.ts";

test("cada kit tiene ids únicos y todas sus instancias resuelven", () => {
  for (const id of KIT_IDS) {
    const doc = kitDocument(id, id);
    const seen = new Set<string>();
    walk(doc.children, (n) => {
      assert.ok(!seen.has(n.id), `${id}: id repetido ${n.id}`);
      seen.add(n.id);
      if (n.type === "instance") assert.ok(expandInstance(doc, n), `${id}: instancia rota ${n.id}`);
    });
  }
});

test("las variables usadas por los kits existen", () => {
  for (const id of KIT_IDS) {
    const doc = kitDocument(id, id);
    walk(doc.children, (n) => {
      for (const v of Object.values(n)) {
        if (typeof v === "string" && v.startsWith("$")) assert.ok(doc.variables[v.slice(1)], `${id}: falta ${v} en ${n.id}`);
      }
    });
  }
});

test("importar shadcn en el documento Jav añade variables y no se puede repetir", () => {
  const doc = starterDocument();
  const kit = importKit(doc, "shadcn");
  assert.ok(kit.variables.primary);
  assert.ok(!("jav.violet" in kit.variables));
  const next = applyOps({ ...doc, variables: { ...doc.variables, ...kit.variables } }, kit.ops).doc;
  assert.ok(findResolved(next, "sh-demo-login/sh-button-label"));
  assert.throws(() => importKit(next, "shadcn"), /ya está/);
});

test("export React usa componentes con props y tokens de shadcn", () => {
  const out = exportReact(kitDocument("shadcn", "x"), "sh-demo");
  assert.match(out.tsx, /export function ShadcnButtonDefault\(\{ label = "Botón"/);
  assert.match(out.tsx, /<ShadcnButtonDefault label="Entrar"/);
  assert.match(out.tsx, /bg-primary/);
  assert.match(out.tsx, /text-muted-foreground/);
  assert.match(out.css, /--color-primary: #171717;/);
  assert.match(out.css, /--radius-xl: 14px;/);
  assert.doesNotMatch(out.tsx, /\$[a-z]/);
});
