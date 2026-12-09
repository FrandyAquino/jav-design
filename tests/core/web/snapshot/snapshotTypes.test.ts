import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { WEB_LIMITS, WEB_MAX_COORD } from "../../../../src/core/web/webTree.ts";
import {
  SNAPSHOT_CAPTURE_PARAMS,
  SNAPSHOT_LIMITS,
  SNAPSHOT_STYLE_INDEX,
  SNAPSHOT_STYLES,
  SNAPSHOT_RECORDED_STYLE_COUNT,
  SnapshotError,
  type SnapshotLayout,
  snapshotStyle,
} from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { V2_FALLBACK_REASONS, EXTRACTOR_MODES, DEFAULT_EXTRACTOR_MODE } from "../../../../src/server/web/captureSource.ts";
import { RECORDING_LIMITS, REDACTION_PREFIX, SNAPSHOT_RECORDING_DIR, SNAPSHOT_RECORDING_FORMAT, redactSecret, redactSnapshot } from "../../../../scripts/web-capture/record-snapshots.ts";
import { FIXTURE_ROOT } from "../../../../scripts/web-capture/fixtureServer.ts";

// Contrato del extractor v2 (spec 066 · F1-T1): la lista fija de propiedades, los topes y los snapshots grabados
// que usan F1-T8/F1-T9. Sin navegador ni red: los JSON se graban aparte con `scripts/web-capture/record-snapshots.ts`.

/**
 * Lista blanca de longhands CSS (CSSWG, propiedades de las que Chrome da valor computado). Una entrada de
 * `SNAPSHOT_STYLES` fuera de aquí hay que justificarla: añadirla a esta lista es una decisión, no un trámite.
 */
const LONGHANDS = new Set([
  "accent-color", "align-content", "align-items", "align-self", "appearance", "aspect-ratio",
  "backdrop-filter", "backface-visibility", "background-attachment", "background-blend-mode", "background-clip",
  "background-color", "background-image", "background-origin", "background-position-x", "background-position-y",
  "background-repeat", "background-size",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-left-radius", "border-top-right-radius", "border-bottom-right-radius", "border-bottom-left-radius",
  "border-collapse", "border-image-source", "bottom", "box-shadow", "box-sizing", "caret-color", "clip", "clip-path",
  "color", "column-count", "column-gap", "content", "content-visibility", "cursor", "direction", "display", "fill",
  "filter", "flex-basis", "flex-direction", "flex-grow", "flex-shrink", "flex-wrap", "float",
  "font-family", "font-feature-settings", "font-kerning", "font-size", "font-stretch", "font-style",
  "font-variant-caps", "font-variant-numeric", "font-variation-settings", "font-weight",
  "grid-auto-flow", "grid-template-columns", "grid-template-rows", "height", "isolation", "justify-content",
  "justify-items", "justify-self", "left", "letter-spacing", "line-height", "list-style-position",
  "list-style-type", "margin-top", "margin-right", "margin-bottom", "margin-left", "mask-image",
  "max-height", "max-width", "min-height", "min-width", "mix-blend-mode", "object-fit", "object-position",
  "opacity", "order", "outline-color", "outline-offset", "outline-style", "outline-width",
  "overflow-wrap", "overflow-x", "overflow-y", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "pointer-events", "position", "right", "rotate", "row-gap", "scale", "stroke", "stroke-width",
  "table-layout", "text-align", "text-decoration-color", "text-decoration-line", "text-decoration-style",
  "text-indent", "text-overflow", "text-shadow", "text-transform", "text-wrap-mode", "top", "transform",
  "transform-origin", "transform-style", "translate", "vertical-align", "visibility", "white-space-collapse",
  "width", "word-break", "word-spacing", "writing-mode", "z-index",
  // Prefijada sin equivalente estándar; Chrome la computa (contraseñas por CSS, C2).
  "-webkit-text-security",
]);

/**
 * Shorthands conocidos: ninguno puede estar en la lista. `white-space` lo es desde CSS Text 4, pero se pide a
 * propósito (excepción abajo).
 */
