/**
 * Menciones `@capa` del compositor: qué se está escribiendo tras la `@`, qué capas coinciden y cómo viaja la elegida.
 * En el campo se lee «@Portada»; al enviar se añade su id («@Portada (k3x9qa)») para que el agente no la busque. Puro.
 */
import { foldText, oneLine } from "../../../core/model/text.ts";
import type { JavDocument, JavNode } from "../../../core/model/types.ts";
import { layerLabel, NODE_TYPE_LABEL } from "../../lib/doc.ts";

export interface MentionToken { query: string; start: number; end: number }
export interface MentionOption { id: string; name: string; hint: string }
/** Capa elegida: dónde empieza su «@» en el borrador, el nombre tal como quedó escrito y su id en ese documento. */
export interface Mention { start: number; name: string; id: string; docId: string }

export const MENTION_MAX = 8;
/** Tope de capas que se miran por tecla: con documentos enormes el menú sigue siendo inmediato. */
const SCAN_MAX = 6_000;
const NAME_MAX = 48;

/** `@algo` al principio o tras un espacio o paréntesis, con el cursor dentro. */
export function mentionToken(text: string, caret: number = text.length): MentionToken | null {
  const at = Math.max(0, Math.min(caret, text.length));
  const m = /(?:^|[\s(«"])@([^\s@()]{0,40})$/u.exec(text.slice(0, at));
  if (!m) return null;
  const tail = /^[^\s@()]*/u.exec(text.slice(at))![0];
  return { query: m[1]! + tail, start: at - m[1]!.length - 1, end: at + tail.length };
}

/** Nombre de una mención: una línea y sin los signos que delimitan el id. */
const mentionName = (node: JavNode) => oneLine(layerLabel(node), NAME_MAX).replace(/[()@]/g, " ").replace(/\s+/g, " ").trim();

/** Capas de la página que coinciden: primero las que empiezan igual, luego las menos profundas (los frames). */
export function mentionOptions(doc: JavDocument | null, pageId: string, query: string): MentionOption[] {
  const page = doc?.pages.find((p) => p.id === pageId);
  if (!page) return [];
  const q = foldText(query);
  const found: { option: MentionOption; score: number }[] = [];
  let level: { node: JavNode; parent: string }[] = page.children.map((node) => ({ node, parent: "" }));
  let seen = 0;
  for (let depth = 0; level.length && seen < SCAN_MAX; depth++) {
    const next: typeof level = [];
    for (const { node, parent } of level) {
      if (++seen > SCAN_MAX) break;
      const name = mentionName(node);
      const folded = foldText(name);
      if (name && (!q || folded.includes(q)) && (node.name || q)) {
        const type = NODE_TYPE_LABEL[node.type];
        found.push({ option: { id: node.id, name, hint: parent ? `${type} · ${parent}` : type }, score: (folded.startsWith(q) ? 0 : 1_000) + depth * 10 + (node.type === "frame" ? 0 : 5) });
      }
      for (const child of ("children" in node ? node.children : undefined) ?? []) next.push({ node: child, parent: name });
    }
    level = next;
    if (!q && found.length >= MENTION_MAX) break;
  }
  return found.sort((a, b) => a.score - b.score).slice(0, MENTION_MAX).map((f) => f.option);
}

/** Texto y cursor tras elegir: «@Nombre » en lugar de lo escrito. */
export function applyMention(text: string, token: MentionToken, name: string): { text: string; caret: number } {
  const after = text.slice(token.end);
  const insert = `@${name}${/^\s/.test(after) ? "" : " "}`;
  return { text: text.slice(0, token.start) + insert + after, caret: token.start + insert.length + (/^\s/.test(after) ? 1 : 0) };
}

/** Sigue las menciones tras editar el borrador: las de detrás se desplazan y la que se toca deja de serlo. */
export function shiftMentions(before: string, now: string, mentions: readonly Mention[], caret?: number): Mention[] {
  if (!mentions.length) return [];
  const { from, removed, added } = edit(before, now, caret);
  return mentions.flatMap((m) => {
    const end = m.start + m.name.length + 1;
    if (end <= from) return [m];
    return m.start >= from + removed ? [{ ...m, start: m.start + added - removed }] : [];
  });
}

/**
 * Lo que cambió entre dos textos: desde dónde, cuánto se quitó y cuánto se puso. Con texto repetido hay varias
 * lecturas posibles («@A @A » → «@A »): `caret`, donde queda el cursor tras escribir, dice cuál fue.
 */
function edit(before: string, now: string, caret?: number) {
  if (caret !== undefined) {
    const rest = now.length - caret;
    const cut = before.length - rest;
    if (cut >= 0 && before.slice(cut) === now.slice(caret)) {
      const limit = Math.min(caret, cut);
      let same = 0;
      while (same < limit && before[same] === now[same]) same++;
      return { from: same, removed: cut - same, added: caret - same };
    }
  }
  const max = Math.min(before.length, now.length);
  let from = 0;
  while (from < max && before[from] === now[from]) from++;
  let tail = 0;
  while (tail < max - from && before[before.length - 1 - tail] === now[now.length - 1 - tail]) tail++;
  return { from, removed: before.length - from - tail, added: now.length - from - tail };
}

/** Si lo añadido de golpe es un borrador que ya se vació (rechazado, movido o recuperado con ↑), vuelve con sus menciones. */
export function rebindMentions(before: string, now: string, mentions: Mention[], sent: readonly { text: string; mentions: readonly Mention[] }[]): Mention[] {
  const { from, added } = edit(before, now);
  const inserted = now.slice(from, from + added);
  const back = sent.findLast((s) => inserted.includes(s.text));
  if (!back) return mentions;
  const at = from + inserted.indexOf(back.text);
  return [...mentions, ...back.mentions.map((m) => ({ ...m, start: m.start + at }))];
}

/** Lo que se envía: cada «@Nombre» elegida que sigue en su sitio y en este documento lleva su id detrás. */
export function expandMentions(text: string, mentions: readonly Mention[], docId: string, exists: (id: string) => boolean): string {
  let out = "";
  let last = 0;
  for (const m of [...mentions].sort((a, b) => a.start - b.start)) {
    const end = m.start + m.name.length + 1;
    // «@Portadas» ya no es «@Portada», y la que lleva su id no lo repite.
    if (m.start < last || m.docId !== docId || !exists(m.id) || text.slice(m.start, end) !== `@${m.name}` || /^(?:[\p{L}\p{N}]| \([\w/-]+\))/u.test(text.slice(end))) continue;
    out += `${text.slice(last, end)} (${m.id})`;
    last = end;
  }
  return out + text.slice(last);
}

/** Trozos de un mensaje enviado: texto suelto y menciones con su id. */
export function splitMentions(text: string): (string | { name: string; id: string })[] {
  const out: (string | { name: string; id: string })[] = [];
  let last = 0;
  for (const m of text.matchAll(/(?<=^|[\s(«"])@([^@()\n]{1,48}) \(([\w/-]{1,128})\)/gu)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push({ name: m[1]!, id: m[2]! });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
