/**
 * Hallazgos de los revisores (crítico, revisor de código, seguridad) a partir de su informe en texto.
 * El informe es salida de un modelo: se interpreta como datos con un formato fijo (el de las skills
 * jav-critique-app y jav-security), nunca como instrucciones.
 */
import { createHash } from "node:crypto";
import type { Finding, Severity, Verdict } from "./model.ts";

const SEVERITY: Record<string, Severity> = {
  crítica: "critical",
  critica: "critical",
  critical: "critical",
  alta: "high",
  high: "high",
  media: "medium",
  medium: "medium",
  baja: "low",
  low: "low",
  // Escala del breaker (jav-design-breaker) por compatibilidad: nada se pierde en silencio.
  p0: "high",
  p1: "medium",
  p2: "low",
  p3: "low",
};
const RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };

export function atLeast(severity: Severity, threshold: Severity): boolean {
  return RANK[severity] >= RANK[threshold];
}

// `[alta] src/x.ts:12 — problema — escenario — arreglo`, con numeración o viñeta opcional delante.
const LINE_RE = /^\s*(?:>\s*)?(?:\d+[.)]\s*|[-*]\s*)?\*{0,2}\[(crítica|critica|critical|alta|high|media|medium|baja|low|p[0-3])\]\*{0,2}\s*(.*)$/i;
const LOCATION_RE = /^\**`?([\w./@-]+\.[a-z0-9]+)(?::(\d+))?(?:[-–]\d+)?`?/i;
/**
 * Línea que abre con una severidad bloqueante en otro formato (al principio, tras viñeta o numeración, o como
 * celda de una fila de tabla): no puede pasar desapercibida. Anclada: `x[p0]` en código citado o «P0/P1» en
 * prosa no son hallazgos. Las prioridades, solo en mayúscula (`p0` suele ser un identificador).
 */
const LIST_PREFIX = String.raw`^\s*(?:>\s*)?(?:\d+[.)]\s*|[-*+]\s+)?`;
/** Celda exacta de una fila de tabla (la línea empieza por `|`). */
const tableCell = (cell: string) => String.raw`^\s*\|(?:[^|]*\|)*?\s*(?:${cell})\s*\|`;
const LOOSE_WORDS = "crítica|critica|critical|alta|high|media|medium";
const LOOSE_RE = new RegExp(`${LIST_PREFIX}(?:\\*{0,2}\\[(?:${LOOSE_WORDS})\\]|\\*\\*(?:crítica|critica|alta|media)\\*\\*)|${tableCell(LOOSE_WORDS)}`, "i");
/** Escala del breaker sin corchetes al principio de la línea (`P1 src/x.ts — …`, `- **P0**: …`): se lee como un hallazgo más. */
const PRIORITY_LINE_RE = /^\s*(?:>\s*)?(?:\d+[.)]\s*|[-*]\s*)?\*{0,2}(P[0-3])\*{0,2}(?:\s*[:·—–-]\s*|\s+)(.+)$/;
/** P0/P1 al abrir la línea con otro formato (`P0,`, `(P1)`…): formato no reconocido, falla en cerrado. */
const LOOSE_PRIORITY_RE = new RegExp(`${LIST_PREFIX}(?:\\*{0,2}[([]?P[01](?=[\\s:)\\]/,|*]|$))|${tableCell("P[01]")}`);
const VERDICT_RE = /VEREDICTO:\s*\**\s*(APROBADO|CAMBIOS)/gi;

