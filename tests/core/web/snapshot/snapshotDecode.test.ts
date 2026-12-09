import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ASSET_CHARS, finishDecode, planDecode } from "../../../../src/core/web/snapshot/snapshotDecode.ts";
import { readHelper } from "../../../../src/core/web/snapshot/snapshotDecodeHelper.ts";
import { lineTopShift } from "../../../../src/core/web/snapshot/snapshotDecodeText.ts";
import { readSnapshot } from "../../../../src/core/web/snapshot/snapshotRead.ts";
import { SNAPSHOT_LIMITS, SNAPSHOT_STYLES, SnapshotError, type SnapshotStyle } from "../../../../src/core/web/snapshot/snapshotTypes.ts";
import { parseWebTree, WEB_LIMITS, WEB_SECRET_MASK, type WebNode, type WebTree } from "../../../../src/core/web/webTree.ts";
import { webTreeToNode } from "../../../../src/core/web/webImport.ts";

// Orquestador del extractor v2 (spec 066 · F1-T8): paridad con los snapshots grabados (Chrome 158), ayudante hostil,
// topes de v1 y tiempos orientativos. Los snapshots grabados tienen `helper: null` (se grabaron antes del ayudante):
// las pruebas que lo necesitan construyen una respuesta sintética con los ids del plan.

const DIR = join(import.meta.dirname, "../../../fixtures/web-capture/snapshots");
const MANIFEST = join(import.meta.dirname, "../../../fixtures/web-capture/manifest.json");
const FIXTURES = ["dialogo", "estado-vivo", "estado-vivo.origen", "formulario", "fuente-propia", "grid", "popover", "pseudo", "shadow", "tabla", "transform"];

interface Recorded {
  snapshot: { documents: unknown[]; strings: string[] };
  meta: { viewport: { w: number; h: number } };
}
const recorded = (name: string): Recorded => JSON.parse(readFileSync(join(DIR, `${name}.json`), "utf8")) as Recorded;

