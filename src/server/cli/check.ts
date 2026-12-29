// `jav check <archivo.jav>`: validación y auditoría de solo lectura de un archivo local explícito.
// Sin servidor, red, proveedor, reparación ni escritura: lee el archivo una vez por su descriptor (archivo regular,
// acotado), comprueba la anidación antes de parsear, valida con `validateDocument` sin `repairDocument` y audita con
// `auditDesign` (puros). Las capas de código, plugins y referencias a recursos son datos: nunca se ejecutan ni se
// siguen. El informe no depende del reloj ni de la ruta, así el mismo archivo produce el mismo JSON. Los errores de
// validación se informan con diagnósticos cerrados (nunca el texto de la excepción, que cita claves y valores).
import { walk } from "../../core/model/tree.ts";
import { auditDesign, type AuditFinding, type DesignAudit } from "../../core/agents/designAudit.ts";
import { validateDocument } from "../../core/model/schema.ts";
import { oneLine } from "../../core/model/text.ts";
import { CliError, EXIT } from "./errors.ts";
import { currentHash, MAX_INPUT_BYTES, readInput } from "./files.ts";

/** Versión del formato del informe JSON: cambia si se quitan o renombran claves. */
export const CHECK_REPORT_VERSION = 1;
/** Versión de las reglas (validación + auditoría): cambia si un mismo archivo puede dar otro resultado. */
export const CHECK_RULES_VERSION = "2026.12-1";
/** Anidación máxima de objetos/listas JSON, comprobada antes de `JSON.parse`. */
export const MAX_CHECK_DEPTH = 256;
/** Hallazgos en el informe (el resumen cuenta todos). */
export const MAX_CHECK_FINDINGS = 200;
/** Tope del informe JSON serializado (bytes UTF-8): los hallazgos que no caben se recortan y se declara. */
export const MAX_CHECK_REPORT_BYTES = 256 * 1024;
/** Presupuesto de trabajo antes de auditar: capas (sin expandir instancias) y variables. */
export const MAX_CHECK_NODES = 50_000;
export const MAX_CHECK_VARIABLES = 10_000;

/** Códigos de salida de `jav check` (documentados en `--help` y en sprint-07). */
export const CHECK_EXIT = {
  /** Documento válido y sin hallazgos de gravedad «error» (puede haber avisos). */
  ok: EXIT.ok,
  internal: EXIT.internal,
  usage: EXIT.usage,
  /** Ilegible, no regular, demasiado grande, demasiado anidado, no UTF-8/JSON o no es un `.jav` válido. */
  invalid: EXIT.input,
  /** Documento válido con al menos un hallazgo de gravedad «error». */
  findings: 10,
  /** Documento válido que no se auditó por exceder el presupuesto de trabajo. */
  notAudited: 11,
} as const;

export const CHECK_USAGE = `Uso: jav check <archivo.jav> [--json]

Valida y audita un documento local sin modificarlo, sin red, sin servidor y sin agentes.
  --json   Un único objeto JSON determinista en stdout

Códigos de salida:
  0   válido, sin hallazgos de gravedad «error»
  3   ilegible, no es un archivo regular, pasa de ${MAX_INPUT_BYTES} bytes o ${MAX_CHECK_DEPTH} niveles, o no es un .jav válido
  10  válido, con hallazgos de gravedad «error»
  11  válido, sin auditar: más de ${MAX_CHECK_NODES} capas o ${MAX_CHECK_VARIABLES} variables
  2   argumentos inválidos · 1 error interno (también si la auditoría falla)`;

export type CheckProblem = "unreadable" | "too-large" | "too-deep" | "encoding" | "json" | "document" | "budget" | "audit-failed";

export interface CheckReport {
  ok: boolean;
  exitCode: number;
  tool: "jav check";
  reportVersion: number;
  rulesVersion: string;
  file: { bytes: number; sha256: string; unchanged: boolean } | null;
  valid: boolean;
  problem?: { code: CheckProblem; message: string };
  document?: { name: string; nameTruncated?: boolean; pages: number; nodes: number };
  summary?: DesignAudit["summary"];
  findings?: CheckFinding[];
  truncated?: boolean;
  limitations?: string[];
}

/** Profundidad máxima de `{`/`[` fuera de cadenas; para en cuanto pasa del tope (trabajo lineal). */
export function jsonDepthExceeds(text: string, max: number): boolean {
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (inString) {
      if (c === 92) i++; // «\»: salta el carácter escapado
      else if (c === 34) inString = false;
    } else if (c === 34) inString = true;
    else if (c === 123 || c === 91) {
      if (++depth > max) return true;
    } else if (c === 125 || c === 93) depth--;
  }
  return false;
}