const SHORTHANDS = new Set([
  "all", "animation", "background", "background-position", "border", "border-block", "border-bottom",
  "border-color", "border-image", "border-inline", "border-left", "border-radius", "border-right", "border-style",
  "border-top", "border-width", "column-rule", "columns", "container", "flex", "flex-flow", "font",
  "font-variant", "gap", "grid", "grid-area", "grid-column", "grid-row", "grid-template", "inset", "list-style",
  "margin", "mask", "outline", "overflow", "padding", "place-content", "place-items", "place-self",
  "scroll-margin", "scroll-padding", "text-decoration", "text-emphasis", "text-wrap", "transition", "white-space",
]);

/**
 * Excepción documentada: `white-space` es shorthand de `white-space-collapse` + `text-wrap-mode` en CSS Text 4,
 * pero Chrome lo acepta en `computedStyles` y lo serializa como la palabra clave de siempre (`normal`, `pre`,
 * `nowrap`…), que es justo lo que usa el colapso de espacios de v1. Sus dos longhands exigirían Chrome ≥ 130 y,
 * en un motor que no las conozca, tumbarían **toda** la llamada. La spec (D2) la pide; el grabador comprueba que
 * Chrome la acepta.
 */
const SERIALIZED_SHORTHANDS = new Set(["white-space"]);

test("SNAPSHOT_STYLES: ≤ 78 longhands en minúsculas, sin duplicados, sin `--` ni shorthands", () => {
  assert.ok(SNAPSHOT_STYLES.length <= 78, `${SNAPSHOT_STYLES.length} propiedades`);
  assert.equal(new Set(SNAPSHOT_STYLES).size, SNAPSHOT_STYLES.length, "duplicados");
  for (const p of SNAPSHOT_STYLES) {
    assert.ok(!p.startsWith("--"), `${p}: una variable CSS tumba la llamada`);
    assert.match(p, /^-?[a-z]+(?:-[a-z]+)*$/, `${p}: nombre no válido`);
    if (SERIALIZED_SHORTHANDS.has(p)) continue;
    assert.ok(!SHORTHANDS.has(p), `${p} es shorthand`);
    assert.ok(LONGHANDS.has(p), `${p} no está en la lista blanca de longhands`);
  }
});

test("SNAPSHOT_STYLES contiene lo que necesitan geometría, campos y contraseñas", () => {
  for (const p of ["transform", "transform-origin", "-webkit-text-security", "overflow-x", "overflow-y", "z-index", "position", "display", "visibility", "opacity"] as const) {
    assert.ok((SNAPSHOT_STYLES as readonly string[]).includes(p), p);
  }
});

test("índice de estilos y parámetros de captura coinciden con la lista", () => {
  SNAPSHOT_STYLES.forEach((p, i) => assert.equal(SNAPSHOT_STYLE_INDEX[p], i));
  assert.deepEqual([...SNAPSHOT_CAPTURE_PARAMS.computedStyles], [...SNAPSHOT_STYLES]);
  assert.equal(SNAPSHOT_CAPTURE_PARAMS.includeDOMRects, true);
  assert.equal(SNAPSHOT_CAPTURE_PARAMS.includePaintOrder, true);
  assert.ok(Object.isFrozen(SNAPSHOT_CAPTURE_PARAMS) && Object.isFrozen(SNAPSHOT_STYLE_INDEX));
});

test("snapshotStyle lee por nombre y devuelve «» si falta", () => {
  const row = SNAPSHOT_STYLES.map((p) => (p === "color" ? "rgb(1, 2, 3)" : ""));
  const layout = { styles: [row, []] } as unknown as SnapshotLayout;
  assert.equal(snapshotStyle(layout, 0, "color"), "rgb(1, 2, 3)");
  assert.equal(snapshotStyle(layout, 0, "display"), "");
  assert.equal(snapshotStyle(layout, 1, "color"), "");
  assert.equal(snapshotStyle(layout, 9, "color"), "");
});

