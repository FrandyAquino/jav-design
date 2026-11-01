import { Camera, Check, Crosshair, ImagePlus, Plus, ScanEye, Sparkles, Users } from "lucide-react";
import { MAX_MESSAGE } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import type { AgentRole } from "../../../core/agents/chat.ts";
import { CAPTURE_TEXT, captureOption, type Prefs } from "./prefs.ts";
import { SUGGESTIONS } from "./roles.ts";

export const MENU_ITEM =
  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none outline-none hover:bg-field focus-visible:bg-field focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent";

/** Motivo por el que «Varios agentes…» no está disponible (spec 017 · «Lanzar varios agentes» 1). */
export const MULTI_NEEDS_NEW = "Empieza una conversación nueva para lanzar varios agentes";

export interface ComposerPlusMenuProps {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Bandeja llena (`MAX_ATTACHMENTS`). */
  full: boolean;
  /** Rol cuyas sugerencias se ofrecen (en modo grupo, siempre Diseñador). */
  role: AgentRole;
  /** Abre el selector de archivos: se llama dentro del mismo gesto del clic. */
  onPickFiles: () => void;
  onCapture: () => void;
  onSuggestion: (text: string) => void;
  /** Modo grupo: activo, motivo si no está disponible (conversación abierta) y alternar. */
  multi: { active: boolean; blocker: string | null; onToggle: () => void };
}

/** Menú `+` del compositor: imágenes, captura, selección como contexto (y su captura automática), varios agentes y sugerencias. */
export function ComposerPlusMenu({ prefs, setPrefs, full, role, onPickFiles, onCapture, onSuggestion, multi }: ComposerPlusMenuProps) {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const multiOff = !!multi.blocker;
  const capture = captureOption(prefs);
  return (
    <Popover
      side="top"
      align="left"
      anchored
      label="Contexto y sugerencias"
      className="w-[260px]"
      trigger={(open) => (
        <button
          aria-label="Contexto y sugerencias"
          data-tip="Contexto y sugerencias"
          className={`grid size-8 place-items-center rounded-full text-muted transition-colors duration-150 motion-reduce:transition-none hover:bg-panel-hi hover:text-fg focus-visible:outline-offset-0 ${open ? "bg-panel-hi text-fg" : ""}`}
        >
          <Plus size={17} />
        </button>
      )}
    >
      {(close) => (
        <>
          <button
            role="menuitem"
            aria-disabled={full || undefined}
            data-tip={full ? MAX_MESSAGE : "PNG, JPG, WebP o GIF"}
            className={`${MENU_ITEM} ${full ? "cursor-not-allowed" : ""}`}
            onClick={() => {
              if (full) return;
              // Antes de cerrar: el clic al input tiene que salir del mismo gesto del usuario.
              onPickFiles();
              close();
            }}
          >
            <ImagePlus size={14} className={`text-muted ${full ? "opacity-50" : ""}`} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={full ? "opacity-50" : undefined}>Subir imagen…</span>
              {full && <span className="text-[11px] text-muted">{MAX_MESSAGE}</span>}
            </span>
          </button>
          <button
            role="menuitem"
            aria-disabled={full || !doc || undefined}
            data-tip={full ? MAX_MESSAGE : !doc ? "No hay ningún documento abierto" : undefined}
            // Deshabilitada: se atenúa la opción pero no el motivo, que debe leerse (AA).
            className={`${MENU_ITEM} ${full || !doc ? "cursor-not-allowed" : ""}`}
            onClick={() => {
              if (full || !doc) return;
              close();
              onCapture();
            }}
          >
            <Camera size={14} className={`text-muted ${full || !doc ? "opacity-50" : ""}`} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={full || !doc ? "opacity-50" : undefined}>{selection.length ? "Adjuntar captura de la selección" : "Adjuntar captura del canvas"}</span>
              {(full || !doc) && <span className="text-[11px] text-muted">{full ? MAX_MESSAGE : "No hay ningún documento abierto"}</span>}
            </span>
          </button>
          <button role="menuitemcheckbox" aria-checked={prefs.withSelection} className={MENU_ITEM} onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
            <Crosshair size={14} className="text-muted" />
            <span className="flex-1">Enviar la selección como contexto</span>
            {prefs.withSelection && <Check size={14} className="text-accent-soft" />}
          </button>
          {/* Spec 020 · D6: solo tiene sentido si la selección viaja como contexto. */}
          <button
            role="menuitemcheckbox"
            aria-checked={capture.checked}
            aria-disabled={capture.disabled ? true : undefined}
            data-tip={capture.disabled ?? CAPTURE_TEXT.optionTip}
            className={`${MENU_ITEM} ${capture.disabled ? "cursor-not-allowed" : ""}`}
            onClick={() => !capture.disabled && setPrefs({ captureSelection: !prefs.captureSelection })}
          >
            <ScanEye size={14} className={`shrink-0 text-muted ${capture.disabled ? "opacity-50" : ""}`} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={capture.disabled ? "opacity-50" : undefined}>{CAPTURE_TEXT.option}</span>
              {capture.disabled && <span className="text-[11px] text-muted">{capture.disabled}</span>}
            </span>
            {capture.checked && <Check size={14} className={`shrink-0 text-accent-soft ${capture.disabled ? "opacity-50" : ""}`} />}
          </button>
          <button
            role="menuitemcheckbox"
            aria-checked={multi.active}
            aria-disabled={multiOff || undefined}
            data-tip={multi.blocker ?? (multi.active ? "Volver a un agente" : "Lanzar de 1 a 6 agentes a la vez")}
            className={`${MENU_ITEM} ${multiOff ? "cursor-not-allowed" : ""}`}
            onClick={() => {
              if (multiOff) return;
              close();
              multi.onToggle();
            }}
          >
            <Users size={14} className={`text-muted ${multiOff ? "opacity-50" : ""}`} />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className={multiOff ? "opacity-50" : undefined}>Varios agentes…</span>
              {multiOff && <span className="text-[11px] text-muted">{multi.blocker}</span>}
            </span>
            {multi.active && <Check size={14} className="text-accent-soft" />}
          </button>
          <div className="mx-2 my-1 h-px bg-line" />
          <p className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-muted">Sugerencias</p>
          {SUGGESTIONS[role].map((s) => (
            <button
              key={s}
              role="menuitem"
              className={MENU_ITEM}
              onClick={() => {
                close();
                onSuggestion(s);
              }}
            >
              <Sparkles size={14} className="shrink-0 text-muted" />
              <span className="line-clamp-2">{s}</span>
            </button>
          ))}
        </>
      )}
    </Popover>
  );
}
