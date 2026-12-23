import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DECK_GUIDE } from "../../../src/core/agents/deckGuide.ts";
import { GUIDELINE_TOPICS, guidelines, OPS_BRIEF, OPS_REFERENCE } from "../../../src/server/api/guidelines.ts";

const MCP = readFileSync(new URL("../../../src/server/mcp.ts", import.meta.url), "utf8");
const SKILL = readFileSync(new URL("../../../skills/jav-design/SKILL.md", import.meta.url), "utf8");

test("temas nuevos registrados: anti-slop y guías especializadas", () => {
  for (const topic of ["anti-slop", "handoff", "responsive", "states", "motion", "prototype", "code"]) {
    assert.ok(GUIDELINE_TOPICS.includes(topic), topic);
    assert.ok(guidelines(topic).length > 200, topic);
  }
  assert.throws(() => guidelines("nada"), /tema desconocido/);
});

test("las guías especializadas salen de la descripción de batch pero siguen en ops", () => {
  for (const part of ["expectedDev", "expectedResponsive", "expectedVariantSet", "jav_set_motion", "jav_set_prototype_links"]) {
    assert.ok(OPS_REFERENCE.includes(part), part);
    assert.ok(!OPS_BRIEF.includes(part), part);
  }
  assert.match(guidelines("handoff"), /expectedCodeConnect/);
  assert.match(guidelines("workflow"), /jav_get_design_context/);
  assert.match(guidelines("handoff"), /jav_get_design_context\(\{contextId,check:true\}\).*current/);
  assert.match(guidelines("responsive"), /RESPONSIVE_KEYS/);
  assert.match(guidelines("states"), /pressed > hover > focus > base/);
  assert.match(guidelines("motion"), /durationMs 100–30000/);
  assert.match(guidelines("prototype"), /afterDelay/);
  assert.match(guidelines("code"), /jav_run_code/);
  assert.equal(guidelines("ops"), OPS_REFERENCE);
  for (const topic of ["handoff", "responsive", "states", "motion", "prototype"]) assert.match(OPS_BRIEF, new RegExp(`"${topic}"`));
});

test("mcp.ts: batch usa el resumen y las instrucciones llevan el bucle de verificación", () => {
  const tool = MCP.slice(MCP.indexOf('"jav_batch_design"'), MCP.indexOf("inputSchema", MCP.indexOf('"jav_batch_design"')));
  assert.ok(tool.includes("OPS_BRIEF"));
  assert.ok(!tool.includes("OPS_REFERENCE"));
  assert.ok(OPS_BRIEF.length + tool.length < 6500, `${OPS_BRIEF.length + tool.length}`);
  // Errores reales del historial de agentes (docs/agents/transcript-analysis.md).
  for (const part of ["nunca []", "nunca children, type ni id", "instancia/idHijo", "attachment:<id>", "data:image/", "nombre exacto que devuelve jav_get_state"])
    assert.ok(tool.includes(part), part);
  const shot = MCP.slice(MCP.indexOf('"jav_screenshot"'), MCP.indexOf("inputSchema", MCP.indexOf('"jav_screenshot"')));
  assert.match(shot, /fallo transitorio.*reintenta una vez/);
  assert.match(shot, /editor está cerrado.*resuelve esa precondición/);
  assert.match(shot, /Si falta evidencia vigente, dilo en la entrega/);
  const start = MCP.indexOf("instructions:");
  const instructions = MCP.slice(start, MCP.indexOf("},", start));
  for (const part of ["jav_get_state", "'workflow'", "'ui-craft'", "'anti-slop'", "jav_batch_design", "jav_screenshot", "jav_audit_design", "'critique'"])
    assert.ok(instructions.includes(part), part);
  assert.match(instructions, /agrupar secciones compatibles.*límites atómicos/);
  assert.match(instructions, /jav_screenshot y jav_audit_design de cada frame raíz modificado/);
  assert.match(instructions, /Captura secciones si la pantalla es larga o compleja/);
});

