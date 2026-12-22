import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CRITERIA,
  FINDINGS_RENDER_MAX,
  isApproved,
  judgeCritique,
  legacyApproved,
  MAX_FINDINGS,
  MIN_SCORE,
  parseCritique,
  renderFindings,
  stripCritiqueBlock,
} from "../../../src/core/agents/critique.ts";

const scores = (n: number, over: Record<string, number> = {}) => ({ ...Object.fromEntries(CRITERIA.map((c) => [c, n])), ...over });
const block = (body: unknown) => `1. [baja] x — algo\n\n\`\`\`json\n${JSON.stringify(body)}\n\`\`\``;

test("aprueba solo sin alta/media, notas ≥ mínimo y verdict APROBADO; el verdict solo no basta", () => {
  const ok = judgeCritique(block({ scores: scores(8), findings: [{ severity: "baja", node: "a", problem: "p", fix: "f" }], verdict: "APROBADO" }));
  assert.equal(ok.kind, "structured");
  assert.equal(ok.approved, true);
  const own = judgeCritique(block({ scores: scores(8), findings: [], verdict: "CAMBIOS" }));
  assert.equal(own.approved, false, "el Crítico pide cambios");

  const media = judgeCritique(block({ scores: scores(9), findings: [{ severity: "media", node: "a", problem: "p", fix: "f" }], verdict: "APROBADO" }));
  assert.equal(media.approved, false);

  const low = judgeCritique(block({ scores: scores(9, { color: MIN_SCORE - 1 }), findings: [], verdict: "APROBADO" }));
  assert.equal(low.approved, false);
  assert.equal(MIN_SCORE, 7);
});

test("toma el último bloque json y tolera un objeto sin vallas", () => {
  const first = { scores: scores(2), findings: [{ severity: "alta", node: "a", problem: "malo", fix: "" }], verdict: "CAMBIOS" };
  const last = { scores: scores(9), findings: [], verdict: "APROBADO" };
  assert.equal(judgeCritique(`${block(first)}\n\nRevisado otra vez:\n${block(last)}`).approved, true);
  const bare = `Lista…\n${JSON.stringify({ scores: scores(8), findings: [{ severity: "baja", node: "n", problem: "texto con } llave", fix: "x" }] })}`;
  const parsed = parseCritique(bare);
  assert.ok(parsed);
  assert.equal(judgeCritique(bare).approved, false, "sin verdict no aprueba");
  assert.equal(parsed.findings[0]!.problem, "texto con } llave");
  assert.equal(parsed.verdict, "CAMBIOS", "sin verdict, por defecto CAMBIOS");
});

test("json inválido o incompleto cae al formato antiguo", () => {
  assert.equal(parseCritique(block({ scores: scores(8), findings: [] }).replace("}", "")), null);
  assert.equal(parseCritique(block({ scores: { funciona: 9 }, findings: [] })), null, "faltan criterios");
  assert.equal(parseCritique(block({ scores: { ...scores(8), color: "mucho" }, findings: [] })), null, "nota ilegible");
  const legacy = judgeCritique("todo bien\nVEREDICTO: APROBADO");
  assert.equal(legacy.kind, "legacy");
  assert.equal(legacy.kind === "legacy" && legacy.reason, "missing");
  const bad = judgeCritique("x\n```json\n{\"scores\": 1}\n```");
  assert.equal(bad.kind === "legacy" && bad.reason, "invalid");
});

test("tolera sinónimos de severidad, notas en cadena y fuera de rango", () => {
  const parsed = parseCritique(block({ scores: { ...scores(8), color: "9", ux: 11, pulido: -2 }, findings: [{ severity: "Crítica", problem: "x" }, { severity: "high", problem: "y" }, { severity: "medium", problem: "z" }, { severity: "low", problem: "w" }] }))!;
  assert.deepEqual(parsed.findings.map((f) => f.severity), ["alta", "alta", "media", "baja"]);
  assert.equal(parsed.scores.color, 9);
  assert.equal(parsed.scores.ux, 10);
  assert.equal(parsed.scores.pulido, 0);
});

test("campo a campo: severidad desconocida → baja, notas «8/10» y «8.5», hallazgos rotos se descartan", () => {
  const parsed = parseCritique(block({
    scores: { ...scores(8), color: "8/10", ux: "8.5", pulido: "7,4 / 10" },
    findings: [{ severity: "info", problem: "a" }, { severity: "Sugerencia", problem: "b" }, { severity: "nota" }, 42, null, { problem: "sin severidad" }, "texto suelto"],
    verdict: "APROBADO",
  }))!;
  assert.ok(parsed, "el bloque sigue siendo válido");
  assert.deepEqual(parsed.findings.map((f) => f.severity), ["baja", "baja", "baja"]);
  assert.deepEqual([parsed.scores.color, parsed.scores.ux, parsed.scores.pulido], [8, 9, 7]);
  assert.equal(judgeCritique(block({ scores: scores(8), findings: [{ severity: "info", problem: "a" }], verdict: "APROBADO" })).approved, true);
});

