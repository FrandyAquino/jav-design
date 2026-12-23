import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compile } from "tailwindcss";
import { exportHtmlTailwind, exportReact, fontTokens, themeCss } from "../../../src/core/export/exportReact.ts";
import type { JavDocument, JavNode, Variable } from "../../../src/core/model/types.ts";

/**
 * Issue #29: dos variables cuyos nombres se normalizan igual (`color.brand` y `color-brand`) son tokens distintos
 * y cada una necesita su propia custom property en el tema, las clases, los alias, los modos y las reglas responsive.
 */
function docWith(variables: Record<string, Variable>, children: JavNode[], extra: Partial<JavDocument> = {}): JavDocument {
  const now = "2026-12-01T00:00:00.000Z";
  return {
    format: "jav",
    version: 2,
    name: "Tokens",
    variables,
    pages: [{ id: "p1", name: "Página", children: [{ id: "screen", type: "frame", name: "Pantalla", width: 400, height: 300, layout: "vertical", children }] }],
    meta: { createdWith: "Jav Design", createdAt: now, updatedAt: now },
    ...extra,
  };
}

const rect = (id: string, props: Partial<JavNode>): JavNode => ({ id, type: "rectangle", name: id, width: 40, height: 40, ...props }) as JavNode;
const color = (value: string): Variable => ({ type: "color", value });
const number = (value: number): Variable => ({ type: "number", value });
const text = (value: string): Variable => ({ type: "string", value });

const RED = "#ff0000";
const BLUE = "#0000ff";
const brandDoc = () =>
  docWith({ "color.brand": color(RED), "color-brand": color(BLUE) }, [rect("rojo", { fill: "$color.brand" }), rect("azul", { fill: "$color-brand" })]);