test("SNAPSHOT_LIMITS: los topes de la spec (C1, C4, D2, D6)", () => {
  assert.equal(SNAPSHOT_LIMITS.maxBytes, 32 * 1024 * 1024);
  assert.equal(SNAPSHOT_LIMITS.maxElements, 50_000);
  assert.equal(SNAPSHOT_LIMITS.maxStrings, 2_000_000);
  assert.ok(SNAPSHOT_LIMITS.maxStringChars <= 1024 * 1024);
  assert.equal(SNAPSHOT_LIMITS.maxCoord, WEB_MAX_COORD);
  assert.equal(SNAPSHOT_LIMITS.maxVisited, WEB_LIMITS.maxVisited);
  assert.equal(SNAPSHOT_LIMITS.maxSvgTargets, WEB_LIMITS.maxSvgs);
  assert.equal(WEB_LIMITS.maxSvgs, 300);
  assert.equal(SNAPSHOT_LIMITS.maxTopLayerTargets, 8);
  assert.equal(SNAPSHOT_LIMITS.maxHelperChars, 4_000_000);
  assert.ok(SNAPSHOT_LIMITS.maxTreeChars <= 4_000_000);
  assert.equal(SNAPSHOT_LIMITS.workerMs, 5000);
  assert.equal(SNAPSHOT_LIMITS.workerMaxOldGenerationMb, 512);
  assert.equal(SNAPSHOT_LIMITS.workerMaxYoungGenerationMb, 64);
  assert.equal(SNAPSHOT_LIMITS.workerStackMb, 4);
  for (const v of Object.values(SNAPSHOT_LIMITS)) assert.ok(Number.isSafeInteger(v) && v > 0);
});

test("SnapshotError lleva su código y texto fijo", () => {
  const e = new SnapshotError("contract", "forma inesperada");
  assert.ok(e instanceof Error);
  assert.equal(e.code, "contract");
  assert.equal(e.name, "SnapshotError");
});

test("captureSource: catálogos cerrados de modos y motivos de reserva (D5)", () => {
  assert.deepEqual([...EXTRACTOR_MODES], ["v1", "v2", "auto"]);
  assert.equal(DEFAULT_EXTRACTOR_MODE, "auto");
  assert.deepEqual([...V2_FALLBACK_REASONS], ["disabled", "tooManyElements", "preferV1", "cdpError", "tooBig", "contract", "workerUnavailable", "workerTimeout", "workerMemory", "treeInvalid", "selectorMap"]);
  assert.ok(Object.isFrozen(V2_FALLBACK_REASONS) && Object.isFrozen(EXTRACTOR_MODES));
});

// ─── Grabaciones ────────────────────────────────────────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const isRec = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const manifest = JSON.parse(readFileSync(join(FIXTURE_ROOT, "manifest.json"), "utf8")) as Record<string, Json>;
const SECRETS = Object.values(manifest).flatMap((e) => (Array.isArray(e.secrets) ? e.secrets.filter((s): s is string => typeof s === "string") : []));
const FILES = readdirSync(SNAPSHOT_RECORDING_DIR).filter((f) => f.endsWith(".json")).sort();
const read = (name: string): Json => JSON.parse(readFileSync(join(SNAPSHOT_RECORDING_DIR, `${name}.json`), "utf8")) as Json;
const snap = (r: Json) => r.snapshot as { documents: Json[]; strings: string[] };
const meta = (r: Json) => r.meta as Json;

test("hay una grabación por fixture del manifiesto (más estado-vivo.origen)", () => {
  // `liveOnly` (spec 066 · F2-T14) necesita la sesión del navegador en vivo: el grabador headless no lo graba.
  const expected = [...Object.keys(manifest).filter((k) => !k.startsWith("$") && manifest[k]?.liveOnly !== true), "estado-vivo.origen"].map((n) => `${n}.json`).sort();
  assert.deepEqual(FILES, expected);
});

test("las grabaciones respetan los topes de tamaño", () => {
  assert.equal(RECORDING_LIMITS.maxFileBytes, 512 * 1024);
  assert.equal(RECORDING_LIMITS.maxTotalBytes, 3 * 1024 * 1024);
  let total = 0;
  for (const f of FILES) {
    const size = statSync(join(SNAPSHOT_RECORDING_DIR, f)).size;
    assert.ok(size <= RECORDING_LIMITS.maxFileBytes, `${f}: ${size} B`);
    total += size;
  }
  assert.ok(total <= RECORDING_LIMITS.maxTotalBytes, `total ${total} B`);
});