/** Ayudante sintético bien formado para un plan: SVG mínimos y el `::backdrop` de los fixtures. */
function goodHelper(plan: { svg: readonly number[]; topLayer: readonly number[]; select?: readonly number[] }, label = "Propuesta"): string {
  return JSON.stringify({
    v: 1,
    svg: plan.svg.map((id) => ({ id, xml: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0h16v16z"/></svg>`, w: 16, h: 16 })),
    backdrop: plan.topLayer.map((id) => ({ id, color: "rgba(15, 23, 42, 0.45)" })),
    faces: [{ css: '@font-face { font-family: "Propia Fixture"; src: url("fonts/propia.woff2"); }', base: "http://127.0.0.1:4880/fuente-propia.html" }],
    missing: 0,
    // Como el ayudante real con un desplegable público: su etiqueta, leída junto con la selección y el estilo (C2).
    select: (plan.select ?? []).map((id) => ({ id, text: label, secret: false })),
  });
}

function decode(name: string, helper: "good" | null = "good"): { json: string; tree: WebTree } {
  const r = recorded(name);
  const planned = planDecode(r.snapshot, { viewport: r.meta.viewport, maxPageHeight: WEB_LIMITS.maxPageHeight });
  const json = finishDecode(planned, helper === "good" ? goodHelper(planned.plan) : null);
  return { json, tree: parseWebTree(json) };
}

function* walk(n: WebNode): Generator<WebNode> {
  const stack: WebNode[] = [n];
  while (stack.length > 0) {
    const x = stack.pop() as WebNode;
    yield x;
    if (x.k === "box") for (let i = x.children.length - 1; i >= 0; i--) stack.push(x.children[i]!);
  }
}
const textsOf = (n: WebNode): string[] => [...walk(n)].flatMap((x) => (x.k === "text" || x.k === "field" ? [x.text] : []));

// ─── Paridad con los snapshots grabados ──────────────────────────────────────────────────────────────────────

test("cada snapshot grabado decodifica a un WebTree v2 que pasa parseWebTree sin descartes", () => {
  for (const name of FIXTURES) {
    for (const helper of ["good", null] as const) {
      const { json, tree } = decode(name, helper);
      assert.ok(json.length <= WEB_LIMITS.maxJsonChars, name);
      const raw = JSON.parse(json) as Record<string, unknown>;
      assert.deepEqual(Object.keys(raw), ["v", "viewport", "page", "root", "images", "svgs", "counts", "faces"], name);
      assert.equal(tree.v, 2);
      assert.equal(tree.root.k, "box", name);
      assert.deepEqual({ x: tree.root.box.x, y: tree.root.box.y }, { x: 0, y: 0 });
      assert.equal(tree.root.box.w, tree.page.w);
      // El decodificador ya produce lo que el validador acepta: nada se descarta ni se corrige.
      assert.equal(tree.counts.invalid, 0, `${name}: nodos inválidos`);
      assert.ok(textsOf(tree.root).some((t) => t.includes("CANARIO-066")), `${name}: el canario de texto llega al árbol (dato)`);
      assert.doesNotMatch(json, /RETIRADO/, name);
    }
  }
});

test("formulario: valores escritos, casillas y contraseñas enmascaradas", () => {
  const { tree } = decode("formulario");
  const fields = [...walk(tree.root)].filter((n): n is Extract<WebNode, { k: "field" }> => n.k === "field");
  const byText = (t: string) => fields.find((f) => f.text === t);
  assert.ok(byText("Juan Pérez"));
  assert.ok(byText("juan.perez@ferreterianorte.test"));
  assert.equal(byText("Propuesta")?.tag, "select");
  assert.equal(byText("Conocido en la feria de Valencia. Interesado en 40 licencias.")?.tag, "textarea");
  const secrets = fields.filter((f) => f.secret);
  assert.equal(secrets.length, 2);
  for (const s of secrets) assert.equal(s.text, WEB_SECRET_MASK);
  const checks = fields.filter((f) => f.control === "checkbox");
  assert.deepEqual(checks.map((f) => !!f.checked), [true, false]);
  assert.deepEqual(fields.filter((f) => f.control === "radio").map((f) => !!f.checked), [false, true, false]);
});

test("formulario: casillas con el acento de la página, campos con su padding, flecha del select", () => {
  const { tree } = decode("formulario");
  const fields = [...walk(tree.root)].filter((n): n is Extract<WebNode, { k: "field" }> => n.k === "field");
  const controls = fields.filter((f) => f.control);
  assert.equal(controls.length, 5);
  for (const c of controls) {
    assert.equal(c.accent, "#2f6fde");
    assert.equal(c.pad, undefined, "una casilla no lleva padding");
  }
  const byTag = (tag: string) => fields.filter((f) => f.tag === tag && !f.control);
  for (const f of [...byTag("input"), ...byTag("select"), ...byTag("textarea")]) assert.deepEqual(f.pad, [10, 12, 10, 12], f.tag);
  assert.equal(byTag("select")[0]?.arrow, true);
  for (const f of [...byTag("input"), ...byTag("textarea"), ...byTag("button")]) assert.equal(f.arrow, undefined, f.tag);
  for (const f of byTag("button")) assert.equal(f.pad, undefined, "un botón sigue centrado");
});

test("lineTopShift: 1 px solo si el medio interlineado redondea hacia arriba", () => {
  assert.equal(lineTopShift(17, 20.3), 1, "Inter 14 px / 1,45: medio interlineado 1,65");
  assert.equal(lineTopShift(17 + 20.3, 20.3), 1, "dos líneas: igual que una");
  assert.equal(lineTopShift(16, 18.85), 0, "Inter 13 px / 1,45: 1,425");
  assert.equal(lineTopShift(19, 21.75), 0, "Inter 15 px / 1,45: 1,375");
  assert.equal(lineTopShift(17, null), 0, "line-height normal");
  assert.equal(lineTopShift(20.3, 20.3), 0, "sin interlineado");
  assert.equal(lineTopShift(0, 20), 0);
  assert.equal(lineTopShift(Number.NaN, 20), 0);
  assert.equal(lineTopShift(17, -4), 0);
});

test("pseudo: los textos del historial suben a su línea (1 px) y el marcador con ellos", () => {
  const { tree } = decode("pseudo");
  const texts = [...walk(tree.root)].filter((n): n is Extract<WebNode, { k: "text" }> => n.k === "text");
  const correo = texts.find((t) => t.text === "Correo con propuesta · 9 nov");
  const marker = texts.find((t) => t.tag === "marker" && Math.abs(t.box.y - (correo?.box.y ?? -1)) < 0.01);
  // textBoxes de Chrome 158: 447,11 (texto y marcador).
  assert.equal(correo?.box.y, 446.11);
  assert.ok(marker, "marcador en la misma línea");
});

test("C2: con los canarios de Chrome restaurados, ni la clave ni el PIN salen del JSON", () => {
  const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { formulario: { secrets: string[] } };
  const r = recorded("formulario");
  // La grabación sustituyó los secretos por `RETIRADO###…` del mismo largo: se devuelven a su sitio.
  const back = new Map(manifest.formulario.secrets.map((s) => [`RETIRADO${"#".repeat(s.length - "RETIRADO".length)}`, s]));
  r.snapshot.strings = r.snapshot.strings.map((s) => back.get(s) ?? s);
  for (const s of manifest.formulario.secrets) assert.ok(r.snapshot.strings.includes(s), `canario ${s} reinyectado`);
  const planned = planDecode(r.snapshot, { viewport: r.meta.viewport });
  for (const helper of [goodHelper(planned.plan), null]) {
    const json = finishDecode(planned, helper);
    for (const s of manifest.formulario.secrets) assert.equal(json.includes(s), false, `${s} en el JSON`);
    assert.match(json, /••••••••/);
    assert.equal(parseWebTree(json).counts.invalid, 0);
  }
});

test("shadow: el contenido de x-card (sombra y slots) llega al árbol", () => {
  const { tree } = decode("shadow");
  const cards = [...walk(tree.root)].filter((n) => n.k === "box" && n.tag === "x-card");
  assert.ok(cards.length >= 2);
  const inCards = cards.flatMap(textsOf);
  for (const t of ["Ferretería Norte", "Cliente", "Clínica Arcos", "Piloto", "Valor anual · 18 400 €"]) assert.ok(inCards.includes(t), t);
  assert.ok(inCards.some((t) => t.startsWith("Piloto de 3 meses aprobado")), "slot por defecto");
});

test("pseudo: «★» del ::before y los marcadores de lista", () => {
  const { tree } = decode("pseudo");
  const texts = textsOf(tree.root);
  assert.ok(texts.includes("★ Lucía Fernández"));
  assert.ok(texts.some((t) => t.startsWith("★ Ferretería Norte")));
  assert.ok(texts.includes("★"), "::before suelto");
  assert.ok(texts.some((t) => t.trim() === "▸"), "::marker");
  // El título con estrella sale con dos tramos (estilos distintos).
  const title = [...walk(tree.root)].find((n): n is Extract<WebNode, { k: "text" }> => n.k === "text" && n.text === "★ Lucía Fernández")!;
  assert.deepEqual(title.runs?.map((r) => r.text), ["★", "Lucía Fernández"]);
});

test("transform: 12° y −30° como rot (también en sus textos), escala y sesgo como transformed", () => {
  const { tree } = decode("transform");
  const articles = [...walk(tree.root)].filter((n): n is Extract<WebNode, { k: "box" }> => n.k === "box" && n.tag === "article");
  assert.deepEqual(articles.map((a) => (a.style.transformed ? "T" : (a.rot ?? 0))).sort(), [-30, 0, 12, "T", "T"].sort());
  assert.equal(tree.counts.transformed, 2);
  for (const a of articles.filter((x) => x.rot)) {
    const cx = a.box.x + a.box.w / 2, cy = a.box.y + a.box.h / 2;
    const rad = (-a.rot! * Math.PI) / 180;
    for (const t of walk(a)) {
      if (t === a) continue;
      assert.equal(t.rot, a.rot, "giro absoluto heredado");
      // El centro visual del hijo, llevado al marco sin girar del artículo, cae dentro de su caja.
      const vx = t.box.x + t.box.w / 2 - cx, vy = t.box.y + t.box.h / 2 - cy;
      const ux = vx * Math.cos(rad) - vy * Math.sin(rad), uy = vx * Math.sin(rad) + vy * Math.cos(rad);
      assert.ok(Math.abs(ux) <= a.box.w / 2 + 0.5 && Math.abs(uy) <= a.box.h / 2 + 0.5, `${t.k} fuera de su artículo girado`);
    }
  }
});

test("dialogo: diálogo y su fondo al final de la raíz; el menú «Resultado» encima de «Notas»", () => {
  const { tree } = decode("dialogo");
  const root = tree.root as Extract<WebNode, { k: "box" }>;
  const [backdrop, dialog] = root.children.slice(-2) as Extract<WebNode, { k: "box" }>[];
  assert.equal(backdrop!.tag, "backdrop");
  assert.equal(backdrop!.style.bg, "#0f172a73");
  assert.deepEqual({ ...backdrop!.box }, { x: 0, y: 0, w: 1440, h: 900 });
  assert.equal(backdrop!.abs, true);
  assert.equal(dialog!.tag, "dialog");
  assert.equal(dialog!.abs, true);
  const order = textsOf(dialog!);
  assert.ok(order.indexOf("Interesado") > order.indexOf("Notas"), "el menú desplegado pinta después de «Notas»");
  // El selector reparte etiqueta y flecha (justify-content: space-between): se importa como contenedor con dos piezas.
  const at = order.indexOf("Volver a llamar");
  assert.ok(at >= 0 && order[at + 1] === "▾", JSON.stringify(order));
  // Sin ayudante: no hay fondo y el diálogo sigue siendo el último.
  const bare = decode("dialogo", null).tree.root as Extract<WebNode, { k: "box" }>;
  assert.equal(bare.children.at(-1)!.k === "box" && (bare.children.at(-1) as { tag: string }).tag, "dialog");
  assert.equal(bare.children.some((c) => c.k === "box" && c.tag === "backdrop"), false);
});

test("estado-vivo: el mismo árbol con 500 px de scroll y sin él", () => {
  const a = decode("estado-vivo");
  const b = decode("estado-vivo.origen");
  assert.equal(a.json, b.json);
  const root = a.tree.root as Extract<WebNode, { k: "box" }>;
  assert.deepEqual(root.children.slice(-3).map((c) => (c.k === "box" ? c.tag : c.k)), ["dialog", "backdrop", "div"]);
});

test("faces del ayudante y API repetible: misma salida con vista o crudo y dos veces", () => {
  const r = recorded("fuente-propia");
  const fromRaw = planDecode(r.snapshot, { viewport: r.meta.viewport });
  const fromView = planDecode(readSnapshot(r.snapshot), { viewport: r.meta.viewport });
  const h = goodHelper(fromRaw.plan);
  const first = finishDecode(fromRaw, h);
  assert.equal(finishDecode(fromRaw, h), first);
  assert.equal(finishDecode(fromView, h), first);
  const faces = (JSON.parse(first) as { faces: { css: string; base: string }[] }).faces;
  assert.equal(faces.length, 1);
  assert.match(faces[0]!.css, /Propia Fixture/);
  assert.deepEqual((JSON.parse(finishDecode(fromRaw, null)) as { faces: unknown[] }).faces, []);
});

// ─── Snapshots sintéticos (forma cruda de CDP) ───────────────────────────────────────────────────────────────

type R = [number, number, number, number];
interface S {
  tag: string;
  text?: string;
  b?: R;
  style?: Partial<Record<SnapshotStyle, string>>;
  attrs?: Record<string, string>;
  id?: number;
  src?: string;
  kids?: S[];
}
const DEFAULTS: Partial<Record<SnapshotStyle, string>> = {
  display: "block",
  visibility: "visible",
  opacity: "1",
  position: "static",
  "z-index": "auto",
  "overflow-x": "visible",
  "overflow-y": "visible",
  transform: "none",
  "background-color": "rgba(0, 0, 0, 0)",
  "background-image": "none",
  color: "rgb(0, 0, 0)",
  "font-family": "Inter",
  "font-size": "16px",
  "font-weight": "400",
  "white-space": "normal",
  "-webkit-text-security": "none",
};

/** Snapshot crudo: documento → html → body (página `w × h`) → `body`. */
function raw(body: S[], page: { w: number; h: number } = { w: 1000, h: 800 }): unknown {
  const strings: string[] = [];
  const at = new Map<string, number>();
  const s = (v: string) => {
    let i = at.get(v);
    if (i === undefined) {
      i = strings.length;
      strings.push(v);
      at.set(v, i);
    }
    return i;
  };
  const nodes = { parentIndex: [] as number[], nodeType: [] as number[], nodeName: [] as number[], nodeValue: [] as number[], backendNodeId: [] as number[], attributes: [] as number[][], currentSourceURL: { index: [] as number[], value: [] as number[] } };
  const layout = { nodeIndex: [] as number[], styles: [] as number[][], bounds: [] as R[], text: [] as number[], stackingContexts: { index: [] as number[] } };
  const textBoxes = { layoutIndex: [] as number[], bounds: [] as R[], start: [] as number[], length: [] as number[] };
  const styleRow = (st: S["style"]) => SNAPSHOT_STYLES.map((p) => s(st?.[p] ?? DEFAULTS[p] ?? ""));
  const empty = s("");
  const add = (n: S, parent: number): void => {
    const i = nodes.parentIndex.length;
    const isText = n.tag === "#text";
    nodes.parentIndex.push(parent);
    nodes.nodeType.push(isText ? 3 : n.tag === "#document" ? 9 : 1);
    nodes.nodeName.push(s(isText || n.tag === "#document" ? n.tag : n.tag.toUpperCase()));
    nodes.nodeValue.push(isText ? s(n.text ?? "") : empty);
    nodes.backendNodeId.push(n.id ?? i + 1);
    nodes.attributes.push(Object.entries(n.attrs ?? {}).flatMap(([k, v]) => [s(k), s(v)]));
    if (n.src) { nodes.currentSourceURL.index.push(i); nodes.currentSourceURL.value.push(s(n.src)); }
    if (n.b) {
      const l = layout.nodeIndex.length;
      layout.nodeIndex.push(i);
      layout.styles.push(isText ? [] : styleRow(n.style));
      layout.bounds.push(n.b);
      layout.text.push(isText ? s(n.text ?? "") : empty);
      if (isText) {
        textBoxes.layoutIndex.push(l);
        textBoxes.bounds.push(n.b);
        textBoxes.start.push(0);
        textBoxes.length.push((n.text ?? "").length);
      }
    }
    for (const k of n.kids ?? []) add(k, i);
  };
  add({ tag: "#document", kids: [{ tag: "html", b: [0, 0, page.w, page.h], kids: [{ tag: "body", b: [0, 0, page.w, page.h], kids: body }] }] }, -1);
  return { documents: [{ documentURL: s("http://127.0.0.1/x"), title: empty, baseURL: empty, contentLanguage: empty, encodingName: empty, publicId: empty, systemId: empty, frameId: empty, nodes, layout, textBoxes, contentWidth: page.w, contentHeight: page.h }], strings };
}
const T = (text: string, b: R): S => ({ tag: "#text", text, b });
const VP = { viewport: { w: 1000, h: 800 } };

test("SVG: con ayudante, por id y con su tamaño; sin él, marcadores identificados; nunca más de maxSvgs", () => {
  const icons: S[] = [];
  const MAX = SNAPSHOT_LIMITS.maxSvgTargets;
  for (let k = 0; k < MAX + 5; k++) icons.push({ tag: "svg", b: [k * 3, 10, 2, 2], id: 1000 + k });
  const snap = raw([{ tag: "div", b: [0, 0, 1000, 40], style: { display: "flex" }, kids: icons }]);
  const planned = planDecode(snap, VP);
  assert.equal(planned.plan.svg.length, SNAPSHOT_LIMITS.maxSvgTargets);
  const withHelper = parseWebTree(finishDecode(planned, goodHelper(planned.plan)));
  const row = (withHelper.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  assert.equal(row.children.length, MAX + 5, "cada SVG ocupa su sitio");
  assert.equal(row.children.filter((c) => c.k === "svg").length, MAX);
  assert.equal(withHelper.svgs.length, MAX);
  assert.equal(withHelper.counts.partialSvgs, 5);
  assert.ok(row.children.slice(MAX).every((c) => c.k === "box" && c.tag === "svg" && c.style.issues?.includes("svg")));
  const bare = parseWebTree(finishDecode(planned, null));
  assert.equal(bare.svgs.length, 0);
  const bareRow = (bare.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  assert.equal(bareRow.children.length, MAX + 5);
  assert.ok(bareRow.children.every((c) => c.k === "box" && c.tag === "svg"));
});

test("ayudante hostil: ids ajenos, __proto__, tamaños NaN/Infinity, SVG enorme y basura no rompen ni pasan topes", () => {
  const icons: S[] = [];
  for (let k = 0; k < 6; k++) icons.push({ tag: "svg", b: [k * 20, 10, 16, 16], id: 2000 + k });
  const planned = planDecode(raw(icons), VP);
  const [a, b, c, d, e] = planned.plan.svg as number[];
  const ok = `"<svg xmlns=\\"http://www.w3.org/2000/svg\\"><path d=\\"M0 0\\"/></svg>"`;
  const huge = JSON.stringify(`<svg>${"x".repeat(WEB_LIMITS.maxSvgChars)}</svg>`);
  const faces = Array.from({ length: 250 }, (_, i) => `{"css":${JSON.stringify("@font-face{}" + "y".repeat(5_000))},"base":"http://h/${i}"}`).join(",");
  const hostile =
    `{"__proto__":{"polluted":true},"v":1,` +
    `"svg":[{"id":999999,"xml":${ok}},{"id":${a},"xml":${huge}},{"id":${b},"xml":"<script>alert(1)</script>"},` +
    `{"id":${c},"xml":${ok},"w":"NaN","h":1e309},{"__proto__":{"id":${d}},"id":${d},"xml":${ok},"w":-5,"h":16},` +
    `{"id":${e},"xml":${ok}},{"id":${e},"xml":"<svg>segundo</svg>"},{"id":"${a}","xml":${ok}},null,7,[]],` +
    `"backdrop":[{"id":1,"color":"red"}],"faces":[${faces},{"css":5,"base":"x"}],"missing":"muchos"}`;
  const helper = readHelper(hostile, planned.plan)!;
  assert.deepEqual([...helper.svg.keys()].sort(), [c, d, e].sort());
  assert.equal(helper.svg.get(c!)!.size, null, "NaN/Infinity no dan tamaño");
  assert.equal(helper.svg.get(d!)!.size, null, "negativo no da tamaño");
  assert.equal(helper.svg.get(e!)!.xml, JSON.parse(ok));
  assert.equal(helper.backdrop.size, 0, "id ajeno");
  assert.ok(helper.faces.length <= 200);
  assert.ok(helper.faces.reduce((n, f) => n + f.css.length, 0) <= 1_000_000);
  const json = finishDecode(planned, hostile);
  const tree = parseWebTree(json);
  assert.equal(tree.svgs.length, 3);
  assert.ok(tree.svgs.every((x) => x.length <= WEB_LIMITS.maxSvgChars));
  assert.equal(json.includes("alert(1)"), false);
  assert.ok(json.length <= WEB_LIMITS.maxJsonChars);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // Respuestas inservibles = sin ayudante.
  for (const bad of ["{", "null", "[]", '{"v":2,"svg":[]}', "x".repeat(SNAPSHOT_LIMITS.maxHelperChars + 1)]) {
    assert.equal(readHelper(bad, planned.plan), null);
    assert.equal(finishDecode(planned, bad), finishDecode(planned, null));
  }
});

test("dialogo modal con position: absolute: la capa superior real del ayudante (topKnown) recompone y lo sube con su fondo", () => {
  const r = recorded("dialogo");
  const view = readSnapshot(r.snapshot);
  const doc = view.documents[0]!;
  const dialog = doc.nodes.name.findIndex((nm) => nm === "DIALOG");
  const l = doc.layout.firstOfNode[dialog]!;
  // El autor cambia `fixed` (hoja del agente de usuario para `:modal`) por `absolute`: sigue en la capa superior.
  (doc.layout.styles[l] as string[])[SNAPSHOT_STYLES.indexOf("position")] = "absolute";
  const planned = planDecode(view, { viewport: r.meta.viewport });
  const id = doc.nodes.backendId[dialog]!;
  assert.deepEqual(planned.plan.topLayer, [], "la heurística (fixed) no lo ve");

  const helper = (top: number[] | undefined, topKnown = true) =>
    JSON.stringify({ v: 1, svg: [], ...(top ? { top } : {}), topKnown, backdrop: [{ id, color: "rgba(15, 23, 42, 0.45)" }], faces: [], missing: 0 });
  const up = parseWebTree(finishDecode(planned, helper([id]))).root as Extract<WebNode, { k: "box" }>;
  const [backdrop, dlg] = up.children.slice(-2) as Extract<WebNode, { k: "box" }>[];
  assert.equal(backdrop!.tag, "backdrop");
  assert.equal(backdrop!.style.bg, "#0f172a73");
  assert.deepEqual({ ...backdrop!.box }, { x: 0, y: 0, w: 1440, h: 900 });
  assert.equal(dlg!.tag, "dialog");
  assert.equal(dlg!.abs, true);
  const texts = textsOf(dlg!);
  assert.ok(texts.includes("Volver a llamar") && texts.includes("▾"), JSON.stringify(texts));
  assert.equal([...walk(up)].filter((n) => n.k === "box" && n.tag === "dialog").length, 1, "una sola vez");

  // Sin la capa superior enumerada (`topKnown` falso: solo cuentan los ids del plan) o enumerada sin él: no sube.
  for (const [top, known] of [[[id], false], [[], true], [[id + 1], true]] as const) {
    const stay = parseWebTree(finishDecode(planned, helper([...top], known))).root;
    assert.equal([...walk(stay)].some((n) => n.k === "box" && n.tag === "backdrop"), false, String(top));
    const d = [...walk(stay)].find((n) => n.k === "box" && n.tag === "dialog");
    assert.ok(d && d.abs === undefined, "en su sitio, en el flujo de su padre");
  }
  // Repetible: la recomposición no toca el estado.
  assert.equal(finishDecode(planned, helper([id])), finishDecode(planned, helper([id])));
  assert.deepEqual(planned.state.tree.top, []);
});

test("capa superior real en el decodificador: (a) no modal recortado, (b) modal bajo un ancestro podado, (c) sin giro heredado", () => {
  const c = Math.cos(Math.PI / 2), sn = Math.sin(Math.PI / 2);
  const snap = raw([
    { tag: "main", b: [0, 0, 100, 100], style: { "overflow-x": "hidden", "overflow-y": "hidden", "background-color": "rgb(1, 2, 3)" }, kids: [
      { tag: "dialog", attrs: { id: "nm", open: "" }, b: [300, 300, 50, 50], style: { position: "absolute", "background-color": "rgb(9, 9, 9)" }, id: 44, kids: [T("no modal", [300, 300, 50, 16])] },
      { tag: "section", b: [500, 500, 40, 40], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, kids: [
        { tag: "dialog", attrs: { id: "m", open: "" }, b: [300, 200, 400, 300], style: { position: "absolute", "background-color": "rgb(255, 255, 255)" }, id: 55, kids: [T("modal", [320, 220, 100, 16])] },
      ] },
    ] },
    { tag: "article", b: [600, 600, 100, 100], style: { transform: `matrix(${c}, ${sn}, ${-sn}, ${c}, 0, 0)` }, kids: [
      { tag: "dialog", attrs: { id: "giro", open: "" }, b: [700, 50, 200, 100], style: { position: "absolute", "background-color": "rgb(255, 255, 255)" }, id: 66, kids: [T("girado", [710, 60, 60, 16])] },
    ] },
  ]);
  const planned = planDecode(snap, VP);
  const helper = JSON.stringify({ v: 1, svg: [], top: [55, 66], topKnown: true, backdrop: [{ id: 55, color: "rgba(0, 0, 0, 0.5)" }], faces: [], missing: 0, select: [] });
  const tree = parseWebTree(finishDecode(planned, helper));
  const all = [...walk(tree.root)];
  const texts = textsOf(tree.root);
  assert.ok(!texts.includes("no modal"), "(a) el no modal fuera del recorte se poda");
  assert.ok(texts.includes("modal"), "(b) el modal bajo un ancestro podado sigue");
  const modal = all.find((n) => n.k === "box" && n.tag === "dialog" && n.box.x === 300) as Extract<WebNode, { k: "box" }>;
  assert.ok(modal && modal.abs === true);
  assert.deepEqual({ ...modal.box }, { x: 300, y: 200, w: 400, h: 300 });
  const girado = all.find((n) => n.k === "box" && n.tag === "dialog" && n.box.x === 700) as Extract<WebNode, { k: "box" }>;
  assert.ok(girado, "(c) el modal dentro del artículo girado sale");
  assert.equal(girado.rot, undefined, "(c) sin el giro de su ancestro DOM");
  const root = tree.root as Extract<WebNode, { k: "box" }>;
  assert.deepEqual(root.children.slice(-3).map((n) => (n.k === "box" ? `${n.tag}:${n.abs === true}` : n.k)), ["backdrop:true", "dialog:true", "dialog:true"], "al final de la raíz");
  assert.equal(all.filter((n) => n.k === "box" && n.tag === "backdrop").length, 1, "fondo solo con color del ayudante");
  // Sin ayudante: heurística (ninguno es fixed), los dos modales se quedan donde estaban: el de (b) podado.
  const bare = textsOf(parseWebTree(finishDecode(planned, null)).root);
  assert.ok(!bare.includes("modal"));
});

test("rescate con efectos de grupo: el envoltorio conserva la opacidad y el desenfoque, sin pintura propia", () => {
  const build = (style: S["style"]) =>
    raw([
      { tag: "ul", b: [0, 100, 200, 200], style: { "overflow-y": "auto" }, kids: [
        { tag: "li", b: [0, 50, 200, 40], style: { "background-color": "rgb(200, 0, 0)", ...style }, kids: [
          T("oculto", [0, 50, 50, 10]),
          { tag: "span", b: [10, 120, 80, 30], style: { position: "absolute", "background-color": "rgb(0, 0, 200)" }, kids: [T("Globo", [10, 120, 40, 16])] },
        ] },
        { tag: "li", b: [0, 160, 200, 40], style: { "background-color": "rgb(0, 200, 0)" } },
      ] },
    ]);
  for (const [style, want] of [[{ opacity: "0.5" }, { opacity: 0.5 }], [{ filter: "blur(4px)" }, { blur: 4 }]] as const) {
    const tree = parseWebTree(finishDecode(planDecode(build(style), VP), null));
    const ul = (tree.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
    const wrap = ul.children.find((n) => n.k === "box" && n.tag === "li" && n.box.y === 50) as Extract<WebNode, { k: "box" }>;
    assert.ok(wrap, JSON.stringify(style));
    assert.deepEqual({ ...wrap.style }, { ...want }, "solo el efecto de grupo, sin el fondo rojo");
    assert.equal(wrap.abs, true);
    assert.equal(wrap.flex, undefined);
    assert.ok(textsOf(wrap).includes("Globo"));
    assert.ok(!textsOf(tree.root).includes("oculto"));
  }
  // Sin efectos: el globo sube al padre, como siempre (sin envoltorio).
  const plain = parseWebTree(finishDecode(planDecode(build({}), VP), null));
  const ul = (plain.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  assert.ok(!ul.children.some((n) => n.k === "box" && n.tag === "li" && n.box.y === 50));
});

test("capa superior recuperada (#2a): un modal absolute bajo un ancestro con opacity 0 no es `empty` en el plan", () => {
  const snap = raw([
    { tag: "div", b: [0, 0, 1000, 800], style: { opacity: "0" }, kids: [
      T("invisible", [0, 0, 60, 16]),
      { tag: "dialog", attrs: { open: "" }, b: [300, 200, 400, 300], style: { position: "absolute", "background-color": "rgb(255, 255, 255)" }, id: 55, kids: [T("Modal visible", [320, 220, 120, 16])] },
    ] },
  ]);
  // Antes: `planDecode` lanzaba `empty` sin llegar a preguntar al ayudante.
  const planned = planDecode(snap, VP);
  const helper = JSON.stringify({ v: 1, svg: [], top: [55], topKnown: true, backdrop: [], faces: [], missing: 0, select: [] });
  const tree = parseWebTree(finishDecode(planned, helper));
  assert.deepEqual(textsOf(tree.root), ["Modal visible"]);
  // Sin confirmación del ayudante sí es `empty` (en la segunda fase).
  const empty = (e: unknown) => e instanceof SnapshotError && e.code === "empty";
  assert.throws(() => finishDecode(planned, null), empty);
  assert.throws(() => finishDecode(planned, JSON.stringify({ v: 1, svg: [], top: [], topKnown: true, backdrop: [], faces: [], missing: 0 })), empty);
  // Sin candidatos a capa superior, `empty` sigue en el plan.
  assert.throws(() => planDecode(raw([{ tag: "div", b: [0, 0, 100, 100], style: { opacity: "0" }, kids: [{ tag: "p", b: [0, 0, 100, 20], kids: [T("x", [0, 0, 10, 16])] }] }]), VP), empty);
});

test("capa superior recuperada (#2b): el corte por alto de un ancestro DOM no se lleva al modal confirmado", () => {
  const max = WEB_LIMITS.maxPageHeight;
  const snap = raw(
    [
      { tag: "p", b: [0, 0, 200, 20], kids: [T("Arriba", [0, 0, 60, 16])] },
      { tag: "footer", b: [0, max + 1000, 1000, 200], kids: [
        { tag: "dialog", attrs: { open: "" }, b: [300, 45, 400, 300], style: { position: "absolute", "background-color": "rgb(255, 255, 255)" }, id: 55, kids: [T("Modal arriba", [320, 60, 120, 16])] },
      ] },
    ],
    { w: 1000, h: max + 1200 },
  );
  const planned = planDecode(snap, VP);
  assert.ok(!textsOf(parseWebTree(finishDecode(planned, null)).root).includes("Modal arriba"), "sin ayudante, como antes");
  const helper = JSON.stringify({ v: 1, svg: [], top: [55], topKnown: true, backdrop: [], faces: [], missing: 0, select: [] });
  const tree = parseWebTree(finishDecode(planned, helper));
  assert.deepEqual(textsOf(tree.root), ["Arriba", "Modal arriba"]);
});

test("capa superior recuperada (#3): los iconos SVG del modal van en el plan y conservan su vector", () => {
  const snap = raw([
    { tag: "main", b: [0, 0, 100, 100], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, kids: [
      { tag: "section", b: [500, 500, 40, 40], style: { "overflow-x": "hidden", "overflow-y": "hidden" }, kids: [
        { tag: "dialog", attrs: { open: "" }, b: [300, 200, 400, 300], style: { position: "absolute", "background-color": "rgb(255, 255, 255)" }, id: 55, kids: [
          { tag: "svg", b: [320, 220, 16, 16], id: 77 },
          { tag: "svg", b: [340, 220, 0, 0], id: 78 },
        ] },
      ] },
    ] },
  ]);
  const planned = planDecode(snap, VP);
  assert.deepEqual(planned.plan.svg, [77], "el icono del candidato (sin el de tamaño 0) aunque el primer árbol lo pode");
  const helper = JSON.stringify({ v: 1, svg: [{ id: 77, xml: `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><path d="M0 0h16v16z"/></svg>`, w: 16, h: 16 }], top: [55], topKnown: true, backdrop: [], faces: [], missing: 0, select: [] });
  const tree = parseWebTree(finishDecode(planned, helper));
  const icon = [...walk(tree.root)].find((n) => n.k === "svg");
  assert.ok(icon, "el icono recuperado es k: svg, no una caja vacía");
  assert.equal(tree.svgs.length, 1);
  assert.match(tree.svgs[0]!, /<path/);
});

test("rescate con efectos de grupo (#6): intermedio oculto con opacity 0.5 y un hijo visible: el envoltorio conserva la opacidad", () => {
  const build = (extra: S["style"]) =>
    raw([
      { tag: "ul", b: [0, 100, 200, 200], style: { "overflow-y": "auto" }, kids: [
        { tag: "li", b: [0, 50, 200, 40], style: { visibility: "hidden", opacity: "0.5", "background-color": "rgb(200, 0, 0)" }, kids: [
          { tag: "span", b: [10, 120, 80, 30], style: { position: "absolute", "background-color": "rgb(0, 0, 200)", ...extra }, kids: [T("Globo", [10, 120, 40, 16])] },
        ] },
        { tag: "li", b: [0, 160, 200, 40], style: { "background-color": "rgb(0, 200, 0)" } },
      ] },
    ]);
  const tree = parseWebTree(finishDecode(planDecode(build({ visibility: "visible" }), VP), null));
  const ul = (tree.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  const wrap = ul.children.find((n) => n.k === "box" && n.tag === "li" && n.box.y === 50) as Extract<WebNode, { k: "box" }>;
  assert.ok(wrap, "envoltorio aunque el intermedio esté oculto");
  assert.deepEqual({ ...wrap.style }, { opacity: 0.5 }, "sin el fondo rojo (oculto)");
  assert.ok(textsOf(wrap).includes("Globo"));
  // Sin rescatados (el hijo tampoco se ve), el cierre quita el envoltorio vacío.
  const none = parseWebTree(finishDecode(planDecode(build({ opacity: "0" }), VP), null));
  const ul2 = (none.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  assert.ok(!ul2.children.some((n) => n.k === "box" && n.tag === "li" && n.box.y === 50));
});

test("dialogo con ayudante hostil: color del fondo inválido o transparente lo quita", () => {
  const r = recorded("dialogo");
  const planned = planDecode(r.snapshot, { viewport: r.meta.viewport });
  const id = planned.plan.topLayer[0]!;
  for (const color of ["url(javascript:alert(1))", "rgba(0, 0, 0, 0)", "x".repeat(65), "var(--a)"]) {
    const tree = parseWebTree(finishDecode(planned, JSON.stringify({ v: 1, svg: [], backdrop: [{ id, color }], faces: [], missing: 0 })));
    assert.equal([...walk(tree.root)].some((n) => n.k === "box" && n.tag === "backdrop"), false, color);
  }
});

test("topes de v1: nodos, texto total, tramos e imágenes data: dentro de 4 MB", () => {
  // 3000 cajas con fondo: corte por nodos en orden previo.
  const boxes: S[] = [];
  for (let k = 0; k < 3000; k++) boxes.push({ tag: "div", b: [0, k * 5, 100, 4], style: { "background-color": "rgb(1, 2, 3)" } });
  const many = parseWebTree(finishDecode(planDecode(raw(boxes, { w: 1000, h: 15_000 }), VP), null));
  assert.equal(many.counts.cut.nodes, true);
  assert.ok([...walk(many.root)].length <= WEB_LIMITS.maxNodes);

  // 80 párrafos de 2500 caracteres: cada texto ≤ maxText y el total ≤ maxTotalText.
  const long = "palabra ".repeat(312) + "fin";
  const paras: S[] = [];
  for (let k = 0; k < 80; k++) paras.push({ tag: "p", b: [0, k * 100, 900, 90], kids: [T(long, [0, k * 100, 900, 90])] });
  const text = parseWebTree(finishDecode(planDecode(raw(paras, { w: 1000, h: 9000 }), VP), null));
  assert.equal(text.counts.cut.text, true);
  const all = textsOf(text.root);
  assert.ok(all.every((t) => t.length <= WEB_LIMITS.maxText));
  assert.ok(all.reduce((n, t) => n + t.length, 0) <= WEB_LIMITS.maxTotalText);

  // 40 imágenes data: de 300 KB: las que no caben en el presupuesto quedan como no disponibles.
  const imgs: S[] = [];
  for (let k = 0; k < 40; k++) imgs.push({ tag: "img", b: [k * 20, 0, 16, 16], src: `data:image/png;base64,${String.fromCharCode(65 + (k % 26)).repeat(300_000)}${k}` });
  const json = finishDecode(planDecode(raw(imgs), VP), null);
  assert.ok(json.length <= WEB_LIMITS.maxJsonChars);
  const tree = parseWebTree(json);
  const images = [...walk(tree.root)].filter((n): n is Extract<WebNode, { k: "image" }> => n.k === "image");
  assert.equal(images.length, 40);
  assert.ok(tree.images.length > 0 && tree.images.length < 40);
  assert.ok(tree.images.reduce((n, u) => n + u.length, 0) <= ASSET_CHARS);
  assert.ok(images.filter((i) => i.image === -1).length === 40 - tree.images.length);
});

test("texto en línea como v1: un bloque con tramos; caja con fondo alrededor; <br> como salto", () => {
  const snap = raw([
    { tag: "p", b: [0, 0, 400, 40], style: { "background-color": "rgb(250, 250, 250)" }, kids: [
      T("Hola ", [0, 0, 40, 18]),
      { tag: "b", b: [40, 0, 50, 18], style: { display: "inline", "font-weight": "700" }, kids: [T("mundo", [40, 0, 50, 18])] },
      { tag: "br", b: [90, 0, 0, 18], style: { display: "inline" } },
      T("adiós", [0, 20, 45, 18]),
    ] },
  ]);
  const tree = parseWebTree(finishDecode(planDecode(snap, VP), null));
  const p = (tree.root as Extract<WebNode, { k: "box" }>).children[0] as Extract<WebNode, { k: "box" }>;
  assert.equal(p.tag, "p");
  assert.equal(p.style.bg, "#fafafa");
  assert.equal(p.children.length, 1);
  const t = p.children[0] as Extract<WebNode, { k: "text" }>;
  assert.deepEqual(t.runs?.map((r) => [r.text, r.font.weight]), [["Hola", 400], ["mundo", 700], ["adiós", 400]]);
  // El texto del bloque conserva el salto del `<br>` (antes: tramos unidos con espacios, «Hola mundo adiós»).
  assert.equal(t.text, "Hola mundo\nadiós");
});

test("vacío y selector: nada visible o selector ausente es `empty`; con selector, su subárbol", () => {
  const throwsEmpty = (fn: () => unknown) => assert.throws(fn, (e: unknown) => e instanceof SnapshotError && e.code === "empty");
  // Página sin nada: `empty` ya en el plan (antes salía el plan y fallaba después, con el ayudante ya lanzado).
  throwsEmpty(() => planDecode(raw([]), VP));
  const snap = raw([{ tag: "section", id: 77, b: [10, 10, 300, 100], style: { "background-color": "rgb(0, 0, 255)" }, kids: [{ tag: "h1", b: [10, 10, 200, 30], kids: [T("Título", [10, 10, 80, 30])] }] }, { tag: "p", b: [0, 200, 100, 20], kids: [T("Fuera", [0, 200, 40, 20])] }]);
  throwsEmpty(() => planDecode(snap, { ...VP, selectorBackendId: 12345 }));
  const tree = parseWebTree(finishDecode(planDecode(snap, { ...VP, selectorBackendId: 77 }), null));
  assert.equal(tree.root.k === "box" && tree.root.tag, "section");
  assert.deepEqual(textsOf(tree.root), ["Título"]);
  // Dato hostil sin forma: el error del lector (`contract`) sube tal cual.
  assert.throws(() => planDecode({ documents: "x" }, VP), (e: unknown) => e instanceof SnapshotError && e.code === "contract");
});

test("un título elegido conserva su caja y el texto editable usa la suya", () => {
  const snap = raw([{ tag: "h2", id: 91, b: [8, 12, 426, 22], kids: [T("Título", [8, 14, 80, 18])] }]);
  const tree = parseWebTree(finishDecode(planDecode(snap, { ...VP, selectorBackendId: 91 }), null));
  assert.equal(tree.root.k, "box");
  assert.deepEqual({ ...tree.root.box }, { x: 8, y: 12, w: 426, h: 22 });
  assert.deepEqual(textsOf(tree.root), ["Título"]);
});

test("body en blanco: `empty` en el plan; con estilo propio (fondo, `url()`) o con hijos sí hay algo que importar", () => {
  const throwsEmpty = (fn: () => unknown) => assert.throws(fn, (e: unknown) => e instanceof SnapshotError && e.code === "empty");
  // Hijos que no se ven (sin layout o de tamaño 0) no cuentan.
  throwsEmpty(() => planDecode(raw([{ tag: "div" }, { tag: "span", b: [0, 0, 0, 0] }]), VP));
  const withBody = (style: Partial<Record<SnapshotStyle, string>>) => {
    const r = raw([]) as { documents: { layout: { styles: number[][] } }[]; strings: string[] };
    // Layout 1 = body (0 = html): se le pone el estilo pedido.
    const row = r.documents[0]!.layout.styles[1]!;
    for (const [k, v] of Object.entries(style)) {
      r.strings.push(v);
      row[SNAPSHOT_STYLES.indexOf(k as SnapshotStyle)] = r.strings.length - 1;
    }
    return r;
  };
  const bg = parseWebTree(finishDecode(planDecode(withBody({ "background-color": "rgb(1, 2, 3)" }), VP), null));
  assert.ok(bg.root.k === "box" && bg.root.style.bg === "#010203" && bg.root.children.length === 0);
  assert.doesNotThrow(() => planDecode(withBody({ "background-image": 'url("http://127.0.0.1/fondo.png")' }), VP));
  assert.doesNotThrow(() => planDecode(raw([{ tag: "p", b: [0, 0, 100, 20], kids: [T("Hola", [0, 0, 40, 20])] }]), VP));
});

// ─── Tiempos orientativos (spec 066 · D15: ≤ 100 ms en ≤ 5 k elementos, ≤ 500 ms en ~16 k) ────────────────────

test("rendimiento orientativo: tabla grabada y snapshot sintético de 50 000 nodos", () => {
  const r = recorded("tabla");
  const time = (fn: () => void, n = 5) => {
    const list: number[] = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      fn();
      list.push(performance.now() - t0);
    }
    return list.sort((x, y) => x - y)[Math.floor(n / 2)]!;
  };
  const tabla = time(() => finishDecode(planDecode(r.snapshot, { viewport: r.meta.viewport }), null));
  console.log(`decode tabla grabada (${(r.snapshot.documents[0] as { nodes: { parentIndex: unknown[] } }).nodes.parentIndex.length} nodos): p50 ${tabla.toFixed(1)} ms (readSnapshot + compose + finish)`);

  const rows: S[] = [];
  // 10 000 filas × (div + span + texto + b + texto) = 50 000 nodos.
  for (let k = 0; k < 10_000; k++) {
    const y = (k * 20) % 15_000;
    rows.push({ tag: "div", b: [0, y, 800, 20], kids: [{ tag: "span", b: [0, y, 100, 20], style: { display: "inline" }, kids: [T(`Fila ${k}`, [0, y, 30, 16])] }, { tag: "b", b: [200, y, 60, 20], style: { display: "inline", "font-weight": "700" }, kids: [T("Activa", [200, y, 40, 16])] }] });
  }
  const snap = raw(rows, { w: 1000, h: 15_000 });
  const json = JSON.stringify(snap);
  const big = time(() => finishDecode(planDecode(JSON.parse(json), { viewport: { w: 1000, h: 800 } }), null), 3);
  const view = readSnapshot(JSON.parse(json));
  const onlyDecode = time(() => finishDecode(planDecode(view, { viewport: { w: 1000, h: 800 } }), null), 3);
  console.log(`decode sintético 50 000 nodos (${(json.length / 1e6).toFixed(1)} MB): p50 ${big.toFixed(1)} ms con JSON.parse + readSnapshot; ${onlyDecode.toFixed(1)} ms solo compose + finish`);
  // Holgado: avisa de una regresión de orden de magnitud sin depender de la máquina.
  assert.ok(big < 5000);
});

test("C2 desplegables: etiqueta por identidad; uno protegido no enmascara al público; selección cambiada o hueco → nunca el texto antiguo", () => {
  const sel = (id: number, x: number, chosen: string, other: string): S => ({
    tag: "select", id, b: [x, 10, 160, 32], kids: [
      // Opciones de un desplegable: sin layout (sin `b`), como en Chrome.
      { tag: "option", attrs: { selected: "" }, kids: [{ tag: "#text", text: chosen }] },
      { tag: "option", kids: [{ tag: "#text", text: other }] },
    ],
  });
  const snap = raw([{ tag: "form", b: [0, 0, 1000, 60], kids: [sel(701, 0, "CANARIO-066-ANTIGUA", "CANARIO-066-NUEVA"), sel(702, 200, "Pública", "Otra")] }]);
  const planned = planDecode(snap, VP);
  assert.deepEqual([...(planned.plan.select ?? [])], [701, 702], "el plan pide los dos desplegables por backendNodeId");
  const fieldsOf = (helper: string | null) => {
    const json = finishDecode(planned, helper);
    return { json, fields: [...walk(parseWebTree(json).root)].filter((n): n is Extract<WebNode, { k: "field" }> => n.k === "field") };
  };
  const base = { v: 1, svg: [], top: [], backdrop: [], faces: [], missing: 0 };
  // 701 protegido (la página lo cambió tras el snapshot), 702 público: el público conserva su texto.
  let r = fieldsOf(JSON.stringify({ ...base, select: [{ id: 701, text: "*", secret: true }, { id: 702, text: "Pública", secret: false }] }));
  assert.deepEqual(r.fields.map((f) => [f.text, !!f.secret]), [[WEB_SECRET_MASK, true], ["Pública", false]]);
  // La selección cambió entre el snapshot y el ayudante: sale lo que el ayudante leyó (con su estilo), nunca lo del snapshot.
  r = fieldsOf(JSON.stringify({ ...base, select: [{ id: 701, text: "Leída ahora", secret: false }, { id: 702, text: "Pública", secret: false }] }));
  assert.deepEqual(r.fields.map((f) => f.text), ["Leída ahora", "Pública"]);
  assert.doesNotMatch(r.json, /CANARIO-066/);
  // Hueco (nodo ya no está), sin ayudante, id ajeno, `secret` no booleano o texto no cadena: máscara.
  for (const select of [[], [{ id: 999, text: "x", secret: false }], [{ id: 701, text: "CANARIO-066-HOSTIL", secret: "no" }], [{ id: 701, text: 5, secret: false }], "basura"]) {
    r = fieldsOf(JSON.stringify({ ...base, select }));
    assert.equal(r.fields[0]!.text, WEB_SECRET_MASK, JSON.stringify(select));
    assert.equal(r.fields[0]!.secret, true);
    assert.doesNotMatch(r.json, /CANARIO-066/);
  }
  r = fieldsOf(null);
  assert.ok(r.fields.every((f) => f.secret && f.text === WEB_SECRET_MASK), "sin ayudante, todos enmascarados");
  assert.doesNotMatch(r.json, /CANARIO-066/);
});

test("la máscara omite los descendientes, incluidos los fijos, y una selección interna conserva el marcador", () => {
  const sample = raw([
    { tag: "section", b: [20, 20, 250, 100], style: { "clip-path": "inset(0 75% 0 0)" }, kids: [
      { tag: "div", id: 9001, b: [150, 35, 100, 40], style: { position: "fixed" }, kids: [
        { tag: "#text", b: [151, 40, 95, 16], text: "DATO-DETRAS-DE-MASCARA" },
      ] },
    ] },
    { tag: "p", b: [20, 140, 180, 20], kids: [{ tag: "#text", b: [20, 140, 100, 16], text: "Texto vecino" }] },
  ]);
  const full = finishDecode(planDecode(sample, VP), null);
  assert.doesNotMatch(full, /DATO-DETRAS-DE-MASCARA/);
  const fullNodes = [...walk(parseWebTree(full).root)];
  assert.ok(fullNodes.some((node) => node.k === "box" && node.style.issues?.includes("mask") && node.box.w === 250));
  assert.ok(fullNodes.some((node) => node.k === "text" && node.text === "Texto vecino"));

  const selection = parseWebTree(finishDecode(planDecode(sample, { ...VP, selectorBackendId: 9001 }), null));
  assert.equal(selection.root.k, "box");
  assert.deepEqual(selection.root.k === "box" && selection.root.style.issues, ["mask"]);
  assert.deepEqual(textsOf(selection.root), []);
});

test("filtros de color y sombra conservan texto editable en la página y en una selección interior", () => {
  const sample = raw([
    { tag: "div", b: [10, 10, 160, 70], style: { filter: "brightness(0.8) drop-shadow(rgba(0, 0, 0, 0.5) 0px 2px 3px) opacity(1)" }, kids: [
      { tag: "p", id: 9010, b: [20, 20, 100, 25], kids: [T("Editable", [22, 22, 70, 16])] },
    ] },
  ]);
  for (const options of [VP, { ...VP, selectorBackendId: 9010 }]) {
    const tree = parseWebTree(finishDecode(planDecode(sample, options), null));
    assert.deepEqual(textsOf(tree.root), ["Editable"]);
    const issues = [...walk(tree.root)].flatMap((n) => n.k === "box" ? n.style.issues ?? [] : []);
    assert.deepEqual(issues, ["filter"]);
    const imported = webTreeToNode(tree, { name: "Filtro", images: new Map() });
    assert.match(imported.warnings.join(" "), /filtro parcial/);
  }
});

test("opacidad y filtros que pueden ocultar protegen texto e imágenes, también con selección interior", () => {
  for (const [filter, issue] of [["opacity(0.25)", "filtered"], ["grayscale(1) url(\"#filter\")", "filtered"],
    ["contrast(0%)", "filtered"], ["invert(50%)", "filtered"], ["opacity(0%)", null]] as const) {
    const source = raw([
      { tag: "section", b: [0, 0, 180, 80], style: { filter }, kids: [
        { tag: "div", id: 9011, b: [20, 20, 80, 40], kids: [
          T("DATO-BAJO-FILTRO", [20, 20, 75, 16]),
          { tag: "img", b: [20, 40, 15, 15], src: "https://example.test/oculta.png", attrs: { alt: "Imagen oculta" } },
        ] },
      ] },
    ]);
    for (const options of [VP, { ...VP, selectorBackendId: 9011 }]) {
      const json = finishDecode(planDecode(source, options), null);
      assert.doesNotMatch(json, /DATO-BAJO-FILTRO|oculta.png|Imagen oculta|#filter/);
      const tree = parseWebTree(json);
      const boxes = [...walk(tree.root)].filter((n) => n.k === "box");
      if (issue) assert.ok(boxes.some((n) => n.style.issues?.includes(issue)));
      else {
        assert.deepEqual(tree.root.k === "box" && { ...tree.root.style }, {}, "árbol inerte, sin reserva que lea el contenido");
        assert.throws(() => webTreeToNode(tree, { name: "Oculto", images: new Map(), useElementAsFrame: true }), /nada que importar/);
      }
    }
  }
});

test("recorte de esquinas conserva la caja editable y excluye contenido en la parte recortada", () => {
  const sample = raw([
    { tag: "section", id: 9020, b: [10, 10, 140, 100], style: { "clip-path": "inset(0px round 30px 20px)", "background-color": "#369" }, kids: [
      { tag: "p", id: 9021, b: [35, 35, 90, 25], kids: [T("Centro", [37, 37, 50, 16])] },
      { tag: "div", id: 9022, b: [10, 10, 10, 10], kids: [T("DATO-EN-ESQUINA", [10, 10, 10, 8])] },
      { tag: "img", b: [146, 10, 4, 4], src: "https://example.test/esquina.png" },
    ] },
    { tag: "span", b: [200, 20, 1, 1], style: { "clip-path": "inset(50%)" }, kids: [T("DATO-SR-PATH", [200, 20, 15, 16])] },
    { tag: "span", b: [202, 20, 1, 1], style: { position: "absolute", clip: "rect(0px, 0px, 0px, 0px)" }, kids: [T("DATO-SR-CLIP", [202, 20, 15, 16])] },
  ]);
  for (const options of [VP, { ...VP, selectorBackendId: 9020 }]) {
    const json = finishDecode(planDecode(sample, options), null);
    assert.doesNotMatch(json, /DATO-|esquina.png/);
    const tree = parseWebTree(json);
    assert.deepEqual(textsOf(tree.root), ["Centro"]);
    const box = [...walk(tree.root)].find((n) => n.k === "box" && n.tag === "section");
    assert.deepEqual(box?.k === "box" && box.style.insetClip, [30, 20, 30, 20]);
    assert.deepEqual(box?.k === "box" && box.style.issues, ["clip"]);
    assert.ok(![...walk(tree.root)].some((n) => n.box.w === 1 && n.box.h === 1));
  }
  const center = parseWebTree(finishDecode(planDecode(sample, { ...VP, selectorBackendId: 9021 }), null));
  assert.deepEqual(textsOf(center.root), ["Centro"]);
  const corner = parseWebTree(finishDecode(planDecode(sample, { ...VP, selectorBackendId: 9022 }), null));
  assert.deepEqual(textsOf(corner.root), []);
  assert.equal(corner.root.k === "box" && corner.root.style.issues?.[0], "mask");
});

test("la imagen que llena un recorte redondeado sigue editable solo con su contenedor", () => {
  const box: R = [10, 10, 100, 100];
  const src = "https://example.test/foto.png";
  const source = raw([{ tag: "section", id: 9050, b: box, style: { "clip-path": "inset(0px round 20px)" }, kids: [
    { tag: "img", id: 9051, b: box, src },
    { tag: "img", b: [10, 10, 3, 3], src: "https://example.test/invisible.png" },
  ] }]);
  for (const opts of [VP, { ...VP, selectorBackendId: 9050 }]) {
    const json = finishDecode(planDecode(source, opts), null);
    assert.doesNotMatch(json, /invisible\.png/);
    const tree = parseWebTree(json);
    const section = [...walk(tree.root)].find(n => n.k === "box" && n.tag === "section");
    assert.ok(section?.k === "box");
    assert.deepEqual(section.style.insetClip, [20,20,20,20]);
    assert.deepEqual(section.children.map(n => n.k), ["image"]);
    assert.deepEqual(tree.images, [src]);
  }
  const alone = finishDecode(planDecode(source, { ...VP, selectorBackendId: 9051 }), null);
  assert.doesNotMatch(alone, /foto\.png|invisible\.png/);
});

test("la decoración propia atraviesa su caja atómica o posicionada, la del exterior no", () => {
  const sample = raw([
    { tag: "p", b: [0, 0, 200, 36], style: { "text-decoration-line": "underline" }, kids: [
      T("Exterior", [0, 0, 51, 16]),
      { tag: "span", b: [55, 0, 50, 16], style: { display: "inline-block" }, kids: [T("Atómico", [55, 0, 50, 16])] },
      { tag: "span", b: [105, 0, 60, 16], style: { display: "inline-block", "text-decoration-line": "line-through" }, kids: [T("Propio", [105, 0, 60, 16])] },
      { tag: "span", b: [0, 20, 70, 16], style: { position: "absolute", "text-decoration-line": "line-through" }, kids: [
        { tag: "span", b: [0, 20, 66, 16], style: { display: "inline" }, kids: [T("Posicionado", [0, 20, 66, 16])] },
      ] },
    ] },
  ]);
  const { root } = parseWebTree(finishDecode(planDecode(sample, VP), null));
  assert.deepEqual([...walk(root)].flatMap((n) => n.k === "text" ? [[n.text, n.font.decoration]] : []),
    [["Exterior", "underline"], ["Atómico", "none"], ["Propio", "line-through"], ["Posicionado", "line-through"]]);
});

test("la caja de línea del párrafo de Browser Import toca las esquinas y conserva su texto", () => {
  // Cajas de párrafo y texto observadas con DOMSnapshot en browser-import.html?fidelity-page.
  const line: R = [208, 529.875, 163.78125, 20];
  const sample = raw([{ tag: "section", b: [0, 515, 570, 48], style: { display: "flex" }, kids: [
    { tag: "div", b: [110, 530, 26, 20], style: { "mask-image": "linear-gradient(#000,transparent)" }, kids: [
      T("Contenido oculto M5", [110, 530, 128, 20]),
    ] },
    { tag: "p", id: 9030, b: line, style: { "clip-path": "inset(0px round 4px)", filter: "contrast(1.01)" }, kids: [
      T("Texto contiguo editable", line),
    ] },
  ] }]);
  for (const options of [VP, { ...VP, selectorBackendId: 9030 }]) {
    const result = finishDecode(planDecode(sample, options), null);
    assert.doesNotMatch(result, /Contenido oculto M5/);
    const tree = parseWebTree(result);
    assert.deepEqual(textsOf(tree.root), ["Texto contiguo editable"]);
    const p = [...walk(tree.root)].find((n) => n.k === "box" && n.tag === "p");
    assert.deepEqual(p?.k === "box" && p.style.insetClip, [4, 4, 4, 4]);
    assert.deepEqual(p?.k === "box" && p.style.issues, ["filter"]);
  }
});

test("flex con base porcentual cero y crecimiento cero conserva el tamaño medido sin aviso", () => {
  const source = raw([{ tag: "section", b: [0, 0, 180, 35], style: { display: "flex" }, kids: [
    { tag: "div", b: [0, 0, 40, 35], style: { "flex-grow": "0", "flex-basis": "0%", "background-color": "#345" } },
    { tag: "div", b: [40, 0, 50, 35], style: { "flex-grow": "0", "flex-basis": "50px", "background-color": "#654" } },
  ] }]);
  const tree = parseWebTree(finishDecode(planDecode(source, VP), null));
  const imported = webTreeToNode(tree, { name: "Flex", images: new Map() });
  assert.equal(imported.node.children?.[0]?.layout, "horizontal");
  assert.deepEqual(imported.node.children?.[0]?.children?.map((n) => n.width), [40, 50]);
  assert.doesNotMatch(imported.warnings.join(" "), /flex.*fij/);
});

test("currentSrc conserva el blob observado y el objeto desplazado, sin rescatar un src de otro candidato", () => {
  const blob = "blob:https://a.test/4886b52e-5952-4b32-8d13-27d75cca998b";
  const sample = raw([
    { tag: "img", b: [0, 0, 90, 35], src: blob, attrs: { src: "https://a.test/otro.png", alt: "Plano de la planta" }, style: { "object-position": "25% 60%", "object-fit": "cover" } },
    { tag: "img", b: [0, 50, 90, 35], src: "file:///ruta-privada", attrs: { src: "https://a.test/otro.png" } },
  ]);
  const json = finishDecode(planDecode(sample, VP), null);
  const tree = parseWebTree(json);
  assert.deepEqual(tree.images, [blob]);
  assert.doesNotMatch(json, /ruta-privada|otro.png/);
  const images = [...walk(tree.root)].filter((node) => node.k === "image");
  assert.deepEqual(images.map((node) => [node.image, node.position, node.alt]), [[0, [0.25, 0.6], "Plano de la planta"], [-1, undefined, undefined]]);
});
