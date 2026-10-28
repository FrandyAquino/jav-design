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

type TokenGroup = "size" | "weight" | "leading" | "tracking";
const TYPE_TOKENS: Record<string, { prefix: string } & Record<TokenGroup, Record<string, number>>> = {
  jav: {
    prefix: "jav.text",
    size: { display: 56, h1: 40, h2: 32, h3: 24, h4: 20, lg: 16, body: 14, sm: 13, eyebrow: 12 },
    weight: { regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800 },
    leading: { tight: 1.15, snug: 1.3, normal: 1.4, relaxed: 1.5, loose: 2 },
    tracking: { tight: -0.8, normal: 0, wide: 0.6 },
  },
  shadcn: {
    prefix: "text",
    size: { h1: 36, h2: 30, h3: 24, h4: 20, lg: 18, base: 16, sm: 14, xs: 12 },
    weight: { normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800 },
    leading: { none: 1, tight: 1.25, snug: 1.375, normal: 1.5, relaxed: 1.625, loose: 2 },
    tracking: { h1: -0.9, h2: -0.75, h3: -0.6, h4: -0.5, normal: 0 },
  },
};
const TOKEN_GROUPS: TokenGroup[] = ["size", "weight", "leading", "tracking"];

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
    for (const group of TOKEN_GROUPS) {
      for (const [k, v] of Object.entries(spec[group])) {
        const name = `${spec.prefix}.${group}.${k}`;
        assert.deepEqual([vars[name]?.type, vars[name]?.value], ["number", v], `${kitId}: ${group}.${k}`);
      }
    }
  }
  for (const doc of [starterDocument(), blankDocument("x")]) {
    assert.equal(doc.variables["jav.text.size.h2"]?.value, 32);
    assert.equal(doc.variables["jav.text.weight.semibold"]?.value, 600);
    assert.ok(doc.variables["jav.text.size.h2"]?.description);
    assert.equal(doc.variables["jav.text.leading.tight"]?.value, 1.15);
    assert.equal(doc.variables["jav.text.tracking.wide"]?.value, 0.6);
    for (const [name, v] of Object.entries(doc.variables)) {
      if (/^jav\.text\.(leading|tracking)\./.test(name)) assert.ok(v.description, `${name} sin descripción`);
    }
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

test("ningún fontSize/fontWeight/lineHeight/letterSpacing literal de los kits coincide con un token", () => {
  const props = { fontSize: "size", fontWeight: "weight", lineHeight: "leading", letterSpacing: "tracking" } as const;
  for (const [kitId, spec] of Object.entries(TYPE_TOKENS)) {
    walk(kitDocument(kitId, kitId).children, (n) => {
      for (const [prop, group] of Object.entries(props)) {
        const v = n[prop as keyof typeof props];
        const values = new Set(Object.values(spec[group]));
        if (typeof v === "number") assert.ok(!values.has(v), `${kitId}: ${n.id} usa ${prop} ${v} sin token`);
      }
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

test("lineHeight y letterSpacing aceptan variables en las ops", () => {
  const doc = blankDocument("x");
  const next = applyOps(doc, [
    { op: "insert", node: { id: "lh-txt", type: "text", text: "Hola", lineHeight: "$jav.text.leading.tight", letterSpacing: "$jav.text.tracking.tight" } },
  ]).doc;
  const n = next.children.find((c) => c.id === "lh-txt");
  assert.equal(n?.lineHeight, "$jav.text.leading.tight");
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { id: "lh-bad", type: "text", text: "a", lineHeight: "1.5" } }]));
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { id: "lh-neg", type: "text", text: "a", lineHeight: -1 } }]));
});
