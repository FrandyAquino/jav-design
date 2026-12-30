import assert from "node:assert/strict";
import { test } from "node:test";
import { assessExport, EXPORT_ASSESS_MAX_NODES, EXPORT_CAPABILITIES, EXPORT_FEATURES, EXPORT_OUTPUTS } from "../../../src/core/export/capabilities.ts";
import { exportCode } from "../../../src/core/export/code.ts";
import { buildReactPackage } from "../../../src/core/export/reactPackage.ts";
import { exportPrototypeHtml } from "../../../src/core/export/prototypeHtml.ts";
import { siteBody } from "../../../src/core/export/site.ts";
import { blankDocument } from "../../../src/core/library/starter.ts";
import type { JavDocument, JavNode } from "../../../src/core/model/types.ts";
import { stateFixture } from "../../fixtures/interactiveStates.ts";

const CODE_SOURCE = "export default function SecretoCodigo(){return null}";
const MOTION_COLOR = "#a1b2c3";

/** Una pantalla que usa todas las funciones del catálogo a la vez. */
function everything(): JavDocument {
  const doc = stateFixture();
  doc.pages[0]!.children.push(
    { id: "screen", type: "frame", width: 400, height: 300,
      code: { kind: "react", source: CODE_SOURCE },
      motion: { durationMs: 1000, fps: 30, tracks: [{ nodeId: "title", property: "fill", keyframes: [{ timeMs: 0, value: MOTION_COLOR, easing: "linear" }] }] } as JavNode["motion"],
      children: [
        { id: "title", type: "text", text: "Hola", fontFamily: "Roboto", href: "https://example.com/destino", prototype: [{ trigger: "click", action: "navigate", targetId: "next" }] },
        { id: "button", type: "instance", ref: "sm-base" },
      ] },
    { id: "next", type: "frame", width: 400, height: 300 },
  );
  return doc;
}

const outputs = (doc: JavDocument): Record<string, string> => ({
  react: ((r) => `${r.code}\n${r.css ?? ""}`)(exportCode(doc, { ids: ["screen"] }, "react-tailwind", { fullDocument: true })),
  // El paquete sin README ni manifiesto: esos repiten las notas del catálogo, no lo que exporta el generador.
  "react-package": buildReactPackage(doc, "screen", { docId: "d", revision: "1" }).files
    .filter((f) => typeof f.data === "string" && !/README|jav-package/.test(f.path)).map((f) => f.data).join("\n"),
  html: exportCode(doc, { ids: ["screen"] }, "html-css", { fullDocument: true }).code,
  "prototype-html": exportPrototypeHtml(doc, "screen").html,
  site: siteBody(doc, "screen", () => null),
});

test("catalog covers every output × feature with Spanish copy", () => {
  for (const o of EXPORT_OUTPUTS) {
    assert.ok(EXPORT_CAPABILITIES[o].label && EXPORT_CAPABILITIES[o].summary);
    for (const f of EXPORT_FEATURES) assert.ok(EXPORT_CAPABILITIES[o].features[f].note.length > 10, `${o}.${f}`);
  }
});

test("disclosure matches the real exporters for links, hrefs, code, motion, states and fonts", () => {
  const doc = everything(), before = JSON.stringify(doc), out = outputs(doc);
  assert.equal(JSON.stringify(doc), before);
  for (const o of EXPORT_OUTPUTS) {
    const caps = EXPORT_CAPABILITIES[o].features, html = out[o]!;
    // Enlaces del prototipo: solo el HTML interactivo lleva datos de navegación.
    assert.equal(html.includes('"targetId":"next"'), caps.links.support === "full", `${o} links`);
    // Enlaces web: se quitan en el prototipo y se conservan en el resto.
    assert.equal(html.includes("https://example.com/destino"), caps.hrefs.support !== "none", `${o} hrefs`);
    // Código: la configuración nunca llega a ninguna salida.
    assert.equal(caps.code.support, "partial"); assert.ok(!html.includes("SecretoCodigo"), `${o} code`);
    // Motion: ningún exportador de código incluye fotogramas.
    assert.equal(caps.motion.support, "none"); assert.ok(!html.includes(MOTION_COLOR) && !html.includes("@keyframes"), `${o} motion`);
    // Estados: nadie los conecta a la interacción; React los ofrece como valor de la propiedad de variante.
    assert.ok(!/onMouse|onPointer|:hover|hover:/.test(html), `${o} states wiring`);
    // El HTML interactivo lleva también el frame del conjunto de variantes: se mira solo la pantalla.
    const scoped = o === "prototype-html" ? html.split('<template data-frame="screen">')[1]!.split("</template>")[0]! : html;
    assert.equal(scoped.includes("#222222"), caps.states.support === "partial", `${o} states`);
  }
  // Fuentes de Google: React avisa de la hoja y el HTML la enlaza (necesita red); el sitio las incrusta en el servidor.
  assert.ok(out.react!.includes("fonts.googleapis.com") && out.html!.includes("fonts.googleapis.com") && out["prototype-html"]!.includes("fonts.googleapis.com"));
  assert.ok(!out.site!.includes("fonts.googleapis.com"));
  assert.equal(EXPORT_CAPABILITIES.site.features.fonts.support, "full");
  assert.ok(out.react!.includes('state === "hover"'));
});

