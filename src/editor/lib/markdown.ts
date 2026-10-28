/**
 * Markdown mínimo del chat, puro (sin React ni DOM) para poder probarlo con `tsx --test`.
 * No crea enlaces ni URLs: el texto viene de agentes que leen documentos.
 */

export type MdBlock =
  | { kind: "code"; text: string }
  | { kind: "id"; id: string; raw: string }
  | { kind: "heading"; text: string }
  | { kind: "para"; lines: string[] }
  | { kind: "list"; ordered: boolean; start: number; items: string[] };

const BULLET = /^(\s*)[-*•]\s+(.*)$/;
const NUMBER = /^(\s*)(\d+)[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,3}\s+(.*)$/;
const CONTINUATION = /^\s{2,}\S/;

/** Párrafo que es solo un id (con backticks balanceados o sin ellos). */
const LONE_ID = /^(`?)([\w/-]+)\1$/;

export function parseMarkdown(text: string): MdBlock[] {
  const out: MdBlock[] = [];
  const parts = text.split(/```[\w-]*\n?([\s\S]*?)```/g);
  parts.forEach((part, i) => {
    if (i % 2 === 1) {
      out.push({ kind: "code", text: part.trimEnd() });
      return;
    }
    for (const para of part.split(/\n{2,}/)) {
      if (!para.trim()) continue;
      const lone = LONE_ID.exec(para.trim());
      if (lone) {
        out.push({ kind: "id", id: lone[2]!, raw: para.trim() });
        continue;
      }
      parseParagraph(para, out);
    }
  });
  return out;
}

function parseParagraph(para: string, out: MdBlock[]): void {
  let plain: string[] = [];
  let list: Extract<MdBlock, { kind: "list" }> | null = null;
  const flushPlain = () => {
    if (plain.length) out.push({ kind: "para", lines: plain });
    plain = [];
  };
  const flushList = () => {
    list = null;
  };
  for (const line of para.split("\n")) {
    const heading = HEADING.exec(line);
    if (heading) {
      flushPlain();
      flushList();
      out.push({ kind: "heading", text: heading[1]!.trim() });
      continue;
    }
    const bullet = BULLET.exec(line);
    const number = bullet ? null : NUMBER.exec(line);
    if (bullet || number) {
      flushPlain();
      const ordered = !!number;
      if (!list || list.ordered !== ordered) {
        list = { kind: "list", ordered, start: number ? Number(number[2]) : 1, items: [] };
        out.push(list);
      }
      list.items.push((bullet ? bullet[2]! : number![3]!).trim());
      continue;
    }
    if (list && CONTINUATION.test(line)) {
      list.items[list.items.length - 1] += " " + line.trim();
      continue;
    }
    flushList();
    plain.push(line);
  }
  flushPlain();
}

export type Severity = "alta" | "media" | "baja";
export interface Finding {
  severity: Severity | null;
  text: string;
}
export type CritiqueSegment = { kind: "text"; text: string } | { kind: "findings"; items: Finding[] };

const SEVERITY = /^(?:\[\s*(alta|media|baja)\s*\]|(alta|media|baja)\s*:)\s*/i;

function toFinding(raw: string, bare = true): Finding {
  const m = SEVERITY.exec(raw);
  if (m && !bare && !m[1]) return { severity: null, text: raw.trim() };
  if (!m) return { severity: null, text: raw.trim() };
  return { severity: (m[1] ?? m[2])!.toLowerCase() as Severity, text: raw.slice(m[0].length).trim() };
}

export function parseCritique(text: string): {
  verdict: "APROBADO" | "CAMBIOS" | null;
  structured: boolean;
  segments: CritiqueSegment[];
} {
  const verdict = (/VEREDICTO:\s*(APROBADO|CAMBIOS)/i.exec(text)?.[1]?.toUpperCase() as "APROBADO" | "CAMBIOS" | undefined) ?? null;
  const body = text.replace(/\n?.*VEREDICTO:\s*(APROBADO|CAMBIOS).*$/im, "").trim();

  type Line = { raw: string; finding: Finding | null; numbered: boolean };
  const lines: Line[] = body.split("\n").map((raw) => {
    const number = NUMBER.exec(raw);
    if (number) return { raw, finding: toFinding(number[3]!), numbered: true };
    const bullet = BULLET.exec(raw);
    if (bullet) {
      const f = toFinding(bullet[2]!, false);
      if (f.severity) return { raw, finding: f, numbered: false };
    }
    return { raw, finding: null, numbered: false };
  });

  const withSeverity = lines.filter((l) => l.finding?.severity).length;
  const numbered = lines.filter((l) => l.numbered).length;
  const content = lines.filter((l) => l.raw.trim() && !(l.finding === null && CONTINUATION.test(l.raw))).length;
  const structured = withSeverity >= 1 || (numbered >= 2 && numbered >= content - 2);
  if (!structured) return { verdict, structured, segments: [{ kind: "text", text: body }] };

  const segments: CritiqueSegment[] = [];
  let pending: string[] = [];
  let current: Finding[] | null = null;
  let lastWasFinding = false;
  const flushText = () => {
    const t = pending.join("\n").trim();
    pending = [];
    if (t) {
      segments.push({ kind: "text", text: t });
      current = null;
    }
  };
  for (const l of lines) {
    if (l.finding) {
      flushText();
      if (!current) {
        current = [];
        segments.push({ kind: "findings", items: current });
      }
      current.push(l.finding);
      lastWasFinding = true;
      continue;
    }
    if (lastWasFinding && current && CONTINUATION.test(l.raw)) {
      const last = current[current.length - 1]!;
      last.text = `${last.text} ${l.raw.trim()}`;
      continue;
    }
    if (l.raw.trim()) lastWasFinding = false;
    pending.push(l.raw);
  }
  flushText();
  return { verdict, structured, segments };
}