test("workflow apunta al oficio y a la auditoría antes de entregar", () => {
  const w = guidelines("workflow");
  for (const part of ['"ui-craft"', '"anti-slop"', "jav_audit_design", '"critique"']) assert.ok(w.includes(part), part);
  assert.match(w, /una sola raíz y un brief resuelto.*agrupar secciones compatibles/);
  assert.match(w, /En pantallas largas o complejas.*jav_screenshot por sección/);
  assert.match(w, /fallo transitorio.*reintenta una vez.*resuelve esa precondición/);
  assert.match(w, /jav_screenshot y jav_audit_design de cada frame raíz modificado/);
  assert.match(w, /vuelve a capturar y auditar las raíces afectadas en la revisión vigente/);
});

test("números canónicos coherentes entre temas", () => {
  const craft = guidelines("ui-craft");
  assert.match(craft, /4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96 · 128/);
  assert.match(craft, /12 · 14 · 16 · 20 · 24 · 32 · 40 · 56 · 72/);
  assert.match(craft, /≥ 24 px, o ≥ 18\.66 px/);
  assert.match(craft, /36–44 en escritorio, ≥ 44/);
  assert.doesNotMatch(craft, /Nada de 13, 15, 22 sueltos/);
  assert.doesNotMatch(craft, /texto ≥ 18 px/);
  assert.match(guidelines("layout"), /96, 128/);
  assert.doesNotMatch(guidelines("jav-style"), /un único color fuerte/);
  for (const topic of ["workflow", "typography"]) assert.doesNotMatch(guidelines(topic), /[Mm]áximo dos familias por diseño/, topic);
  assert.doesNotMatch(SKILL, /máximo dos familias por diseño/);
});

test("landing: secciones como opciones, eyebrow opcional", () => {
  const landing = guidelines("landing");
  assert.doesNotMatch(landing, /nav → hero/);
  assert.doesNotMatch(landing, /Cada sección abre con/);
  assert.match(landing, /eyebrow es opcional/);
  assert.match(landing, /frame raíz completo.*página es larga.*jav_screenshot sobre la sección/);
});

test("anti-slop y critique: lista, comprobación y rúbrica JSON", () => {
  const slop = guidelines("anti-slop");
  for (const part of ["Emoji", "Glassmorphism", "lorem", "Pill", "inventados"]) assert.ok(slop.toLowerCase().includes(part.toLowerCase()), part);
  assert.ok((slop.match(/^- ¿/gm) ?? []).length >= 6);
  const critique = guidelines("critique");
  for (const part of ["jav_audit_design", "jav_get_text_fit", "jav_get_nodes", '"scores"', '"findings"', '"verdict"', "VEREDICTO: APROBADO"])
    assert.ok(critique.includes(part), part);
  for (const key of ["funciona", "jerarquia", "layout", "tipografia", "color", "consistencia", "ux", "pulido"]) assert.ok(critique.includes(`"${key}"`), key);
});

test("skill pública: estructura, punteros a guías y bucle con auditoría", () => {
  const flow = SKILL.slice(SKILL.indexOf("## Flujo"), SKILL.indexOf("## Reglas de oro"));
  assert.match(flow, /^## Flujo\n\n1\. /);
  assert.match(flow, /jav_audit_design/);
  assert.match(flow, /agrupar secciones compatibles dentro de los límites atómicos/);
  assert.match(flow, /capturar y auditar las raíces afectadas tras corregir/);
  assert.ok(SKILL.indexOf("## Entrega a desarrollo") > SKILL.indexOf("## Ejemplo mínimo"));
  for (const topic of ["prototype", "motion", "states", "responsive", "code"]) assert.ok(SKILL.includes(`jav_get_guidelines("${topic}")`), topic);
  assert.ok(!SKILL.includes("600 millones píxeles"));
});

test("deck: reglas visuales por diapositiva", () => {
  assert.match(DECK_GUIDE, /≤ 40 palabras/);
  assert.match(DECK_GUIDE, /título 40–56/);
  assert.match(DECK_GUIDE, /cuerpo ≥ 24/);
  assert.match(DECK_GUIDE, /80–120/);
});