const base = () => ({ tool: "jav check" as const, reportVersion: CHECK_REPORT_VERSION, rulesVersion: CHECK_RULES_VERSION });

function invalid(file: CheckReport["file"], code: CheckProblem, message: string): CheckReport {
  return { ok: false, exitCode: CHECK_EXIT.invalid, ...base(), file, valid: false, problem: { code, message } };
}

/** Clasifica un fallo de lectura de `readInput` sin repetir rutas ni contenido. */
function readProblem(e: unknown): { code: CheckProblem; message: string } {
  // Los mensajes de `readInput` son plantillas fijas (sin contenido); cualquier otro error se resume.
  const message = e instanceof CliError ? e.message : "entrada: no se pudo leer";
  return { code: /pesa \d+ bytes|tope/.test(message) ? "too-large" : "unreadable", message };
}

/** Comprueba bytes ya leídos (puro: lo usan `runCheck` y las pruebas). */
export function checkBytes(bytes: Uint8Array, sha256: string): CheckReport {
  const file = { bytes: bytes.length, sha256, unchanged: true };
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return invalid(file, "encoding", "entrada: no es UTF-8 válido");
  }
  if (jsonDepthExceeds(text, MAX_CHECK_DEPTH)) return invalid(file, "too-deep", `entrada: anida más de ${MAX_CHECK_DEPTH} niveles`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid(file, "json", "entrada: no es JSON válido");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return invalid(file, "document", "entrada: no es un documento Jav");
  let doc;
  try {
    doc = validateDocument(parsed, "documento");
  } catch {
    return invalid(file, "document", "entrada: no es un documento Jav válido para esta versión de las reglas");
  }
  let nodes = 0;
  for (const page of doc.pages) walk(page.children, () => { nodes++; });
  const rawName = typeof doc.name === "string" ? doc.name : "";
  const name = oneLine(rawName, 80);
  // `nameTruncated` declara que el nombre se acortó (más de 80 caracteres o espacios/controles normalizados).
  const document = { name, ...(name !== rawName ? { nameTruncated: true } : {}), pages: doc.pages.length, nodes };
  if (nodes > MAX_CHECK_NODES || Object.keys(doc.variables ?? {}).length > MAX_CHECK_VARIABLES) {
    return { ok: false, exitCode: CHECK_EXIT.notAudited, ...base(), file, valid: true, document,
      problem: { code: "budget", message: `documento válido; sin auditar: pasa de ${MAX_CHECK_NODES} capas o ${MAX_CHECK_VARIABLES} variables` } };
  }
  let audit: DesignAudit;
  try {
    audit = auditDesign(doc);
  } catch {
    return { ok: false, exitCode: CHECK_EXIT.internal, ...base(), file, valid: true, document,
      problem: { code: "audit-failed", message: "documento válido; la auditoría no pudo completarse" } };
  }
  const errors = audit.summary.errors;
  const report: CheckReport = {
    ok: errors === 0,
    exitCode: errors === 0 ? CHECK_EXIT.ok : CHECK_EXIT.findings,
    ...base(),
    file,
    valid: true,
    document: { ...document, nodes: audit.summary.nodes },
    summary: audit.summary,
    findings: [],
    truncated: audit.truncated || audit.kindCapped === true,
    limitations: audit.limitations,
  };
  return fitFindings(report, audit.findings);
}

/** Añade hallazgos acotados campo a campo mientras el informe completo quepa en el tope; si no, lo declara. */
export function fitFindings(report: CheckReport, findings: readonly AuditFinding[]): CheckReport {
  report.findings = [];
  let size = Buffer.byteLength(JSON.stringify(report)) + 16;
  for (const f of findings) {
    const { finding, clipped } = boundFinding(f);
    const bytes = Buffer.byteLength(JSON.stringify(finding)) + 1;
    if (report.findings.length >= MAX_CHECK_FINDINGS || size + bytes > MAX_CHECK_REPORT_BYTES) { report.truncated = true; break; }
    report.findings.push(finding);
    size += bytes;
    if (clipped) report.truncated = true;
  }
  return report;
}

const MAX_FINDING_IDS = 20;
const MAX_ID_CHARS = 120;

/** Hallazgo del informe: `omittedNodeIds` cuenta las capas que no caben (los ids incluidos son exactos). */
export type CheckFinding = AuditFinding & { omittedNodeIds?: number };