test("assessment lists only the features in scope and only the incomplete ones as limits", () => {
  const doc = everything(), screen = doc.pages[0]!.children.find((n) => n.id === "screen")!;
  const proto = assessExport(doc, "prototype-html", [screen]);
  assert.deepEqual(proto.used, ["links", "states", "motion", "fonts", "code", "hrefs"]);
  assert.ok(!proto.limits.some((l) => l.feature === "links"));
  assert.ok(proto.limits.some((l) => l.feature === "hrefs" && l.support === "none"));
  const next = doc.pages[0]!.children.find((n) => n.id === "next")!;
  assert.deepEqual(assessExport(doc, "react", [next]).used, []);
  assert.deepEqual(assessExport(doc, "react", [next]).limits, []);
  const site = assessExport(doc, "site", [screen]);
  assert.ok(!site.limits.some((l) => l.feature === "fonts"));
});

test("assessment is bounded and reports truncation", () => {
  const doc = blankDocument("Grande");
  doc.pages[0]!.children = [{ id: "root", type: "frame", children: Array.from({ length: EXPORT_ASSESS_MAX_NODES + 5 }, (_, i) => ({ id: `n${i}`, type: "text", text: "x" }) as JavNode) }];
  assert.equal(assessExport(doc, "html").truncated, true);
});

// --- Revisión 1: árbol efectivo (instancias, overrides, slots), fuentes resueltas y Code Connect ---

function component(): JavDocument {
  const doc = blankDocument("Efectivo");
  doc.pages[0]!.children = [
    { id: "card", type: "frame", reusable: true, children: [
      { id: "card-title", type: "text", text: "Hola", fontFamily: "Roboto" },
      { id: "card-link", type: "text", text: "Ver", href: "https://example.com/componente" },
    ] },
    { id: "screen", type: "frame", width: 300, height: 200, children: [{ id: "inst", type: "instance", ref: "card" }] },
  ];
  return doc;
}

test("fonts: default Inter, tables and path text count because the real HTML requests them", () => {
  const doc = blankDocument("Inter");
  doc.pages[0]!.children = [
    { id: "plain", type: "frame", width: 100, height: 100, children: [{ id: "t", type: "text", text: "Inter por defecto" }] },
  ];
  const root = doc.pages[0]!.children[0]!;
  assert.ok(exportPrototypeHtml(doc, "plain").html.includes("fonts.googleapis.com"));
  assert.ok(assessExport(doc, "prototype-html", [root]).used.includes("fonts"));
  assert.ok(assessExport(doc, "html", [root]).used.includes("fonts"));
  // React deja Inter fuera de la hoja de Google: el catálogo debe decirlo.
  const react = exportCode(doc, { ids: ["plain"] }, "react-tailwind", { fullDocument: true });
  assert.ok(!`${react.code}${react.css ?? ""}`.includes("fonts.googleapis.com"));
  assert.match(EXPORT_CAPABILITIES.react.features.fonts.note, /Inter/);
  root.children = [{ id: "tbl", type: "table", table: { columns: [120], rows: [["1"]], header: false } }];
  assert.ok(assessExport(doc, "html", [root]).used.includes("fonts"));
});

test("instances: referenced component fonts and hrefs are found in the effective tree", () => {
  const doc = component(), screen = doc.pages[0]!.children[1]!;
  const html = exportCode(doc, { ids: ["screen"] }, "html-css", { fullDocument: true }).code;
  assert.ok(html.includes("https://example.com/componente") && html.includes("Roboto"));
  const a = assessExport(doc, "html", [screen]);
  assert.ok(a.used.includes("hrefs") && a.used.includes("fonts"), JSON.stringify(a.used));
});

test("instances: an href set by override is found", () => {
  const doc = component();
  doc.pages[0]!.children[0]!.children = [{ id: "card-title", type: "text", text: "Hola" }];
  const inst = doc.pages[0]!.children[1]!.children![0]!;
  inst.overrides = { "card-title": { href: "https://example.com/override" } };
  assert.ok(exportCode(doc, { ids: ["screen"] }, "html-css", { fullDocument: true }).code.includes("https://example.com/override"));
  assert.ok(assessExport(doc, "html", [doc.pages[0]!.children[1]!]).used.includes("hrefs"));
});

