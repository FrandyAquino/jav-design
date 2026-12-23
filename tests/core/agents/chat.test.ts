import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AGENT_NAMES,
  agentLabel,
  AGENT_NAME_MAX,
  MAX_AGENT_NAMES,
  isReservedAgentName,
  parseAgentNames,
  pickAgentName,
  RESERVED_AGENT_NAMES,
  ATTACHMENT_ID,
  ATTACHMENT_NAME_MAX,
  attachmentUrl,
  cleanAttachmentName,
  humanizeToolNames,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_SIDE,
  MAX_ATTACHMENTS,
  MAX_CANVAS_IMAGE_BYTES,
  PROVIDERS,
  toolLabel,
  ATTACHMENT_SOURCES,
  isAttachmentSource,
  MAX_QUEUE,
} from "../../../src/core/agents/chat.ts";

test("toolLabel traduce herramientas conocidas y nunca muestra jav_* crudo", () => {
  assert.equal(toolLabel("jav_screenshot"), "Captura");
  assert.equal(toolLabel("jav_get_reference"), "Consultando referencia");
  assert.equal(toolLabel("jav_algo_nuevo"), "Paso de Jav");
  assert.equal(toolLabel(undefined), "Paso");
  assert.equal(toolLabel("Bash"), "Bash");
  assert.equal(toolLabel("constructor"), "constructor");
});

test("humanizeToolNames quita paréntesis con herramientas", () => {
  assert.equal(humanizeToolNames("Crea en un espacio libre (jav_find_space) una tarjeta"), "Crea en un espacio libre una tarjeta");
  assert.equal(humanizeToolNames("Crea en un espacio libre (`jav_find_space`) una tarjeta"), "Crea en un espacio libre una tarjeta");
  assert.equal(humanizeToolNames("Busca espacio (jav_find_space)."), "Busca espacio.");
});

test("humanizeToolNames sustituye nombres sueltos por la etiqueta", () => {
  assert.equal(humanizeToolNames("Usé `jav_screenshot` para verificar"), "Usé «Captura» para verificar");
  assert.equal(humanizeToolNames("Usé jav_screenshot para verificar"), "Usé «Captura» para verificar");
  assert.equal(humanizeToolNames("Llamé a jav_algo_nuevo"), "Llamé a «Paso de Jav»");
});

test("humanizeToolNames deja intacto el texto sin herramientas y conserva saltos de línea", () => {
  assert.equal(humanizeToolNames("sin herramientas"), "sin herramientas");
  assert.equal(humanizeToolNames("uno\n\ndos (jav_undo)\ntres"), "uno\n\ndos\ntres");
});

test("Codex por defecto explica de dónde sale el modelo", () => {
  const codex = PROVIDERS.find((p) => p.id === "codex")!;
  assert.equal(codex.models[0].hint, "Tu modelo de Codex");
});

test("humanizeToolNames conserva sangría de listas y espacios dobles fuera de herramientas", () => {
  const md = "- uno\n  - sub\n    - subsub\nDos  espacios\ty tab";
  assert.equal(humanizeToolNames(md), md);
  assert.equal(humanizeToolNames("- a (jav_undo)\n  - sub con jav_undo"), "- a\n  - sub con «Deshaciendo»");
});

test("humanizeToolNames no toca bloques de código", () => {
  const code = "```\nfoo  bar (jav_undo)\n  jav_screenshot\n```";
  assert.equal(humanizeToolNames(`Usé jav_undo\n${code}\nfin  (jav_undo)`), `Usé «Deshaciendo»\n${code}\nfin`);
  const abierto = "texto jav_undo\n```js\na  jav_undo";
  assert.equal(humanizeToolNames(abierto), "texto «Deshaciendo»\n```js\na  jav_undo");
});

test("cleanAttachmentName deja solo letras, números, espacios y ._()-", () => {
  assert.equal(cleanAttachmentName("captura-login.png", "png"), "captura-login.png");
  assert.equal(cleanAttachmentName("Diseño (final) v2.jpg", "jpeg"), "Diseño (final) v2.jpg");
  assert.equal(cleanAttachmentName("../../x.png", "png"), "x.png");
  assert.equal(cleanAttachmentName("..\\..\\etc\\passwd", "png"), "etc passwd");
  assert.equal(cleanAttachmentName("a\u0000b\nc\td‮.png", "png"), "a b c d .png");
  assert.equal(cleanAttachmentName("🎨 logo 🚀.webp", "webp"), "logo .webp");
  assert.equal(cleanAttachmentName("<img src=x onerror=alert(1)>.gif", "gif"), "img src x onerror alert(1) .gif");
  assert.equal(cleanAttachmentName("-rf.png", "png"), "rf.png");
});

test("cleanAttachmentName usa imagen.{ext} si no queda nada", () => {
  assert.equal(cleanAttachmentName("", "png"), "imagen.png");
  assert.equal(cleanAttachmentName("   ", "jpeg"), "imagen.jpg");
  assert.equal(cleanAttachmentName("🎨🚀", "webp"), "imagen.webp");
  assert.equal(cleanAttachmentName("../..", "gif"), "imagen.gif");
  assert.equal(cleanAttachmentName(".png", "png"), "imagen.png");
  assert.equal(cleanAttachmentName(undefined as unknown as string, "png"), "imagen.png");
});