/** Huella estable de un hallazgo: igual archivo + mismo problema = mismo hallazgo, venga del carril que venga. */
export function fingerprint(file: string | undefined, title: string): string {
  const norm = title.toLowerCase().replace(/[`*_]/g, "").replace(/\s+/g, " ").trim();
  return createHash("sha256").update(`${file ?? ""}\n${norm}`).digest("hex").slice(0, 16);
}

export function parseReview(lane: string, text: string): { verdict: Verdict; findings: Finding[] } {
  const findings: Finding[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = LINE_RE.exec(raw) ?? PRIORITY_LINE_RE.exec(raw);
    if (!m) {
      // Fallar en cerrado: un hallazgo mal formateado cuenta como medio hasta que el revisor lo repita bien.
      if ((LOOSE_RE.test(raw) || LOOSE_PRIORITY_RE.test(raw)) && !/VEREDICTO/i.test(raw)) {
        const line = stripControl(raw).trim();
        const title = `hallazgo con formato no reconocido: ${line.slice(0, 160)}`;
        findings.push({ fingerprint: fingerprint(undefined, title), lane, severity: "medium", title, detail: line.slice(0, 2000) });
      }
      continue;
    }
    const severity = SEVERITY[m[1]!.toLowerCase()]!;
    const body = stripControl(m[2]!).trim();
    const parts = body.split(/\s+[—–]\s+|\s+--\s+/);
    let head = parts[0]!;
    let file: string | undefined;
    let line: number | undefined;
    const loc = LOCATION_RE.exec(head);
    if (loc && (loc[1]!.includes("/") || loc[2] !== undefined || /^[\w.-]+\.(json|ts|tsx|js|mjs|cjs|md|sh|ya?ml|html|css)$/i.test(loc[1]!))) {
      file = loc[1];
      line = loc[2] ? Number(loc[2]) : undefined;
      head = head.slice(loc[0].length).replace(/^\**\s*/, "").trim();
    }
    // Si la primera parte era solo la ubicación, el problema es la siguiente.
    const title = (head || parts[1] || body || "(hallazgo sin descripción)").slice(0, 200);
    findings.push({ fingerprint: fingerprint(file, title), lane, severity, title, file, line, detail: body.slice(0, 2000) });
  }
  const verdicts = [...text.matchAll(VERDICT_RE)];
  const last = verdicts.at(-1)?.[1]?.toUpperCase();
  const verdict: Verdict = last === "APROBADO" ? "approved" : last === "CAMBIOS" ? "changes" : "missing";
  return { verdict, findings };
}

/** Une hallazgos de varios carriles: una entrada por huella, con la severidad más alta. */
export function dedupe(findings: readonly Finding[]): (Finding & { lanes: string[] })[] {
  const byPrint = new Map<string, Finding & { lanes: string[] }>();
  for (const f of findings) {
    const prev = byPrint.get(f.fingerprint);
    if (!prev) byPrint.set(f.fingerprint, { ...f, lanes: [f.lane] });
    else {
      if (!prev.lanes.includes(f.lane)) prev.lanes.push(f.lane);
      if (RANK[f.severity] > RANK[prev.severity]) prev.severity = f.severity;
    }
  }
  return [...byPrint.values()].sort((a, b) => RANK[b.severity] - RANK[a.severity]);
}

/** Plantillas que no son un secreto: `${NOMBRE}`, `$NOMBRE` (mayúsculas), `<nombre>` y lo ya redactado. */
const PLACEHOLDER = String.raw`\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Z_][A-Z0-9_]*|<[a-z_-]+>|\[REDACTADO\]`;

// Credenciales con forma reconocible: no deben llegar a registros ni artefactos.
const SECRET_PATTERNS: RegExp[] = [
  // Sin letra ni dígito delante: `task-…`/`risk-…` no cuentan como `sk-…`, pero `KEY_sk-…` sí.
  /(?<![A-Za-z0-9])sk-ant-[A-Za-z0-9_-]{16,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\bAIza[0-9A-Za-z_-]{35}/g,
  // Ni el marcador ya redactado ni plantillas completas (`${PW}`, `$TOKEN`, `<token>`) cuentan como
  // secreto; `$ecreto` o `<abc` sí. La contraseña llega hasta la última `@` antes del host, sin `/`
  // (en una URL va codificada: así `localhost:5173/@vite/client` no parece una contraseña) y acotada
  // a 256 caracteres para que una línea larga sin `@` no cueste tiempo cuadrático.
  // Sin la bandera i: `$NOMBRE` en mayúsculas es plantilla, `$ecreto` no; las mayúsculas se escriben a mano.
  new RegExp(`(\\b[A-Za-z][A-Za-z0-9+.-]*:\\/\\/[^\\s:/@]+:)(?!(?:${PLACEHOLDER})@)(?:[^\\s/@]|@(?=[^\\s/]*@)){1,256}?(?=@[^@\\s/]*(?:[\\s/]|$))`, "g"),
  // Respaldo en cerrado: una racha de más de 256 tras `usuario:` (token SAS, JWT) se redacta entera.
  new RegExp(`(\\b[A-Za-z][A-Za-z0-9+.-]*:\\/\\/[^\\s:/@]+:)(?!(?:${PLACEHOLDER})@)[^\\s/]{257,}`, "g"),
  new RegExp(`([Aa][Uu][Tt][Hh][Oo][Rr][Ii][Zz][Aa][Tt][Ii][Oo][Nn]["']?\\s*[:=]\\s*["']?(?:[Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc]|[Tt][Oo][Kk][Ee][Nn])\\s+)(?!(?:${PLACEHOLDER})(?:[\\s"'\`]|$))[^\\s"'\`]+`, "g"),
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
];

// Secuencias de control (ANSI, retorno de carro…): un informe manipulado podría ocultar líneas en la
// terminal donde la persona aprueba. Se conservan \n y \t.
// También bidi (U+202A–202E, U+2066–2069) y separadores U+2028/2029: invierten o parten el texto.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;

export function stripControl(text: string): string {
  return text.replace(CONTROL, "");
}

/** Primera línea con forma de credencial, para decir dónde está en vez de solo rechazar. */
export function findSecret(text: string): { line: number; match: string } | null {
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const re of SECRET_PATTERNS) {
      const m = new RegExp(re.source, re.flags.replace("g", "")).exec(lines[i]!);
      // Solo el comienzo: el mensaje de error no debe repetir el secreto.
      if (m) return { line: i + 1, match: m[0].slice(0, 4) };
    }
  }
  return null;
}

export function redact(text: string): string {
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, (match, prefix?: unknown) => (typeof prefix === "string" && match.startsWith(prefix) ? `${prefix}[REDACTADO]` : "[REDACTADO]"));
  return out;
}
