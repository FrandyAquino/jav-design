import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { clipsContent, OVERFLOWS, overflowOf, overflowPatch, scrollAxisOf } from "../../../src/core/model/overflow.ts";
import type { Overflow } from "../../../src/core/model/types.ts";

test("OVERFLOWS en el orden del Inspector", () => {
  assert.deepEqual(OVERFLOWS, ["visible", "hidden", "scroll-y", "scroll-x", "scroll"]);
});

test("overflowOf: ausente, clip y precedencia de overflow", () => {
  assert.equal(overflowOf({ type: "frame" }), "visible");
  assert.equal(overflowOf({}), "visible");
  assert.equal(overflowOf({ type: "frame", clip: true }), "hidden");
  assert.equal(overflowOf({ type: "frame", clip: false }), "visible");
  for (const mode of OVERFLOWS) {
    assert.equal(overflowOf({ type: "frame", overflow: mode }), mode, mode);
    assert.equal(overflowOf({ type: "frame", overflow: mode, clip: true }), mode, `${mode} gana a clip`);
    assert.equal(overflowOf({ type: "instance", overflow: mode }), mode, `instancia ${mode}`);
  }
  assert.equal(overflowOf({ type: "frame", overflow: "visible", clip: true }), "visible");
  // Un valor crudo inválido (documento sin reparar) no manda: cae a clip.
  assert.equal(overflowOf({ type: "frame", overflow: "auto" as Overflow, clip: true }), "hidden");
});

test("overflowOf: el scroll en un nodo que no es frame se lee como hidden", () => {
  for (const type of ["rect", "ellipse", "text", "image", "icon", "group"] as const) {
    for (const mode of ["scroll", "scroll-x", "scroll-y"] as const) assert.equal(overflowOf({ type, overflow: mode }), "hidden", `${type} ${mode}`);
    assert.equal(overflowOf({ type, overflow: "hidden" }), "hidden");
    assert.equal(overflowOf({ type, overflow: "visible", clip: true }), "visible");
  }
  // Sin tipo (patch de override) no se rebaja.
  assert.equal(overflowOf({ overflow: "scroll-y" }), "scroll-y");
});

test("scrollAxisOf y clipsContent", () => {
  assert.equal(scrollAxisOf({ type: "frame" }), null);
  assert.equal(scrollAxisOf({ type: "frame", clip: true }), null);
  assert.equal(scrollAxisOf({ type: "frame", overflow: "hidden" }), null);
  assert.equal(scrollAxisOf({ type: "frame", overflow: "scroll-x" }), "x");
  assert.equal(scrollAxisOf({ type: "frame", overflow: "scroll-y" }), "y");
  assert.equal(scrollAxisOf({ type: "frame", overflow: "scroll" }), "both");
  assert.equal(scrollAxisOf({ type: "text", overflow: "scroll-y" }), null);
  assert.equal(clipsContent({ type: "frame" }), false);
  assert.equal(clipsContent({ type: "frame", clip: false }), false);
  assert.equal(clipsContent({ type: "frame", clip: true }), true);
  assert.equal(clipsContent({ type: "frame", overflow: "scroll-y" }), true);
  assert.equal(clipsContent({ type: "frame", overflow: "visible", clip: true }), false);
  assert.equal(clipsContent({ type: "rect", overflow: "scroll" }), true);
});

test("overflowPatch con inherited visible (por defecto)", () => {
  assert.deepEqual(overflowPatch("visible"), { overflow: null, clip: null });
  assert.deepEqual(overflowPatch("hidden"), { overflow: null, clip: true });
  assert.deepEqual(overflowPatch("scroll-y"), { overflow: "scroll-y", clip: null });
  assert.deepEqual(overflowPatch("scroll-x"), { overflow: "scroll-x", clip: null });
  assert.deepEqual(overflowPatch("scroll"), { overflow: "scroll", clip: null });
  assert.deepEqual(overflowPatch("hidden", "visible"), overflowPatch("hidden"));
});

test("overflowPatch con inherited hidden", () => {
  assert.deepEqual(overflowPatch("visible", "hidden"), { overflow: "visible", clip: null });
  assert.deepEqual(overflowPatch("hidden", "hidden"), { overflow: null, clip: true });
  assert.deepEqual(overflowPatch("scroll-y", "hidden"), { overflow: "scroll-y", clip: null });
  assert.deepEqual(overflowPatch("scroll", "hidden"), { overflow: "scroll", clip: null });
});

test("overflowPatch con inherited scroll", () => {
  for (const inherited of ["scroll", "scroll-x", "scroll-y"] as const) {
    assert.deepEqual(overflowPatch("visible", inherited), { overflow: "visible", clip: null });
    assert.deepEqual(overflowPatch("hidden", inherited), { overflow: "hidden", clip: null });
    assert.deepEqual(overflowPatch("scroll-x", inherited), { overflow: "scroll-x", clip: null });
  }
});

test("overflowPatch aplicado sobre lo heredado da el modo pedido", () => {
  // Simula una instancia: props de la raíz del componente ⊕ patch (null borra).
  const base: Record<Overflow, { clip?: boolean; overflow?: Overflow }> = {
    visible: {}, hidden: { clip: true }, "scroll-x": { overflow: "scroll-x" }, "scroll-y": { overflow: "scroll-y" }, scroll: { overflow: "scroll" },
  };
  for (const inherited of OVERFLOWS) {
    for (const mode of OVERFLOWS) {
      const merged: Record<string, unknown> = { type: "frame", ...base[inherited] };
      for (const [k, v] of Object.entries(overflowPatch(mode, inherited))) {
        if (v === null) delete merged[k];
        else merged[k] = v;
      }
      assert.equal(overflowOf(merged), mode, `${inherited} → ${mode}`);
    }
  }
});

// Guardia (D1): nadie fuera de overflow.ts lee `clip`/`overflow` crudos de un nodo. Solo se buscan lecturas
// `algo.clip` / `algo.overflow` tras un identificador: no asignaciones a estilos CSS (`s.overflow = "hidden"`)
// ni CSS calculado (`getComputedStyle(el).overflow`).
const RAW_READ = /\b[A-Za-z_$][\w$]*\??\.(clip|overflow)\b(?!\s*=(?!=))/g;

/**
 * Excepciones temporales: archivos de otras tareas de la spec 017 que aún leen `clip` crudo y se migran a
 * `overflowOf` en su fase (T6 render, T7 export React, T8 Inspector). Al migrar, quita su línea.
 */
const PENDING: Record<string, string> = {};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}

test("guardia: clip y overflow crudos solo en core/model/overflow.ts", () => {
  const root = new URL("../../../", import.meta.url).pathname;
  const offenders: string[] = [];
  for (const file of sourceFiles(join(root, "src"))) {
    const rel = relative(root, file).split("\\").join("/");
    if (rel.startsWith("src/core/library/") || rel === "src/core/model/overflow.ts" || Object.hasOwn(PENDING, rel)) continue;
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      for (const m of line.matchAll(RAW_READ)) offenders.push(`${rel}:${i + 1}: ${m[0]}`);
    });
  }
  assert.deepEqual(offenders, [], "Lee con overflowOf/scrollAxisOf/clipsContent y escribe con overflowPatch (core/model/overflow.ts)");
});