test("ninguna grabación contiene los secretos del manifiesto", () => {
  assert.ok(SECRETS.length >= 2, "el manifiesto declara los canarios de contraseña");
  for (const f of FILES) {
    const text = readFileSync(join(SNAPSHOT_RECORDING_DIR, f), "utf8");
    for (const s of SECRETS) assert.ok(!text.includes(s), `${f} contiene un secreto`);
  }
});

const inRange = (i: unknown, n: number) => Number.isInteger(i) && (i as number) >= -1 && (i as number) < n;
const rect = (r: unknown) => Array.isArray(r) && (r.length === 0 || (r.length === 4 && r.every((v) => typeof v === "number" && Number.isFinite(v))));

test("las grabaciones tienen la forma cruda esperada (`captureSnapshot` con SNAPSHOT_CAPTURE_PARAMS)", () => {
  for (const f of FILES) {
    const r = read(f.replace(/\.json$/, ""));
    assert.equal(r.format, SNAPSHOT_RECORDING_FORMAT, f);
    const m = meta(r);
    const columns = isRec(m.params) ? m.params.computedStyles : undefined;
    const legacy = Array.isArray(columns) && columns.length === SNAPSHOT_RECORDED_STYLE_COUNT;
    assert.deepEqual(m.params, { ...SNAPSHOT_CAPTURE_PARAMS, computedStyles: legacy ? SNAPSHOT_STYLES.slice(0, SNAPSHOT_RECORDED_STYLE_COUNT) : SNAPSHOT_STYLES }, `${f}: params`);
    assert.match(String(m.chromeVersion), /^\d+\.\d+\.\d+\.\d+$/, `${f}: versión`);
    assert.equal(m.blocked, 0, `${f}: peticiones bloqueadas`);
    assert.ok(r.helper === null || (typeof r.helper === "string" && r.helper.length <= SNAPSHOT_LIMITS.maxHelperChars), `${f}: helper`);
    const { documents, strings } = snap(r);
    assert.ok(Array.isArray(strings) && strings.every((s) => typeof s === "string") && strings.length <= SNAPSHOT_LIMITS.maxStrings, `${f}: strings`);
    assert.ok(Array.isArray(documents) && documents.length >= 1 && documents.length <= SNAPSHOT_LIMITS.maxDocuments, `${f}: documents`);
    const S = strings.length;
    for (const d of documents) {
      assert.ok(isRec(d.nodes) && isRec(d.layout) && isRec(d.textBoxes), `${f}: columnas`);
      const nodes = d.nodes as Record<string, unknown[]>;
      const n = nodes.parentIndex!.length;
      for (const k of ["nodeType", "nodeName", "nodeValue", "backendNodeId", "attributes"]) assert.equal(nodes[k]!.length, n, `${f}: nodes.${k}`);
      nodes.parentIndex!.forEach((p, i) => assert.ok(Number.isInteger(p) && (p as number) < i && (p as number) >= -1, `${f}: parentIndex[${i}]`));
      for (const k of ["nodeName", "nodeValue"]) assert.ok(nodes[k]!.every((s) => inRange(s, S)), `${f}: nodes.${k} fuera de strings`);
      assert.ok(nodes.attributes!.every((a) => Array.isArray(a) && a.length % 2 === 0 && a.every((s) => inRange(s, S))), `${f}: attributes`);
      const layout = d.layout as Record<string, unknown[]>;
      const l = layout.nodeIndex!.length;
      for (const k of ["styles", "bounds", "text", "paintOrders", "offsetRects", "scrollRects", "clientRects"]) assert.equal(layout[k]!.length, l, `${f}: layout.${k}`);
      assert.ok(layout.nodeIndex!.every((i) => Number.isInteger(i) && (i as number) >= 0 && (i as number) < n), `${f}: layout.nodeIndex`);
      assert.ok(layout.styles!.every((row) => Array.isArray(row) && (row.length === 0 || row.length === SNAPSHOT_RECORDED_STYLE_COUNT || row.length === SNAPSHOT_STYLES.length) && row.every((s) => inRange(s, S))), `${f}: layout.styles`);
      assert.ok(layout.bounds!.every(rect) && layout.offsetRects!.every(rect), `${f}: rectángulos`);
      const boxes = d.textBoxes as Record<string, unknown[]>;
      const t = boxes.layoutIndex!.length;
      for (const k of ["bounds", "start", "length"]) assert.equal(boxes[k]!.length, t, `${f}: textBoxes.${k}`);
      boxes.layoutIndex!.forEach((li, k) => {
        assert.ok(Number.isInteger(li) && (li as number) >= 0 && (li as number) < l, `${f}: textBoxes.layoutIndex`);
        const text = strings[layout.text![li as number] as number] ?? "";
        const start = boxes.start![k] as number;
        const len = boxes.length![k] as number;
        assert.ok(start >= 0 && len >= 0 && start + len <= text.length, `${f}: tramo ${k} fuera de su texto`);
      });
    }
  }
});