test("assessment stays bounded across instance expansion and reports truncation", () => {
  const doc = blankDocument("Expansión");
  const many = Array.from({ length: 4000 }, (_, i) => ({ id: `k${i}`, type: "text", text: "x" }) as JavNode);
  const insts = Array.from({ length: 200 }, (_, i) => ({ id: `i${i}`, type: "instance", ref: "big" }) as JavNode);
  doc.pages[0]!.children = [{ id: "big", type: "frame", reusable: true, children: many }, { id: "screen", type: "frame", children: insts }];
  const started = performance.now(), a = assessExport(doc, "html", [doc.pages[0]!.children[1]!]);
  assert.equal(a.truncated, true);
  assert.ok(performance.now() - started < 2000);
});

function connected(): JavDocument {
  const doc = blankDocument("Repo");
  doc.pages[0]!.children = [
    { id: "button", name: "Button", type: "frame", reusable: true, width: 120, height: 40, codeConnect: { module: "@/ui/button", export: "Button" },
      children: [{ id: "label", type: "text", text: "Hola" }] },
    { id: "screen", type: "frame", children: [{ id: "inst", type: "instance", ref: "button" }] },
  ];
  return doc;
}

test("Code Connect: React imports the repo component and falls back on unrepresentable overrides; disclosure says so", () => {
  const doc = connected(), screen = doc.pages[0]!.children[1]!;
  const react = exportCode(doc, { ids: ["screen"] }, "react-tailwind", { fullDocument: true });
  assert.match(react.code, /from "@\/ui\/button"/);
  const a = assessExport(doc, "react", [screen]);
  assert.ok(a.limits.some((l) => l.feature === "codeConnect" && l.support === "partial"));
  assert.match(EXPORT_CAPABILITIES.react.features.codeConnect.note, /repositorio/);
  assert.match(EXPORT_CAPABILITIES.react.features.codeConnect.note, /generado/);
  screen.children![0]!.overrides = { label: { color: "#ff0000" } };
  const fallback = exportCode(doc, { ids: ["screen"] }, "react-tailwind", { fullDocument: true });
  assert.ok(fallback.warnings.some((w) => w.startsWith("Code Connect:")));
  const html = exportCode(doc, { ids: ["screen"] }, "html-css", { fullDocument: true }).code;
  assert.doesNotMatch(html, /@\/ui\/button/);
  assert.equal(EXPORT_CAPABILITIES.html.features.codeConnect.support, "none");
  // Exportar el componente conectado directamente también importa el módulo (React lo trata como instancia).
  const direct = exportCode(connected(), { ids: ["button"] }, "react-tailwind", { fullDocument: true });
  assert.match(direct.code, /from "@\/ui\/button"/);
  assert.ok(assessExport(connected(), "react", [connected().pages[0]!.children[0]!]).used.includes("codeConnect"));
});

test("assessment states its scope", () => {
  const doc = connected();
  assert.equal(assessExport(doc, "react", [doc.pages[0]!.children[1]!]).scope, "roots");
  assert.equal(assessExport(doc, "react").scope, "document");
});

test("Code Connect: a connected instance nested inside another component is detected like the real export", () => {
  const doc = connected();
  doc.pages[0]!.children = [
    doc.pages[0]!.children[0]!,
    { id: "card", type: "frame", reusable: true, children: [{ id: "card-btn", type: "instance", ref: "button" }] },
    { id: "screen", type: "frame", children: [{ id: "inst", type: "instance", ref: "card" }] },
  ];
  const screen = doc.pages[0]!.children[2]!;
  const react = exportCode(doc, { ids: ["screen"] }, "react-tailwind", { fullDocument: true });
  assert.match(react.code, /from "@\/ui\/button"/);
  const a = assessExport(doc, "react", [screen]);
  assert.ok(a.limits.some((l) => l.feature === "codeConnect" && l.support === "partial"), JSON.stringify(a));
  assert.equal(a.truncated, false);
  assert.doesNotMatch(exportCode(doc, { ids: ["screen"] }, "html-css", { fullDocument: true }).code, /@\/ui\/button/);
  assert.ok(assessExport(doc, "html", [screen]).limits.some((l) => l.feature === "codeConnect" && l.support === "none"));
});

test("Code Connect: a connected instance placed in a slot is detected like the real export", () => {
  const doc = connected();
  doc.pages[0]!.children = [
    doc.pages[0]!.children[0]!,
    { id: "shell", type: "frame", reusable: true, children: [{ id: "body", name: "Cuerpo", type: "frame", slot: {} }] },
    { id: "screen", type: "frame", children: [{ id: "inst", type: "instance", ref: "shell", children: [{ id: "slotted", type: "instance", ref: "button", slotOf: "body" }] }] },
  ];
  const screen = doc.pages[0]!.children[2]!;
  const react = exportCode(doc, { ids: ["screen"] }, "react-tailwind", { fullDocument: true });
  assert.match(react.code, /from "@\/ui\/button"/);
  assert.ok(assessExport(doc, "react", [screen]).used.includes("codeConnect"));
});
