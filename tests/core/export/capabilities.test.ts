import assert from "node:assert/strict";
import { test } from "node:test";
import { assessExport, EXPORT_ASSESS_MAX_NODES, EXPORT_CAPABILITIES, EXPORT_FEATURES, EXPORT_OUTPUTS } from "../../../src/core/export/capabilities.ts";
import { exportCode } from "../../../src/core/export/code.ts";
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
