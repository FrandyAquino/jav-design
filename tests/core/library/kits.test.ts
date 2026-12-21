import assert from "node:assert/strict";
import { test } from "node:test";
import { exportReact } from "../../../src/core/export/exportReact.ts";
import { importKit, KIT_IDS, kitById, kitDocument, kitSections, missingKits } from "../../../src/core/library/kits.ts";
import { applyOps, type Op } from "../../../src/core/operations/ops.ts";
import { expandInstance, findResolved, resolveValue } from "../../../src/core/render/resolve.ts";
import { blankDocument, starterDocument } from "../../../src/core/library/starter.ts";
import { kitInDocument } from "../../../src/core/library/catalog.ts";
import { libraryUnits } from "../../../src/core/library/shared.ts";
import { walk } from "../../../src/core/model/tree.ts";
import type { JavNode } from "../../../src/core/model/types.ts";
import { validateDocument } from "../../../src/core/model/schema.ts";
import { applyVariablesPatch } from "../../../src/core/model/themes.ts";

test("cada kit tiene ids únicos y todas sus instancias resuelven", () => {
  for (const id of KIT_IDS) {
    const doc = kitDocument(id, id);
    const seen = new Set<string>();
    walk(doc.pages[0].children, (n) => {
      assert.ok(!seen.has(n.id), `${id}: id repetido ${n.id}`);
      seen.add(n.id);
      if (n.type === "instance") assert.ok(expandInstance(doc, n), `${id}: instancia rota ${n.id}`);
    });
  }
});