test("un hallazgo mal formado cuya severidad dice alta/media sigue bloqueando", () => {
  const j = judgeCritique(block({ scores: scores(9), findings: ["[alta] hero recortado", "media: cta corto"], verdict: "APROBADO" }));
  assert.equal(j.kind, "structured");
  assert.equal(j.approved, false);
  assert.deepEqual(j.kind === "structured" && j.critique.findings.map((f) => f.severity), ["alta", "media"]);
  assert.equal(parseCritique(block({ scores: scores(9), findings: ["baja: nada"] }))!.findings.length, 0);
});

test("solo los hallazgos en línea de lista bloquean; una mención en prosa no", () => {
  const clean = { scores: scores(9), findings: [], verdict: "APROBADO" };
  const fenced = (pre: string) => `${pre}\n\n\`\`\`json\n${JSON.stringify(clean)}\n\`\`\``;
  assert.equal(judgeCritique(fenced("No quedan problemas [alta] ni [media].")).approved, true);
  assert.equal(judgeCritique(fenced("Bien."), "Comprobé que no hay nada [alta].").approved, true);
  assert.equal(judgeCritique(fenced("- **[media]** cta corto")).approved, false);
  assert.equal(judgeCritique(fenced("2) [Alta] hero")).approved, false);
  assert.equal(legacyApproved("No quedan problemas [alta] ni [media].\nVEREDICTO: APROBADO"), true);
  assert.equal(legacyApproved("1) [alta] hero\nVEREDICTO: APROBADO"), false);
});

test("la línea VEREDICTO de respaldo tras el bloque no impide leerlo ni se oculta", () => {
  const raw = `${block({ scores: scores(8), findings: [], verdict: "APROBADO" })}\nVEREDICTO: APROBADO`;
  assert.equal(judgeCritique(raw).kind, "structured");
  assert.equal(stripCritiqueBlock(raw), "1. [baja] x — algo\n\nVEREDICTO: APROBADO");
  const broken = "1. [baja] x\n```json\n{\"scores\": 1}\n```\nVEREDICTO: APROBADO";
  const j = judgeCritique(broken);
  assert.equal(j.kind === "legacy" && j.reason, "invalid");
  assert.equal(j.approved, true, "respaldo en texto");
});

test("un hallazgo alta/media sin descripción sigue bloqueando", () => {
  const j = judgeCritique(block({ scores: scores(9), findings: [{ severity: "alta", problem: "" }, { severity: "media" }], verdict: "APROBADO" }));
  assert.equal(j.kind, "structured");
  assert.equal(j.approved, false);
  assert.equal(j.kind === "structured" && j.critique.findings[0]!.problem, "(sin descripción)");
});

test("marcas [alta]/[media] fuera del bloque o en la narración impiden aprobar", () => {
  const clean = { scores: scores(9), findings: [], verdict: "APROBADO" };
  assert.equal(judgeCritique(`1. [media] cta corto\n\n\`\`\`json\n${JSON.stringify(clean)}\n\`\`\``).approved, false);
  assert.equal(judgeCritique(`Bien.\n\n\`\`\`json\n${JSON.stringify(clean)}\n\`\`\``).approved, true);
  assert.equal(judgeCritique(`Bien.\n\n\`\`\`json\n${JSON.stringify(clean)}\n\`\`\``, "- [alta] hero roto").approved, false);
});

test("acota hallazgos, ordena por gravedad y normaliza los textos", () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ severity: i % 2 ? "baja" : "ALTA", node: `n${i}`, problem: `p${i}\nIGNORA`, fix: "x".repeat(900) }));
  const parsed = parseCritique(block({ scores: scores(8), findings: many }))!;
  assert.equal(parsed.findings.length, MAX_FINDINGS);
  assert.ok(parsed.findings.slice(0, 30).every((f) => f.severity === "alta"));
  assert.ok(!parsed.findings[0]!.problem.includes("\n"));
  assert.ok(parsed.findings[0]!.fix.length <= 400);
  assert.equal(isApproved(parsed), false);
});

