/**
 * Aritmética de los campos numéricos del Inspector: `120*2`, `100/3`, `(8+4)*2`, `*2`, `+=8`, `50%`.
 * Analizador de descenso recursivo sobre una lista cerrada de caracteres: nunca `eval` ni `Function`.
 * Lógica pura, sin React.
 */

/** Número completo escrito sin operadores (la forma de siempre): «12», «-8», «+8», «1,5», «.5». */
const PLAIN = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/;
const MAX_LENGTH = 64;
const MAX_DEPTH = 16;
/** Los resultados calculados se redondean como los pasos ↑/↓ (`stepNumber`): 2 decimales sin ruido de coma flotante. */
const round2 = (n: number) => Math.round(n * 100) / 100;

type Tok = { t: "num"; v: number } | { t: "op"; v: "+" | "-" | "*" | "/" | "(" | ")" };

function tokenize(src: string): Tok[] | null {
  const toks: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === " " || c === "\t") {
      i++;
    } else if ("+-*/()".includes(c)) {
      toks.push({ t: "op", v: c as "+" });
      i++;
    } else if (/[\d.,]/.test(c)) {
      const m = /^(\d+([.,]\d*)?|[.,]\d+)/.exec(src.slice(i));
      if (!m) return null;
      const v = Number(m[0].replace(",", "."));
      if (!Number.isFinite(v)) return null;
      toks.push({ t: "num", v });
      i += m[0].length;
    } else {
      return null;
    }
  }
  return toks;
}

/** expr := term (('+'|'-') term)* · term := unary (('*'|'/') unary)* · unary := ('+'|'-') unary | '(' expr ')' | número. */
function evaluate(toks: Tok[]): number | null {
  let pos = 0;
  let bad = false;
  const peek = () => toks[pos];
  const isOp = (v: string) => {
    const t = peek();
    return t?.t === "op" && t.v === v;
  };
  const expr = (depth: number): number => {
    let acc = term(depth);
    while (!bad && (isOp("+") || isOp("-"))) {
      const plus = isOp("+");
      pos++;
      const rhs = term(depth);
      acc = plus ? acc + rhs : acc - rhs;
    }
    return acc;
  };
  const term = (depth: number): number => {
    let acc = unary(depth);
    while (!bad && (isOp("*") || isOp("/"))) {
      const times = isOp("*");
      pos++;
      const rhs = unary(depth);
      if (!times && rhs === 0) bad = true;
      acc = times ? acc * rhs : acc / rhs;
    }
    return acc;
  };
  const unary = (depth: number): number => {
    if (isOp("-")) {
      pos++;
      return -unary(depth);
    }
    if (isOp("+")) {
      pos++;
      return unary(depth);
    }
    if (isOp("(")) {
      if (depth >= MAX_DEPTH) return (bad = true), 0;
      pos++;
      const v = expr(depth + 1);
      if (!isOp(")")) return (bad = true), 0;
      pos++;
      return v;
    }
    const t = peek();
    if (t?.t !== "num") return (bad = true), 0;
    pos++;
    return t.v;
  };
  const out = expr(0);
  return bad || pos !== toks.length || !Number.isFinite(out) ? null : out;
}

/** Expresión completa → número, o `null` si no es válida (vacía, letras, paréntesis sin cerrar, ÷ 0…). */
function calc(src: string): number | null {
  if (src.trim() === "") return null;
  const toks = tokenize(src);
  return toks ? evaluate(toks) : null;
}

export interface NumberExprOptions {
  /**
   * El propio campo es un porcentaje (opacidad 0–100): un `%` final solo se descarta («50%» = 50). Sin esto, `E%`
   * es E por ciento del valor actual («50%» sobre 80 = 40) y necesita valor actual.
   */
  percentField?: boolean;
}

/**
 * Valor de lo escrito en un campo numérico, o `null` si no vale (el campo vuelve al guardado, como siempre).
 *
 * - Un número completo se lee igual que antes (`-8` es −8, `+8` es 8, «1,5» es 1.5), sin redondear.
 * - Operaciones con `+ - * /`, paréntesis y coma decimal: `120*2`, `100/3`, `(8+4)*2`. El resultado se redondea a 2 decimales.
 * - Relativas al valor actual (`current`): `*2`, `/2`, `+=8`, `-=8` (y `*=`, `/=`). Sin valor actual no valen.
 * - `E%`: E por ciento del valor actual (ver `percentField`).
 */
export function evalNumberExpr(raw: string, current?: number | null, options: NumberExprOptions = {}): number | null {
  const t = raw.replace(/[−–]/g, "-").replace(/×/g, "*").replace(/÷/g, "/").trim();
  if (t.length === 0 || t.length > MAX_LENGTH) return null;
  if (PLAIN.test(t)) {
    const n = Number(t.replace(",", "."));
    return Number.isFinite(n) ? n : null;
  }
  const base = typeof current === "number" && Number.isFinite(current) ? current : null;
  let result: number | null;
  const rel = /^([+\-*/])=\s*(.+)$/.exec(t) ?? /^([*/])\s*(.+)$/.exec(t);
  if (rel) {
    const operand = calc(rel[2]!);
    if (base === null || operand === null) return null;
    const op = rel[1];
    result = op === "+" ? base + operand : op === "-" ? base - operand : op === "*" ? base * operand : operand === 0 ? null : base / operand;
  } else if (t.endsWith("%")) {
    const inner = calc(t.slice(0, -1));
    if (inner === null) return null;
    if (options.percentField) return round2(inner);
    result = base === null ? null : (base * inner) / 100;
  } else {
    result = calc(t);
  }
  return result === null || !Number.isFinite(result) ? null : round2(result);
}
