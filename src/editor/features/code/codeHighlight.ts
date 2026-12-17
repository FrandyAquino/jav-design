/**
 * Coloreado mínimo del código exportado (Pen ha4WG · «Code Block»): etiquetas, atributos, cadenas, puntuación y
 * comentarios de HTML/JSX. Es presentación: nunca cambia el texto, y la unión de los tokens de cada línea es la línea.
 * Puro y sin DOM para probarlo y memoizarlo por código.
 */

/** `p` puntuación, `t` etiqueta o palabra clave, `a` atributo, `s` cadena o número, `c` comentario, `""` texto. */
export type TokKind = "p" | "t" | "a" | "s" | "c" | "";
export interface Tok {
  k: TokKind;
  v: string;
}

/**
 * Presupuesto de la vista: el coste de React crece con cada fila y cada `<span>`, no con las líneas coloreadas.
 * `rows`: filas con número; `tokens`: `<span>` coloreados en total; `lineChars`: una línea más larga va en texto plano.
 */
export interface CodeBudget {
  rows: number;
  tokens: number;
  lineChars: number;
}
export const CODE_BUDGET: CodeBudget = { rows: 1500, tokens: 6000, lineChars: 2000 };

/** Lo que pinta el bloque: filas numeradas (coloreadas mientras quede presupuesto) y el resto como texto plano. */
export interface CodePlan {
  rows: Tok[][];
  /** Líneas tras la última fila, unidas con «\n»: un único nodo de texto sin números ni `<span>`. */
  rest: string;
}

// Expresiones «pegajosas» (`y`): leen desde `lastIndex` sin copiar el resto de la línea en cada carácter.
const KEYWORD = /(?:export|function|import|from|const|default|let)\b/y;
const TAG_NAME = /[A-Za-z][\w.:-]*/y;
const ATTR = /[@\w:.-]+/y;
const NUMBER = /-?\d[\d.]*/y;

function at(re: RegExp, line: string, i: number): string | null {
  re.lastIndex = i;
  return re.exec(line)?.[0] ?? null;
}

function push(out: Tok[], k: TokKind, v: string) {
  if (!v) return;
  const last = out[out.length - 1];
  if (last && last.k === k) last.v += v;
  else out.push({ k, v });
}

/**
 * Divide `code` en filas de tokens dentro de `budget`. Las cadenas y las etiquetas pueden seguir en la línea
 * siguiente. Agotado el presupuesto de `<span>`, las filas que quedan van en texto plano; tras `budget.rows`, todo
 * es `rest`. La unión de cada fila (y de `rest`) es siempre el texto original.
 */
export function planCode(code: string, budget: CodeBudget = CODE_BUDGET): CodePlan {
  // El salto final no es una línea más (el bloque del diseño acaba en «}»).
  const lines = (code.endsWith("\n") ? code.slice(0, -1) : code).split("\n");
  const rows: Tok[][] = [];
  let colored = 0;
  let spent = false;
  let inTag = false;
  let quote: string | null = null;
  const shown = Math.min(lines.length, budget.rows);
  for (let n = 0; n < shown; n++) {
    const line = lines[n]!;
    if (spent || line.length > budget.lineChars) {
      // Sin colorear no se sigue el estado: la línea siguiente empieza limpia.
      inTag = false;
      quote = null;
      rows.push(line ? [{ k: "", v: line }] : []);
      continue;
    }
    const toks: Tok[] = [];
    let i = 0;
    while (i < line.length) {
      if (quote) {
        const end = line.indexOf(quote, i);
        const stop = end < 0 ? line.length : end + 1;
        push(toks, "s", line.slice(i, stop));
        if (end >= 0) quote = null;
        i = stop;
        continue;
      }
      const ch = line[i]!;
      // Fuera de una etiqueta, un apóstrofo del texto («Don't») no abre cadena: solo si cierra en la misma línea
      // y va tras `=`, `(`, `:`, `,` o al principio (`className="…"`, `import x from "…"`).
      const prev = line[i - 1];
      if ((ch === '"' || ch === "'" || ch === "`") && (inTag || ((prev === undefined || /[\s=(:,[{]/.test(prev)) && line.indexOf(ch, i + 1) > 0))) {
        quote = ch;
        push(toks, "s", ch);
        i++;
        continue;
      }
      if (inTag) {
        if (line.startsWith("/>", i) || ch === ">") {
          const v = ch === ">" ? ">" : "/>";
          push(toks, "p", v);
          i += v.length;
          inTag = false;
          continue;
        }
        if (ch === " " || ch === "\t") {
          push(toks, "", ch);
          i++;
          continue;
        }
        const num = at(NUMBER, line, i);
        if (num) {
          push(toks, "s", num);
          i += num.length;
          continue;
        }
        const attr = at(ATTR, line, i);
        if (attr) {
          push(toks, "a", attr);
          i += attr.length;
          continue;
        }
        push(toks, "p", ch);
        i++;
        continue;
      }
      const html = line.startsWith("<!--", i);
      const block = line.startsWith("/*", i);
      if (html || ((block || line.startsWith("//", i)) && (i === 0 || /\s/.test(line[i - 1]!)))) {
        const close = html ? line.indexOf("-->", i + 4) : block ? line.indexOf("*/", i + 2) : -1;
        const stop = close < 0 ? line.length : close + (html ? 3 : 2);
        push(toks, "c", line.slice(i, stop));
        i = stop;
        continue;
      }
      if (ch === "<") {
        const open = line.startsWith("</", i) ? "</" : "<";
        const name = at(TAG_NAME, line, i + open.length);
        if (name) {
          push(toks, "p", open);
          push(toks, "t", name);
          i += open.length + name.length;
          inTag = true;
          continue;
        }
      }
      const kw = /[A-Za-z_$]/.test(line[i - 1] ?? "") ? null : at(KEYWORD, line, i);
      if (kw) {
        push(toks, "t", kw);
        i += kw.length;
        continue;
      }
      push(toks, "", ch);
      i++;
    }
    const cost = toks.reduce((sum, t) => sum + (t.k ? 1 : 0), 0);
    if (colored + cost > budget.tokens) {
      spent = true;
      rows.push(line ? [{ k: "", v: line }] : []);
      continue;
    }
    colored += cost;
    rows.push(toks);
  }
  return { rows, rest: lines.slice(shown).join("\n") };
}
