import { useEffect, useState } from "react";
import { AGENT_NAMES, parseAgentNames } from "../../../core/agents/chat.ts";
/** Límite de gasto por turno (solo Claude). Vacío = sin límite; se guarda solo un valor válido (0,05–100). */
export function BudgetField({ value, onChange }: { value: number | null; onChange: (usd: number | null) => void }) {
  const [draft, setDraft] = useState(value === null ? "" : String(value));
  useEffect(() => setDraft(value === null ? "" : String(value)), [value]);
  return (
    <label className="flex h-9 items-center gap-2 px-2.5" data-tip="Gasto máximo de cada turno de Claude, en dólares. Vacío: sin límite.">
      <span className="min-w-0 flex-1 truncate text-[12px] text-muted">Límite por turno</span>
      <span className="flex h-7 w-[104px] shrink-0 items-center gap-1 rounded-md border border-line bg-field px-2 focus-within:outline-2 focus-within:outline-offset-[-2px] focus-within:outline-accent">
        {draft !== "" && <span className="text-[11px] text-muted">US$</span>}
        <input
          type="number"
          inputMode="decimal"
          min={0.05}
          max={100}
          step={0.5}
          placeholder="Sin límite"
          aria-label="Límite de gasto por turno, en dólares"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            const raw = e.target.value.trim();
            if (raw === "") return onChange(null);
            const n = Number.parseFloat(raw.replace(",", "."));
            if (Number.isFinite(n) && n >= 0.05) onChange(Math.min(Math.round(n * 100) / 100, 100));
          }}
          onBlur={() => setDraft(value === null ? "" : String(value))}
          className="min-w-0 flex-1 bg-transparent text-right text-[12px] text-fg tabular-nums outline-none [appearance:textfield] placeholder:text-muted focus-visible:outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
        />
      </span>
    </label>
  );
}

/**
 * Nombres de los agentes del chat: cada conversación nueva toma uno libre al azar (`Nova · Diseñador`), así
 * varios agentes a la vez se distinguen en el canvas. Vacío = el banco por defecto. Se aplica a las nuevas.
 */
export function AgentNamesField({ value, onChange }: { value: string; onChange: (raw: string) => void }) {
  const valid = parseAgentNames(value);
  const ignored = value.trim() !== "" && valid.length === 0;
  return (
    <div className="px-2.5 pt-1 pb-2">
      <label htmlFor="agent-names" className="block pb-1 text-[11px] font-medium text-muted">
        Nombres de los agentes
      </label>
      <textarea
        id="agent-names"
        rows={2}
        maxLength={2000}
        value={value}
        placeholder={`${AGENT_NAMES.slice(0, 5).join(", ")}…`}
        aria-describedby="agent-names-hint"
        onChange={(e) => onChange(e.target.value)}
        className="block w-full resize-none rounded-md border border-line bg-field px-2 py-1.5 text-[12px] leading-snug text-fg outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      />
      <p id="agent-names-hint" className={`pt-1 text-[11px] ${ignored ? "text-danger" : "text-muted"}`}>
        {ignored
          ? "Ningún nombre válido: usa letras o números, separados por comas"
          : valid.length
            ? `${valid.length} ${valid.length === 1 ? "nombre" : "nombres"} · cada chat nuevo toma uno libre`
            : "Separados por comas. Vacío: nombres al azar del banco"}
      </p>
    </div>
  );
}