test("las variables usadas por los kits existen", () => {
  for (const id of KIT_IDS) {
    const doc = kitDocument(id, id);
    walk(doc.pages[0].children, (n) => {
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
  const next = applyOps({ ...doc, variables: { ...doc.variables, ...kit.variables } }, kit.batches[0]!).doc;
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
    walk(doc.pages[0].children, (n) => {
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
  assert.ok(starterDocument().pages[0].children.some((n) => n.id === "jav-kit" && n.children?.some((c) => c.id === "jav-section-heading")));
});

test("ningún fontSize/fontWeight/lineHeight/letterSpacing literal de los kits coincide con un token", () => {
  const props = { fontSize: "size", fontWeight: "weight", lineHeight: "leading", letterSpacing: "tracking" } as const;
  for (const [kitId, spec] of Object.entries(TYPE_TOKENS)) {
    walk(kitDocument(kitId, kitId).pages[0].children, (n) => {
      for (const [prop, group] of Object.entries(props)) {
        const v = n[prop as keyof typeof props];
        const values = new Set(Object.values(spec[group]));
        if (typeof v === "number") assert.ok(!values.has(v), `${kitId}: ${n.id} usa ${prop} ${v} sin token`);
      }
    });
  }
});

test("cada sección cabe en un lote normal y el kit completo conserva sus raíces", () => {
  for (const id of KIT_IDS) {
    let doc = blankDocument("x");
    const plan = importKit(doc, id);
    doc = applyVariablesPatch(doc, { variables: plan.variables, themes: plan.themes }).doc;
    for (const ops of plan.batches) {
      const result = applyOps(doc, ops);
      assert.ok(result.changed.length > 0 && result.changed.length <= 2000, id);
      doc = result.doc;
    }
    const roots = doc.pages[0].children;
    assert.deepEqual(roots.map(n => n.id), kitDocument(id, "x").pages[0].children.map(n => n.id));
    for (let i = 1; i < roots.length; i++) {
      assert.ok(roots[i].x! >= roots[i-1].x! + Number(roots[i-1].width), roots[i].id);
    }
  }
});

test("Arc es un solo kit con todas las secciones, ejemplos y alias históricos", () => {
  assert.deepEqual(KIT_IDS.filter(id => id.startsWith("arc")), ["arc"]);
  const arc = kitById("arc")!;
  const doc = kitDocument("arc", "x");
  assert.equal(libraryUnits(doc).length, 398);
  assert.equal(doc.pages[0].children.length, 18);
  assert.ok(findResolved(doc, "arc-ai-demo-chat/arc-block-ai-chat-composer"));
  assert.equal(kitInDocument(doc, "arc"), true);
  assert.throws(() => importKit(doc, "arc"), /ya está/);
  for (const id of ["arc-blocks","arc-ai","arc-ai-plus","arc-forms","arc-charts","arc-special","arc-pages","arc-site"]) {
    assert.equal(kitById(id), arc);
    assert.deepEqual(missingKits(doc, id), []);
  }
  assert.equal(kitById("arc-inventado"), undefined);
});

test("completar Arc conserva las secciones editadas en otra página y omite todas las demos al pedirlo", () => {
  const doc = kitDocument("arc", "Previo");
  doc.pages[0].children = doc.pages[0].children.filter(node => ["arc-kit", "arc-ai-kit", "arc-ai-demo"].includes(node.id));
  doc.pages[0].children[0].name = "Mis controles";
  doc.pages[0].children[0].children!.shift();
  doc.pages.push({ id: "otra", name: "Otra", children: [] });
  assert.equal(kitInDocument(doc, "arc"), false);
  const plan = importKit(doc, "arc", false, 120, "otra");
  assert.equal(plan.batches.length, 7);
  assert.equal(plan.components.length, 398 - 80 - 38);
  assert.deepEqual(plan.variables, {});
  let next = doc;
  for (const ops of plan.batches) next = applyOps(next, ops, {page: "otra"}).doc;
  assert.equal(kitInDocument(next, "arc"), true);
  assert.deepEqual(next.pages[0], doc.pages[0]);
  assert.ok(next.pages[1].children.every(node => node.id.endsWith("-kit")));
  assert.equal(libraryUnits(next).length, 398);
  validateDocument(next);
});

test("una capa separada del ejemplo de Arc no bloquea la importación ni se sobrescribe", () => {
  const doc = blankDocument("Con mi tarjeta");
  doc.pages[0].children = [{ id: "arc-demo-card", type: "frame", name: "Mi tarjeta" }];
  const plan = importKit(doc, "arc");
  const ids = plan.batches.flat().map(op => op.op === "insert" && (op.node as JavNode).id);
  assert.equal(plan.components.length, 398);
  assert.equal(ids.length, 17);
  assert.ok(!ids.includes("arc-demo"));
  assert.match(plan.warnings.join(" "), /Se omitió el ejemplo/);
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
  const n = next.pages[0].children.find((c) => c.id === "lh-txt");
  assert.equal(n?.lineHeight, "$jav.text.leading.tight");
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { id: "lh-bad", type: "text", text: "a", lineHeight: "1.5" } }]));
  assert.throws(() => applyOps(doc, [{ op: "insert", node: { id: "lh-neg", type: "text", text: "a", lineHeight: -1 } }]));
});

test("las plantillas son v2 con una sola «Página 1»", () => {
  for (const doc of [starterDocument(), blankDocument("x"), ...KIT_IDS.map((id) => kitDocument(id, id))]) {
    assert.equal(doc.version, 2);
    assert.deepEqual(
      doc.pages.map((p) => [p.id, p.name]),
      [["page-1", "Página 1"]],
    );
    assert.equal("children" in doc, false);
  }
  assert.equal(blankDocument("x").pages[0].children.length, 0);
});

/** `x` del nodo de una op `insert` del kit. */
const insertX = (op: Op | undefined) => (op?.op === "insert" ? (op.node as { x?: number }).x : undefined);

test("importKit en la página 2 se coloca a la derecha de las raíces de esa página", () => {
  const kitX = kitById("shadcn")?.kit.x ?? 0;
  const doc = starterDocument();
  doc.pages.push({
    id: "pg-two",
    name: "Pantallas",
    children: [{ id: "p2-a", type: "frame", x: 100, y: 0, width: 300, height: 200, children: [] }],
  });
  // Raíces de la página 2: borde derecho 100 + 300 = 400, más el hueco de 50. La página 1 (más ancha) no cuenta.
  const onSecond = insertX(importKit(doc, "shadcn", false, 50, "pg-two").batches[0]![0]);
  assert.equal(onSecond, kitX + 450);
  // Sin pageId se usa la primera página, cuyo borde derecho es distinto.
  const onFirst = insertX(importKit(doc, "shadcn", false, 50).batches[0]![0]);
  assert.equal(typeof onFirst, "number");
  assert.notEqual(onFirst, onSecond);
  // Página vacía: el kit va al origen (dx = 0).
  doc.pages.push({ id: "pg-empty", name: "Vacía", children: [] });
  assert.equal(insertX(importKit(doc, "shadcn", false, 50, "pg-empty").batches[0]![0]), kitX);
  assert.throws(() => importKit(doc, "shadcn", false, 50, "no-existe"), /página "no-existe" no existe/);
});

test("los kits traen Claro y Oscuro y todos sus colores tienen valor oscuro", () => {
  for (const id of KIT_IDS) {
    const kit = kitById(id)!;
    assert.deepEqual([kit.themes[0].id, kit.themes[0].modes.map((m) => m.id)], ["modo", ["claro", "oscuro"]]);
    for (const [name, v] of Object.entries(kit.variables)) {
      if (v.axis !== undefined) assert.ok(kit.themes.some((a) => a.id === v.axis), `${id}: $${name} apunta a un eje que no existe`);
      // Los colores de otros ejes (los acentos de Arc) llegan al modo por alias: `arc.accent` → `arc.oscuro.accent`.
      if (v.type === "color" && (v.axis === undefined || v.axis === "modo")) assert.ok(v.values && Object.hasOwn(v.values, "oscuro"), `${id}: $${name} sin valor oscuro`);
    }
    const doc = kitDocument(id, id);
    assert.deepEqual(doc.themes, kit.themes);
    assert.notEqual(doc.themes, kit.themes);
    validateDocument(doc);
  }
  for (const doc of [starterDocument(), blankDocument("x")]) {
    assert.equal(doc.themes?.[0].id, "modo");
    validateDocument(doc);
  }
});

/** Contraste WCAG entre dos colores #RRGGBB. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("Oscuro de Jav y shadcn cumple AA en texto principal y secundario", () => {
  const dark = (kit: string, name: string) => String(kitById(kit)!.variables[name].values!.oscuro);
  const pairs: [string, string, string][] = [
    ["jav", "jav.ink", "jav.paper"],
    ["jav", "jav.ink", "jav.surface"],
    ["jav", "jav.muted", "jav.surface"],
    ["jav", "jav.muted", "jav.paper"],
    ["shadcn", "foreground", "background"],
    ["shadcn", "muted-foreground", "background"],
    ["shadcn", "muted-foreground", "muted"],
    ["shadcn", "primary-foreground", "primary"],
  ];
  for (const [kit, fg, bg] of pairs) {
    const ratio = contrast(dark(kit, fg), dark(kit, bg));
    assert.ok(ratio >= 4.5, `${kit}: ${fg}/${bg} = ${ratio.toFixed(2)}`);
  }
});

test("importKit: en un documento sin temas devuelve el eje; con otro «Modo» añade los modos que faltan", () => {
  const plain = blankDocument("x");
  delete plain.themes;
  plain.variables = {};
  const first = importKit(plain, "shadcn", false);
  assert.deepEqual(first.themes, { modo: { name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] } });
  assert.deepEqual(first.variables.background, { type: "color", value: "#FFFFFF", axis: "modo", values: { oscuro: "#0A0A0A" } });
  assert.deepEqual(first.warnings, []);

  const other = blankDocument("y");
  other.variables = {};
  other.themes = [{ id: "modo", name: "Modo", modes: [{ id: "oscuro", name: "Oscuro" }, { id: "sepia", name: "Sepia" }] }];
  const second = importKit(other, "shadcn", false);
  assert.deepEqual(second.themes.modo.modes.map((m) => m.id), ["oscuro", "sepia", "claro"]);
  // El primer modo del documento es Oscuro: su valor pasa a `value` y el de Claro a `values`.
  assert.deepEqual(second.variables.background, { type: "color", value: "#0A0A0A", axis: "modo", values: { claro: "#FFFFFF" } });
  const applied = applyVariablesPatch(other, { themes: second.themes, variables: second.variables });
  validateDocument(applied.doc);

  // Con los mismos modos no hay parche de ejes, y las variables existentes no se pisan.
  const same = importKit(blankDocument("w"), "jav", false);
  assert.deepEqual(same.themes, {});
  assert.deepEqual(same.variables, {});
});

test("importKit avisa de los modos que no caben y los quita de los valores", () => {
  const full = blankDocument("z");
  full.variables = {};
  full.themes = [{ id: "modo", name: "Modo", modes: Array.from({ length: 8 }, (_, i) => ({ id: i === 0 ? "claro" : `m${i}`, name: `M ${i}` })) }];
  const r = importKit(full, "shadcn", false);
  assert.deepEqual(r.themes, {});
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /«Oscuro»/);
  assert.deepEqual(r.variables.background, { type: "color", value: "#FFFFFF", axis: "modo" });
});

test("shadcn trae los overlays como componentes con claro y oscuro", () => {
  const doc = kitDocument("shadcn", "x");
  const ids = ["sh-dialog", "sh-alert-dialog", "sh-sheet", "sh-drawer", "sh-popover", "sh-tooltip", "sh-hover-card", "sh-dropdown-menu", "sh-context-menu", "sh-command", "sh-toast"];
  const found = new Map<string, JavNode>();
  walk(doc.pages[0].children, (n) => {
    if (ids.includes(n.id)) found.set(n.id, n);
  });
  for (const id of ids) {
    assert.equal(found.get(id)?.reusable, true, `falta ${id}`);
    assert.match(found.get(id)?.name ?? "", /^shadcn\//);
  }
  assert.equal(doc.variables.popover?.values?.oscuro, "#171717");
  assert.ok(findResolved(doc, "sh-dialog-save/sh-button-label"));
});

test("Arc: los colores de acento siguen al modo y al acento activos", () => {
  const doc = kitDocument("arc", "x");
  assert.deepEqual(doc.themes?.map((a) => a.id), ["modo", "acento"]);
  const at = (modes: Record<string, string>) => resolveValue(doc, "$arc.accent", modes);
  assert.equal(at({}), "#353535");
  assert.equal(at({ acento: "violeta" }), "#7747FF");
  assert.equal(at({ modo: "oscuro", acento: "violeta" }), "#A78BFF");
  assert.equal(at({ modo: "oscuro" }), "#BEBEBE");
  // Nada del kit Arc pisa a shadcn: todas sus variables llevan el prefijo `arc.`.
  assert.ok(Object.keys(kitById("arc")!.variables).every((name) => name.startsWith("arc.")));
});

test("los kits no comparten ids: se pueden importar varios en el mismo documento", () => {
  const owner = new Map<string, string>();
  for (const id of KIT_IDS) {
    const kit = kitById(id)!;
    walk(kitSections(kit).flatMap(section => [section.kit, section.demo, ...(section.screens ?? [])]), (n) => {
      const prev = owner.get(n.id);
      assert.ok(prev === undefined, `${n.id} está en ${prev} y en ${id}`);
      owner.set(n.id, id);
    });
  }
});