test("las grabaciones traen lo que prueban F1-T8/F1-T9", () => {
  const strOf = (r: Json, i: number) => snap(r).strings[i];
  const rare = (r: Json, key: string) => ((snap(r).documents[0]!.nodes as Json)[key] ?? { index: [], value: [] }) as { index: number[]; value?: number[] };

  const form = read("formulario");
  const values = (rare(form, "inputValue").value ?? []).map((i) => strOf(form, i));
  assert.ok(values.includes("Juan Pérez"), "formulario: valor escrito");
  assert.ok(rare(form, "inputChecked").index.length >= 2, "formulario: casilla y radio marcados");
  assert.ok(rare(form, "optionSelected").index.length >= 1, "formulario: select");
  // `inputValue` trae las contraseñas en claro: el grabador las sustituyó (el enmascarado real es de F1-T4).
  assert.ok(values.some((v) => v?.startsWith(REDACTION_PREFIX)), "formulario: marcador del secreto");
  assert.ok(((meta(form).redactions as Json)["nodes.inputValue"] as number) >= 2);

  const shadow = read("shadow");
  assert.ok((rare(shadow, "shadowRootType").value ?? []).map((i) => strOf(shadow, i)).includes("open"), "shadow: raíz abierta");

  const pseudo = (rare(read("pseudo"), "pseudoType").value ?? []).map((i) => strOf(read("pseudo"), i));
  for (const p of ["before", "after", "marker"]) assert.ok(pseudo.includes(p), `pseudo: ${p}`);

  const tr = read("transform");
  const col = SNAPSHOT_STYLE_INDEX.transform;
  const transforms = ((snap(tr).documents[0]!.layout as Json).styles as number[][]).map((row) => (row.length ? strOf(tr, row[col]!) : ""));
  assert.ok(transforms.filter((t) => t?.startsWith("matrix")).length >= 4, "transform: giros, escala y sesgo como matrix()");

  const vivo = meta(read("estado-vivo")).pageScroll as Json;
  const origen = meta(read("estado-vivo.origen")).pageScroll as Json;
  assert.equal(vivo.y, 500, "estado-vivo: scroll que deja el fixture");
  assert.equal(origen.y, 0, "estado-vivo.origen: scroll en el origen");
  assert.ok(Array.isArray(meta(read("tabla")).reductions) && (meta(read("tabla")).reductions as unknown[]).length === 1, "tabla: reducción anotada");
});

test("redactSnapshot sustituye el secreto sin mover el texto y cuenta dónde aparecía", () => {
  const raw = {
    documents: [{ nodes: { nodeValue: [1, -1], inputValue: { index: [1], value: [0] } }, layout: { text: [-1, 2] } }],
    strings: ["CANARIO-066-CLAVE", "x CANARIO-066-CLAVE y", "otra"],
  };
  const where = redactSnapshot(raw, ["CANARIO-066-CLAVE"]);
  assert.equal(raw.strings[0], redactSecret("CANARIO-066-CLAVE"));
  assert.equal(raw.strings[0]!.length, "CANARIO-066-CLAVE".length);
  assert.equal(raw.strings[1], `x ${redactSecret("CANARIO-066-CLAVE")} y`);
  assert.equal(raw.strings[2], "otra");
  assert.deepEqual(where, { "nodes.nodeValue": 1, "nodes.inputValue": 1 });
  assert.throws(() => redactSecret("corto"));
});
