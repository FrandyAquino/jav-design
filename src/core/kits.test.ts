import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "./exportReact.ts";
import { importKit, KIT_IDS, kitById, kitDocument } from "./kits/index.ts";
import { applyOps } from "./ops.ts";
import { expandInstance, findResolved } from "./resolve.ts";
import { blankDocument, starterDocument } from "./starter.ts";
import { walk } from "./tree.ts";
import type { JavNode } from "./types.ts";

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

const TYPE_TOKENS: Record<string, { prefix: string; sizes: Record<string, number>; weights: Record<string, number> }> = {
  jav: {
    prefix: "jav.text",
    sizes: { display: 56, h1: 40, h2: 32, h3: 24, h4: 20, lg: 16, body: 14, sm: 13, eyebrow: 12 },
    weights: { regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800 },
  },
  shadcn: {
    prefix: "text",
    sizes: { h1: 36, h2: 30, h3: 24, h4: 20, lg: 18, base: 16, sm: 14, xs: 12 },
    weights: { normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800 },
  },
};

const SECTION_HEADINGS: Record<string, { id: string; name: string; children: string[] }> = {
  jav: {
    id: "jav-section-heading",
    name: "Jav/Encabezado de sección",
    children: ["jav-sechead-eyebrow", "jav-sechead-title", "jav-sechead-description"],
  },
  shadcn: {
    id: "sh-section-heading",
    name: "shadcn/SectionHeading",
    children: ["sh-section-heading-eyebrow", "sh-section-heading-title", "sh-section-heading-description"],
  },
};

test("los kits traen las variables tipográficas", () => {
  for (const [kitId, spec] of Object.entries(TYPE_TOKENS)) {
    const vars = kitDocument(kitId, kitId).variables;
    for (const [k, v] of Object.entries(spec.sizes)) assert.deepEqual([vars[`${spec.prefix}.size.${k}`]?.type, vars[`${spec.prefix}.size.${k}`]?.value], ["number", v], `${kitId}: size.${k}`);
    for (const [k, v] of Object.entries(spec.weights)) assert.deepEqual([vars[`${spec.prefix}.weight.${k}`]?.type, vars[`${spec.prefix}.weight.${k}`]?.value], ["number", v], `${kitId}: weight.${k}`);
  }
  for (const doc of [starterDocument(), blankDocument("x")]) {
    assert.equal(doc.variables["jav.text.size.h2"]?.value, 32);
    assert.equal(doc.variables["jav.text.weight.semibold"]?.value, 600);
    assert.ok(doc.variables["jav.text.size.h2"]?.description);
  }
});

test("cada kit trae el Encabezado de sección con sus 3 textos", () => {
  for (const [kitId, spec] of Object.entries(SECTION_HEADINGS)) {
    const doc = kitDocument(kitId, kitId);
    let found: JavNode | undefined;
    walk(doc.children, (n) => {
      if (n.id === spec.id) found = n;
    });
    assert.ok(found, `${kitId}: falta ${spec.id}`);
    assert.equal(found.reusable, true);
    assert.equal(found.name, spec.name);
    assert.deepEqual(
      found.children?.map((c) => [c.id, c.type]),
      spec.children.map((id) => [id, "text"]),
    );
    assert.ok(importKit(blankDocument("x"), kitId).components.some((c) => c.id === spec.id));
  }
  assert.ok(starterDocument().children.some((n) => n.id === "jav-kit" && n.children?.some((c) => c.id === "jav-section-heading")));
});

test("ningún fontSize/fontWeight literal de los kits coincide con un token", () => {
  for (const [kitId, spec] of Object.entries(TYPE_TOKENS)) {
    const sizes = new Set(Object.values(spec.sizes));
    const weights = new Set(Object.values(spec.weights));
    walk(kitDocument(kitId, kitId).children, (n) => {
      if (typeof n.fontSize === "number") assert.ok(!sizes.has(n.fontSize), `${kitId}: ${n.id} usa fontSize ${n.fontSize} sin token`);
      if (typeof n.fontWeight === "number") assert.ok(!weights.has(n.fontWeight), `${kitId}: ${n.id} usa fontWeight ${n.fontWeight} sin token`);
    });
  }
});

test("importar cada kit crea menos de 2000 nodos", () => {
  for (const kitId of KIT_IDS) {
    const doc = blankDocument("x");
    const kit = importKit(doc, kitId);
    const next = applyOps({ ...doc, variables: { ...doc.variables, ...kit.variables } }, kit.ops).doc;
    let count = 0;
    walk(next.children, () => {
      count++;
    });
    assert.ok(count > 0 && count < 2000, `${kitId}: ${count} nodos`);
  }
});

test("los nombres del prototipo no son kits", () => {
  for (const id of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
    assert.equal(kitById(id), undefined);
    assert.throws(() => kitDocument(id, "x"), /kit desconocido/);
  }
});