/** Acota un hallazgo y dice si perdió algo: ids que no caben se omiten (nunca se acortan) y los textos se recortan. */
function boundFinding(f: AuditFinding): { finding: CheckFinding; clipped: boolean } {
  let clipped = false;
  // La auditoría ya entrega textos de una línea; aquí solo se acota la longitud y se declara si se corta.
  const text = (value: string, max: number) => {
    if (value.length <= max) return value;
    clipped = true;
    return value.slice(0, max);
  };
  const nodeIds = f.nodeIds.filter((id) => id.length <= MAX_ID_CHARS).slice(0, MAX_FINDING_IDS);
  const finding: CheckFinding = { ...f, nodeIds, message: text(f.message, 300), suggestion: text(f.suggestion, 300) };
  // Suma lo que ya omitió la auditoría y lo que se omite aquí.
  const omitted = (f.omittedNodeIds ?? 0) + f.nodeIds.length - nodeIds.length;
  if (omitted > 0) {
    finding.omittedNodeIds = omitted;
    clipped = true;
  }
  if (f.variable !== undefined) finding.variable = text(f.variable, 120);
  if (f.mode !== undefined) finding.mode = text(f.mode, 80);
  if (typeof f.value === "string") finding.value = text(f.value, 60);
  return { finding, clipped };
}

export async function runCheckFile(path: string): Promise<CheckReport> {
  let input;
  try {
    input = await readInput(path, MAX_INPUT_BYTES);
  } catch (e) {
    const p = readProblem(e);
    return invalid(null, p.code, p.message);
  }
  const report = checkBytes(input.bytes, input.sha256);
  // Acredita que el archivo sigue igual tras la comprobación (nunca se abre para escribir).
  if (report.file) report.file.unchanged = (await currentHash(input.path)) === input.sha256;
  return report;
}

/** Nombre para el resumen legible: «…» final si el informe lo acortó. */
const humanName = (r: CheckReport) => `«${r.document?.name ?? ""}${r.document?.nameTruncated ? "…" : ""}»`;

/** Mensaje en una línea de hasta 200 caracteres; «…» solo si se perdió texto (no por normalizar espacios). */
const humanMessage = (message: string) => {
  const full = oneLine(message, Number.MAX_SAFE_INTEGER);
  return full.length > 200 ? `${full.slice(0, 200)}…` : full;
};

export function renderCheckHuman(r: CheckReport): string {
  const lines: string[] = [];
  if (r.valid && r.problem) {
    lines.push(`jav check: ${r.problem.message} (${r.problem.code}) · ${humanName(r)}`);
  } else if (!r.valid) {
    lines.push(`jav check: NO VÁLIDO (${r.problem?.code}) · ${r.problem?.message ?? ""}`);
  } else {
    const s = r.summary!;
    lines.push(`jav check: ${r.exitCode === CHECK_EXIT.ok ? "válido" : "válido con errores de auditoría"} · ${humanName(r)} · ${r.document?.pages} página(s), ${s.nodes} capa(s)`);
    lines.push(`auditoría: ${s.errors} error(es), ${s.warnings} aviso(s), ${s.info} informativo(s)`);
    for (const f of r.findings ?? []) if (f.severity !== "info") lines.push(`  [${f.severity === "error" ? "error" : "aviso"}] ${f.kind} · ${humanMessage(f.message)}`);
    if (r.truncated) lines.push(`  … hallazgos recortados (ver --json)`);
  }
  if (r.file) lines.push(`archivo: ${r.file.bytes} bytes, sha256 ${r.file.sha256.slice(0, 16)}… · intacto: ${r.file.unchanged ? "sí" : "NO"}`);
  lines.push(`reglas ${r.rulesVersion} · informe v${r.reportVersion} · salida ${r.exitCode}`);
  return lines.join("\n");
}

/** Despacho desde `main.ts`: `jav check …`. */
export async function runCheck(argv: readonly string[]): Promise<number> {
  const json = argv.includes("--json");
  const rest = argv.filter((a) => a !== "--json");
  if (rest.length === 1 && (rest[0] === "--help" || rest[0] === "-h")) {
    process.stdout.write(`${CHECK_USAGE}\n`);
    return CHECK_EXIT.ok;
  }
  if (rest.length !== 1 || rest[0].startsWith("-")) {
    const message = "jav check necesita exactamente un archivo .jav";
    if (json) process.stdout.write(`${JSON.stringify({ ok: false, exitCode: CHECK_EXIT.usage, ...base(), error: { code: "usage", message } })}\n`);
    else process.stderr.write(`jav: ${message}\n\n${CHECK_USAGE}\n`);
    return CHECK_EXIT.usage;
  }
  const report = await runCheckFile(rest[0]);
  if (json) process.stdout.write(`${JSON.stringify(report)}\n`);
  else (report.valid && !report.problem ? process.stdout : process.stderr).write(`${renderCheckHuman(report)}\n`);
  return report.exitCode;
}