/** Custom properties de un bloque del tema (`@theme`, `:root` o el selector dado); falla si alguna se declara dos veces. */
function declarations(css: string, selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {\n`);
  assert.ok(start >= 0, `falta el bloque ${selector}:\n${css}`);
  const out = new Map<string, string>();
  for (const [, prop, value] of css.slice(start, css.indexOf("\n}", start)).matchAll(/^\s*(--[\w-]+): (.*);$/gm)) {
    assert.ok(!out.has(prop), `${prop} se declara dos veces en ${selector}`);
    out.set(prop, value);
  }
  return out;
}

/** Clases del elemento con ese `data-layer`. */
function classesOf(markup: string, name: string): string[] {
  const tag = [...markup.matchAll(/<\w+ [^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`data-layer="${name}"`));
  assert.ok(tag, `falta la capa ${name}:\n${markup}`);
  return /class(?:Name)?="([^"]*)"/.exec(tag)![1].split(" ");
}

const layerExports = (doc: JavDocument) => {
  const react = exportReact(doc, "screen", { layerAttrs: "names" });
  const html = exportHtmlTailwind(doc, { ids: ["screen"] }, { layerAttrs: "names" });
  return [
    { format: "React", markup: react.tsx, css: react.css },
    { format: "HTML", markup: html.html, css: html.css },
  ];
};

const TAILWIND_CSS = readFileSync(fileURLToPath(import.meta.resolve("tailwindcss/index.css")), "utf8");

/** Compila el tema con Tailwind v4 de verdad y da el valor final de `property` para una clase, con sus `var()` resueltos. */
async function compiledValue(theme: string, cls: string, property: string): Promise<string> {
  const compiler = await compile(`@import "tailwindcss";\n${theme}`, {
    loadStylesheet: async (id, base) => ({ path: id, base, content: TAILWIND_CSS }),
  });
  const css = compiler.build([cls]);
  const rule = css.slice(css.indexOf(`  .${cls} {`)).split("}")[0];
  const values = [...rule.matchAll(new RegExp(`^\\s*${property}: (.*);$`, "gm"))].map((m) => m[1]);
  assert.equal(values.length, 1, `${cls} debe fijar ${property} una vez:\n${rule}`);
  return values[0].replace(/var\((--[\w-]+)\)/g, (_, prop: string) => {
    const declared = [...css.matchAll(new RegExp(`^\\s*${prop}: (.*);$`, "gm"))].map((m) => m[1]);
    assert.equal(declared.length, 1, `${prop} debe declararse una vez`);
    return declared[0];
  });
}

test("dos colores con el mismo nombre normalizado conservan cada uno su color al compilar React y HTML", async () => {
  for (const { format, markup, css } of layerExports(brandDoc())) {
    const colors: string[] = [];
    for (const layer of ["rojo", "azul"]) {
      const bg = classesOf(markup, layer).filter((c) => c.startsWith("bg-"));
      assert.equal(bg.length, 1, format);
      colors.push(await compiledValue(css, bg[0], "background-color"));
    }
    assert.deepEqual(colors, [RED, BLUE], format);
  }
});

test("la asignación no depende del orden de las variables ni de las capas", () => {
  const doc = brandDoc();
  const swapped = brandDoc();
  swapped.variables = Object.fromEntries(Object.entries(swapped.variables).reverse());
  swapped.pages[0].children[0].children!.reverse();
  assert.equal(themeCss(swapped), themeCss(doc));
  for (const [i, out] of layerExports(doc).entries()) {
    assert.notDeepEqual(classesOf(out.markup, "rojo"), classesOf(out.markup, "azul"), out.format);
    for (const layer of ["rojo", "azul"]) assert.deepEqual(classesOf(layerExports(swapped)[i].markup, layer), classesOf(out.markup, layer));
  }
});

test("el nombre libre no pisa a una tercera variable y los nombres únicos no cambian", () => {
  const theme = declarations(
    themeCss(docWith({ "color.brand": color(RED), "color-brand": color(BLUE), "color.brand.v2": color("#00ff00"), "color.brand.2": color("#ffff00"), ink: color("#111111") }, [])),
    "@theme",
  );
  assert.equal(theme.get("--color-color-brand-v2"), "#00ff00");
  assert.equal(theme.get("--color-color-brand-2"), "#ffff00");
  assert.equal(theme.get("--color-ink"), "#111111");
  assert.equal(theme.get("--color-color-brand"), BLUE);
  assert.equal(theme.get("--color-color-brand-v3"), RED);
});

test("chocan también los prefijos que se quitan del nombre y las variables de texto con las de un namespace", () => {
  const css = themeCss(
    docWith(
      {
        "radius.md": number(8), "round.md": number(12),
        "space.md": number(16), "spacing.md": number(20),
        "text.size.h1": number(30), "font.size.h1": number(32),
        "text.weight.b": number(600), "font.weight.b": number(700),
        "text.leading.t": number(1.1), "font.leading.t": number(1.2),
        "text.tracking.t": number(1), "font.tracking.t": number(2),
        brand: color(RED), "color.brand": text("texto"),
        "a.b": number(1), a_b: number(2), "A.B": number(3),
      },
      [],
    ),
  );
  const values = [...declarations(css, "@theme").values(), ...declarations(css, ":root").values()];
  assert.deepEqual(values.sort(), ["8px", "12px", "16px", "20px", "30px", "32px", "600", "700", "1.1", "1.2", "1px", "2px", RED, '"texto"', "1px", "2px", "3px"].sort());
  // Y ninguna se declara en los dos bloques a la vez.
  for (const prop of declarations(css, ":root").keys()) assert.ok(!declarations(css, "@theme").has(prop), prop);
});

test("cada tipo de utilidad usa el token de su variable", async () => {
  const doc = docWith(
    {
      "radius.md": number(8), "round.md": number(12),
      "space.x": number(16), "spacing.x": number(20),
      "text.size.h1": number(30), "font.size.h1": number(32),
      "text.weight.b": number(600), "font.weight.b": number(700),
      "text.leading.t": number(1.1), "font.leading.t": number(1.2),
      "text.tracking.t": number(1), "font.tracking.t": number(2),
      "z.w": number(5), "z-w": number(6),
    },
    [
      { id: "a", type: "frame", name: "a", layout: "horizontal", width: 40, height: 40, gap: "$space.x", radius: "$radius.md", padding: "$z.w" },
      { id: "b", type: "frame", name: "b", layout: "horizontal", width: 40, height: 40, gap: "$spacing.x", radius: "$round.md", padding: "$z-w" },
      { id: "ta", type: "text", name: "ta", text: "A", fontSize: "$text.size.h1", fontWeight: "$text.weight.b", lineHeight: "$text.leading.t", letterSpacing: "$text.tracking.t" },
      { id: "tb", type: "text", name: "tb", text: "B", fontSize: "$font.size.h1", fontWeight: "$font.weight.b", lineHeight: "$font.leading.t", letterSpacing: "$font.tracking.t" },
    ],
  );
  const expected: [layer: string, prefix: RegExp, property: string, value: string][] = [
    ["a", /^gap-/, "gap", "16px"], ["b", /^gap-/, "gap", "20px"],
    ["a", /^rounded-/, "border-radius", "8px"], ["b", /^rounded-/, "border-radius", "12px"],
    ["ta", /^text-(?!\[)/, "font-size", "30px"], ["tb", /^text-(?!\[)/, "font-size", "32px"],
    ["ta", /^leading-/, "line-height", "1.1"], ["tb", /^leading-/, "line-height", "1.2"],
    ["ta", /^tracking-/, "letter-spacing", "1px"], ["tb", /^tracking-/, "letter-spacing", "2px"],
    ["ta", /^font-/, "font-weight", "600"], ["tb", /^font-/, "font-weight", "700"],
  ];
  for (const { format, markup, css } of layerExports(doc)) {
    for (const [layer, prefix, property, value] of expected) {
      const cls = classesOf(markup, layer).find((c) => prefix.test(c));
      assert.ok(cls, `${format}: ${layer} sin ${prefix}`);
      const actual = await compiledValue(css, cls, property);
      assert.equal(actual, value, `${format}: ${cls}`);
    }
    const root = declarations(css, ":root");
    for (const [layer, value] of [["a", "5px"], ["b", "6px"]]) {
      const padding = classesOf(markup, layer).map((c) => /^p-\[var\((--[\w-]+)\)\]$/.exec(c)?.[1]).find(Boolean);
      assert.equal(root.get(padding!), value, format);
    }
  }
});

const MODES = { themes: [{ id: "modo", name: "Modo", modes: [{ id: "claro", name: "Claro" }, { id: "oscuro", name: "Oscuro" }] }] };

test("alias y modos apuntan a la misma custom property que la variable", () => {
  const css = themeCss(
    docWith(
      {
        "color.brand": { type: "color", value: RED, axis: "modo", values: { oscuro: "#880000" } },
        "color-brand": { type: "color", value: BLUE, axis: "modo", values: { oscuro: "#000088" } },
        "alias.rojo": color("$color.brand"),
        "alias.azul": color("$color-brand"),
      },
      [],
      MODES,
    ),
  );
  const base = declarations(css, "@theme");
  const dark = declarations(css, '[data-theme-modo="oscuro"], .dark');
  const follow = (block: Map<string, string>, alias: string) => block.get(/^var\((--[\w-]+)\)$/.exec(block.get(alias) ?? "")?.[1] ?? "");
  assert.equal(follow(base, "--color-alias-rojo"), RED);
  assert.equal(follow(base, "--color-alias-azul"), BLUE);
  assert.equal(follow(dark, "--color-alias-rojo"), "#880000");
  assert.equal(follow(dark, "--color-alias-azul"), "#000088");
});

test("las reglas responsive usan la misma custom property en todos los rangos", () => {
  const doc = docWith(
    { "color.brand": color(RED), "color-brand": color(BLUE), "space.md": number(16), "spacing.md": number(20) },
    [
      { id: "rojo", type: "frame", name: "rojo", layout: "horizontal", width: 40, height: 40, fill: "$color.brand", gap: "$space.md", breakpoints: { mobile: { fill: "$color-brand", gap: "$spacing.md" } } },
    ],
  );
  doc.pages[0].children[0].responsive = { enabled: true };
  for (const { format, css } of layerExports(doc)) {
    const theme = declarations(css, "@theme");
    const used = (prop: string) => [...css.matchAll(new RegExp(`[;{]${prop}:var\\((--[\\w-]+)\\)!important`, "g"))].map((m) => theme.get(m[1]));
    assert.deepEqual(used("background"), [RED, RED, BLUE], format);
    assert.deepEqual(used("gap"), ["16px", "16px", "20px"], format);
  }
});

test("el token de una familia no pisa el nombre asignado a una variable", () => {
  const doc = docWith({ "font.roboto": text("a"), "font-roboto": text("b"), "font.roboto-font": text("c") }, [
    { id: "t", type: "text", name: "t", text: "Hola", fontFamily: "Roboto" },
  ]);
  const css = themeCss(doc);
  const vars = declarations(css, ":root");
  assert.deepEqual([...vars.values()].sort(), ['"a"', '"b"', '"c"']);
  assert.ok(!vars.has(`--font-${fontTokens(doc).get("roboto")!.slug}`));
});
