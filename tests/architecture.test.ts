import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

// Reglas de dependencias entre capas (ver CLAUDE.md › Arquitectura). Si una falla, el import va en la
// dirección prohibida: mueve el código a la capa correcta en vez de relajar la regla.

const ROOT = resolve(import.meta.dirname, "..");
const SRC = join(ROOT, "src");

/** Capa de un archivo: core, server o editor/<subcapa>. */
function layerOf(file: string): string {
  const [top, sub] = relative(SRC, file).split("/");
  if (top !== "editor") return top!;
  return ["app", "features", "state", "services", "ui", "lib"].includes(sub!) ? `editor/${sub}` : "editor/entry";
}

/** Qué capas puede importar cada una (además de sí misma). */
const ALLOWED: Record<string, string[]> = {
  core: [],
  server: ["core"],
  "editor/lib": ["core"],
  "editor/ui": ["core", "editor/lib", "editor/state"],
  "editor/state": ["core", "editor/lib", "editor/services"],
  "editor/services": ["core", "editor/lib", "editor/state"],
  "editor/features": ["core", "editor/lib", "editor/ui", "editor/state", "editor/services"],
  "editor/app": ["core", "editor/lib", "editor/ui", "editor/state", "editor/services", "editor/features"],
  "editor/entry": ["core", "editor/lib", "editor/ui", "editor/state", "editor/services", "editor/features", "editor/app"],
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = join(dir, e.name);
    if (e.isDirectory()) return e.name === "public" ? [] : sources(full);
    return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

const IMPORT = /(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g;

test("cada capa solo importa de las capas que tiene permitidas", () => {
  const violations: string[] = [];
  for (const file of sources(SRC)) {
    const from = layerOf(file);
    for (const [, spec] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const target = resolve(dirname(file), spec!);
      if (!target.startsWith(SRC)) continue;
      const to = layerOf(target);
      if (to !== from && !ALLOWED[from]!.includes(to)) violations.push(`${relative(ROOT, file)} (${from}) → ${relative(ROOT, target)} (${to})`);
    }
  }
  assert.deepEqual(violations, []);
});

// desktop/ (proceso principal de Electron): importa core y servidor (main.ts ya usa server/agents y server/storage),
// nunca el editor (hablan por HTTP/WS como cualquier cliente), scripts/ ni tests/. Y nada de src/ importa desktop/.
const DESKTOP = join(ROOT, "desktop");
const DESKTOP_ALLOWED = [DESKTOP, join(SRC, "core"), join(SRC, "server")];
const inside = (dir: string, file: string) => file === dir || file.startsWith(dir + "/");

test("desktop/ solo importa desktop/, src/core y src/server", () => {
  const violations: string[] = [];
  const files = sources(DESKTOP);
  assert.ok(files.some((f) => f.endsWith("/main.ts")), "desktop/main.ts existe y se revisa");
  for (const file of files) {
    for (const [, spec] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      const target = resolve(dirname(file), spec!);
      if (!DESKTOP_ALLOWED.some((dir) => inside(dir, target))) violations.push(`${relative(ROOT, file)} → ${relative(ROOT, target)}`);
    }
  }
  assert.deepEqual(violations, []);
});

test("src/ no importa desktop/", () => {
  const violations: string[] = [];
  for (const file of sources(SRC)) {
    for (const [, spec] of readFileSync(file, "utf8").matchAll(IMPORT)) {
      if (inside(DESKTOP, resolve(dirname(file), spec!))) violations.push(relative(ROOT, file));
    }
  }
  assert.deepEqual(violations, []);
});

test("core no depende de Node, del DOM ni de React", () => {
  const offenders = sources(join(SRC, "core")).filter((file) =>
    // Solo imports reales (inicio de línea): el export React genera `import … from "lucide-react"` como texto.
    /^import\s[^\n]*from\s+["'](?:node:|react|react-dom|ws|lucide-react)/m.test(readFileSync(file, "utf8")),
  );
  assert.deepEqual(offenders.map((f) => relative(ROOT, f)), []);
});

test("las pruebas viven en tests/, no junto al código", () => {
  assert.deepEqual(sources(SRC).filter((f) => f.endsWith(".test.ts")).map((f) => relative(ROOT, f)), []);
});

// Spec 033 · D5: Lucide entero, Phosphor y Material fuera del chunk de entrada del editor.
test("el editor no importa lucide-react entero ni dynamicIconImports", () => {
  const offenders = sources(join(SRC, "editor")).filter((file) => {
    const text = readFileSync(file, "utf8");
    return /import\s+\*\s+as\s+\w+\s+from\s+["']lucide-react["']/.test(text) || /["']lucide-react\/dynamicIconImports["']/.test(text);
  });
  assert.deepEqual(offenders.map((f) => relative(ROOT, f)), []);
});

test("nadie importa @phosphor-icons/* ni @material-symbols/* desde src/", () => {
  const offenders = sources(SRC).filter((file) => /^\s*(?:import|export)\b[^\n]*["']@(?:phosphor-icons|material-symbols)\//m.test(readFileSync(file, "utf8")) || /import\(\s*["']@(?:phosphor-icons|material-symbols)\//.test(readFileSync(file, "utf8")));
  assert.deepEqual(offenders.map((f) => relative(ROOT, f)), []);
});

test("solo iconsets/index.gen.ts referencia fragmentos y catálogos de iconos, y solo con import()", () => {
  const ICONSET_FILE = /["'][^"']*\b(?:lucide|material|phosphor)\.(?:\d+|names)\.gen(?:\.ts)?["']/g;
  const violations: string[] = [];
  for (const file of sources(SRC)) {
    const text = readFileSync(file, "utf8");
    const isIndex = relative(SRC, file) === "core/render/iconsets/index.gen.ts";
    for (const m of text.matchAll(ICONSET_FILE)) {
      const before = text.slice(Math.max(0, m.index! - 12), m.index);
      if (!isIndex || !/import\(\s*$/.test(before)) violations.push(`${relative(ROOT, file)}: ${m[0]}`);
    }
  }
  assert.deepEqual(violations, []);
});