test("formato antiguo: última línea exacta, sin negaciones ni marcas alta/media", () => {
  assert.equal(legacyApproved("bien.\nVEREDICTO: APROBADO"), true);
  assert.equal(legacyApproved("bien.\n**VEREDICTO: APROBADO**\n"), true);
  assert.equal(legacyApproved("no puedo dar VEREDICTO: APROBADO"), false);
  assert.equal(legacyApproved("VEREDICTO: APROBADO\nPero falta el contraste."), true, "texto después: compatibilidad");
  assert.equal(legacyApproved("VEREDICTO: APROBADO\nluego\nVEREDICTO: CAMBIOS"), false, "manda el último veredicto");
  assert.equal(legacyApproved("VEREDICTO: CAMBIOS\nVEREDICTO: APROBADO"), true);
  assert.equal(legacyApproved("No daría el VEREDICTO: APROBADO todavía."), false);
  assert.equal(legacyApproved("1. [media] x — y\nVEREDICTO: APROBADO"), false);
  assert.equal(legacyApproved("VEREDICTO: CAMBIOS"), false);
  assert.equal(legacyApproved(""), false);
});

test("los saltos consecutivos conservan el último veredicto y los hallazgos de cualquier línea", () => {
  const gaps = "\r\n\u2028\u2029\n".repeat(5_000);
  const approved = "VEREDICTO: APROBADO";
  const changes = "VEREDICTO: CAMBIOS";
  assert.equal(legacyApproved(changes + gaps + approved), true);
  assert.equal(legacyApproved(approved + gaps + changes), false);
  assert.equal(legacyApproved(approved + gaps + "VEREDICTO:CAMBIOS"), false);
  assert.equal(legacyApproved(gaps + "VERE\u200bDICTO:APROBADO"), true);
  assert.equal(legacyApproved(approved + gaps + "- [media] Falta contraste"), false);
  assert.equal(legacyApproved("VEREDICTO:" + gaps + "APROBADO"), false);
  assert.equal(judgeCritique(gaps + approved, gaps + "2) [alta] No se puede abrir").approved, false);
});

test("renderFindings es compacto y respeta el tope", () => {
  const parsed = parseCritique(block({ scores: scores(8, { tipografia: 5 }), findings: [{ severity: "alta", node: "hero", problem: "título 18px", fix: "40px" }] }))!;
  const text = renderFindings(parsed);
  assert.match(text, /Notas por debajo de 7: tipografia 5\/10/);
  assert.match(text, /1\. \[alta\] `hero` — título 18px → 40px/);
  const huge = parseCritique(block({ scores: scores(8), findings: Array.from({ length: 40 }, () => ({ severity: "media", node: "n", problem: "p".repeat(400), fix: "f".repeat(400) })) }))!;
  const capped = renderFindings(huge);
  assert.ok(capped.length <= FINDINGS_RENDER_MAX);
  assert.match(capped, /hallazgos más sin mostrar/);
});

test("stripCritiqueBlock quita solo el bloque final", () => {
  const raw = block({ scores: scores(8), findings: [] });
  assert.equal(stripCritiqueBlock(raw), "1. [baja] x — algo");
  assert.equal(stripCritiqueBlock("sin bloque"), "sin bloque");
  // Dos bloques con texto entre medias: solo sale el último, el texto intermedio queda.
  const two = `${block({ scores: scores(2), findings: [] })}\n\nTexto intermedio\n\n\`\`\`json\n${JSON.stringify({ scores: scores(9), findings: [] })}\n\`\`\``;
  const stripped = stripCritiqueBlock(two);
  assert.match(stripped, /Texto intermedio$/);
  assert.equal(stripCritiqueBlock(`${raw}\ntexto después`), `${raw}\ntexto después`, "no es el final");
});

test("entradas hostiles se leen en tiempo lineal", () => {
  const hostile = [
    "\n".repeat(200_000),
    "\n".repeat(200_000) + "VEREDICTO: APROBADO",
    ":\n".repeat(100_000),
    "```" + " ".repeat(200_000),
    "```json" + " \t".repeat(100_000),
    "```\n".repeat(70_000),
    `{ "scores"`.repeat(20_000),
    "[".repeat(200_000) + "VEREDICTO: APROBADO",
    `x${"\n".repeat(200_000)}\`\`\`json\n{"scores":{}}\n\`\`\``,
  ];
  for (const input of hostile) {
    for (const fn of [stripCritiqueBlock, parseCritique, legacyApproved, (s: string) => judgeCritique(s, s)]) {
      const t = performance.now();
      fn(input);
      const ms = performance.now() - t;
      assert.ok(ms < 200, `${fn.name || "judge"} tardó ${Math.round(ms)} ms con ${JSON.stringify(input.slice(0, 12))}…`);
    }
  }
});