test("cleanAttachmentName recorta a 80 caracteres conservando la extensión", () => {
  const out = cleanAttachmentName(`${"a".repeat(200)}.png`, "png");
  assert.equal(out.length, ATTACHMENT_NAME_MAX);
  assert.ok(out.endsWith("a.png"));
  assert.equal(cleanAttachmentName("b".repeat(100), "png"), "b".repeat(80));
});

test("attachmentUrl y constantes de adjuntos", () => {
  const id = "3fa9".padEnd(32, "0");
  assert.equal(attachmentUrl({ id, type: "png" }), `/api/attachments/${id}.png`);
  assert.equal(attachmentUrl({ id, type: "jpeg" }), `/api/attachments/${id}.jpg`);
  assert.equal(attachmentUrl({ id, type: "webp" }), `/api/attachments/${id}.webp`);
  assert.equal(attachmentUrl({ id, type: "gif" }), `/api/attachments/${id}.gif`);
  assert.equal(attachmentUrl({ id: "../x", type: "png" }), "/api/attachments/..%2Fx.png");
  assert.ok(ATTACHMENT_ID.test(id));
  for (const bad of ["../x", id.toUpperCase(), id.slice(1), `${id}0`, `${id}\n`]) assert.equal(ATTACHMENT_ID.test(bad), false, bad);
  assert.equal(MAX_ATTACHMENTS, 6);
  assert.equal(MAX_ATTACHMENT_BYTES, 5 * 1024 * 1024);
  assert.equal(MAX_ATTACHMENT_SIDE, 8000);
  assert.equal(MAX_CANVAS_IMAGE_BYTES, 3 * 1024 * 1024);
});

test("pickAgentName no repite nombres en uso y numera cuando se agota el banco", () => {
  const first = pickAgentName([], () => 0);
  assert.equal(first, AGENT_NAMES[0]);
  assert.notEqual(pickAgentName([first], () => 0), first);
  assert.equal(pickAgentName(AGENT_NAMES), `${AGENT_NAMES[0]} 2`);
  assert.equal(pickAgentName([...AGENT_NAMES, `${AGENT_NAMES[0]} 2`]), `${AGENT_NAMES[1]} 2`);
});

test("agentLabel firma con nombre y rol; sin nombre, solo el rol", () => {
  assert.equal(agentLabel("Nova", "designer"), "Nova · Diseñador");
  assert.equal(agentLabel("Nova", "critic"), "Nova · Crítico");
  assert.equal(agentLabel(undefined, "designer"), "Diseñador");
});

test("parseAgentNames limpia, deduplica y descarta nombres inválidos", () => {
  assert.deepEqual(parseAgentNames(" Ana ,bruno\nAna, , Iñaki  Pérez "), ["Ana", "bruno", "Iñaki Pérez"]);
  assert.deepEqual(parseAgentNames(["Zoe", 3, "zoe", "O'Neil"]), ["Zoe", "O'Neil"]);
  // Nada que parezca una opción, un separador de la firma o un salto raro.
  assert.deepEqual(parseAgentNames("-rm, Nova · Crítico, <b>, $X, ok"), ["ok"]);
  assert.deepEqual(parseAgentNames("x".repeat(AGENT_NAME_MAX + 1)), []);
  assert.equal(parseAgentNames(Array.from({ length: 60 }, (_, i) => `N${i}`)).length, MAX_AGENT_NAMES);
  assert.deepEqual(parseAgentNames(undefined), []);
});

test("parseAgentNames: «Tú» y «Jav Agent» están reservados, con cualquier mayúscula o acento", () => {
  assert.deepEqual([...RESERVED_AGENT_NAMES], ["Tú", "Jav Agent"]);
  const variants = ["Tú", "tú", "TÚ", "Tu", "tu", "TU", "Tu\u0301", "TU\u0301", "Jav Agent", "jav agent", "JAV  AGENT", " Jáv Agent "];
  for (const v of variants) assert.equal(isReservedAgentName(v), true, v);
  assert.deepEqual(parseAgentNames(variants), []);
  assert.deepEqual(parseAgentNames("Tú, Nova, Jav Agent, Tuna, Jav, Agent"), ["Nova", "Tuna", "Jav", "Agent"]);
  assert.equal(isReservedAgentName("Tuna"), false);
  assert.equal(isReservedAgentName("Jav Agente"), false);
});

test("pickAgentName usa los nombres propios y vuelve al banco si no hay", () => {
  assert.equal(pickAgentName([], () => 0, ["Ana", "Bea"]), "Ana");
  assert.equal(pickAgentName(["Ana"], () => 0, ["Ana", "Bea"]), "Bea");
  assert.equal(pickAgentName(["Ana", "Bea"], () => 0, ["Ana", "Bea"]), "Ana 2");
  assert.equal(pickAgentName([], () => 0, []), AGENT_NAMES[0]);
});

test("origen de adjuntos: lista blanca con «selection» (spec 022 · D6)", () => {
  assert.deepEqual([...ATTACHMENT_SOURCES], ["upload", "capture", "selection"]);
  for (const ok of ATTACHMENT_SOURCES) assert.ok(isAttachmentSource(ok));
  for (const bad of ["", "Selection", "toString", "__proto__", 1, null, undefined]) assert.ok(!isAttachmentSource(bad));
});

test("cola: tope de 5 mensajes (spec 022 · D5)", () => {
  assert.equal(MAX_QUEUE, 5);
});
