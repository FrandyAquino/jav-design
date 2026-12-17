import { memo, useMemo } from "react";
import { planCode } from "./codeHighlight.ts";

const TOKEN_CLASS = { p: "jav-tok-p", t: "jav-tok-t", a: "jav-tok-a", s: "jav-tok-s", c: "jav-tok-c", "": undefined } as const;

/**
 * Bloque de código con números y coloreado (Pen ha4WG · «Code Block»), compartido por Código y Dev. Memo por texto:
 * mover la cámara o cambiar el hover no lo vuelve a pintar. Los números salen de `::before`, fuera de la selección
 * y del texto copiado. Las filas tras el tope salen sin número en `jav-code-rest`.
 */
export const CodeBlock = memo(function CodeBlock({ code, label, busy = false, mark, className = "" }: { code: string; label: string; busy?: boolean; mark?: number; className?: string }) {
  // Acotado por `CODE_BUDGET`: filas y `<span>` con tope; lo demás, un solo nodo de texto. «Copiar» usa el código entero.
  const plan = useMemo(() => planCode(code), [code]);
  return (
    <pre data-text-region tabIndex={0} aria-label={label} aria-busy={busy || undefined} className={`jav-code ${className}`}>
      <code className="block">
        {plan.rows.map((toks, i) => (
          <span key={i} className="jav-code-line" data-n={i + 1} data-mark={mark === i + 1 || undefined}>
            {toks.map((t, j) => (TOKEN_CLASS[t.k] ? <span key={j} className={TOKEN_CLASS[t.k]}>{t.v}</span> : t.v))}
          </span>
        ))}
        {plan.rest && <span className="jav-code-rest">{plan.rest}</span>}
      </code>
    </pre>
  );
});
