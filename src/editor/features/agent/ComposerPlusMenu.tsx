import { Camera, Check, ChevronRight, Crosshair, ImageUp, Plus, Scan, Sparkles, Users } from "lucide-react";
import { MAX_MESSAGE } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import type { AgentRole } from "../../../core/agents/chat.ts";
import { CAPTURE_TEXT, captureOption, type Prefs } from "./prefs.ts";
import { SUGGESTIONS } from "./roles.ts";

/** Motivo por el que «Varios agentes…» no está disponible (spec 021 · «Lanzar varios agentes» 1). */
export const MULTI_NEEDS_NEW = "Empieza una conversación nueva para lanzar varios agentes";

export interface ComposerPlusMenuProps {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Bandeja llena (`MAX_ATTACHMENTS`). */
  full: boolean;
  /** Rol cuyas sugerencias se ofrecen (en modo grupo, siempre Diseñador). */
  role: AgentRole;
  deck?: boolean;
  /** Abre el selector de archivos: se llama dentro del mismo gesto del clic. */
  onPickFiles: () => void;
  onCapture: () => void;
  onSuggestion: (text: string) => void;
  /** Modo grupo: activo, motivo si no está disponible (conversación abierta) y alternar. */
  multi: { active: boolean; blocker: string | null; onToggle: () => void };
}

/** Menú `+` del compositor: imágenes, captura, selección como contexto (y su captura automática), varios agentes y sugerencias. */
export function ComposerPlusMenu({ prefs, setPrefs, full, role, deck, onPickFiles, onCapture, onSuggestion, multi }: ComposerPlusMenuProps) {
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
      className="jav-agent-menu w-[270px]"
      trigger={(open) => (
        <button
          aria-label="Contexto y sugerencias"
          data-tip="Contexto y sugerencias"
          className="jav-composer-plus focus-visible:outline-offset-0"
          data-state={open ? "open" : "closed"}
        >
          <Plus size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          <button
            role="menuitem"
            aria-disabled={full || undefined}
            data-tip={full ? MAX_MESSAGE : "PNG, JPG, WebP o GIF"}
            className="jav-am-item"
            onClick={() => {
              if (full) return;
              // Antes de cerrar: el clic al input tiene que salir del mismo gesto del usuario.
              onPickFiles();
              close();
            }}
          >
            <ImageUp size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>Subir imagen…</span>
              {full && <span>{MAX_MESSAGE}</span>}
            </span>
          </button>
          <button
            role="menuitem"
            aria-disabled={full || !doc || undefined}
            data-tip={full ? MAX_MESSAGE : !doc ? "No hay ningún documento abierto" : undefined}
            className="jav-am-item"
            onClick={() => {
              if (full || !doc) return;
              close();
              onCapture();
            }}
          >
            <Camera size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>{selection.length ? "Adjuntar captura de la selección" : "Adjuntar captura del canvas"}</span>
              {/* Deshabilitada: se atenúa la opción pero no el motivo, que debe leerse (AA). */}
              {(full || !doc) && <span>{full ? MAX_MESSAGE : "No hay ningún documento abierto"}</span>}
            </span>
          </button>
          {!deck && <>
          <button role="menuitemcheckbox" aria-checked={prefs.withSelection} className="jav-am-item" onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
            <Crosshair size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text"><span>Enviar la selección como contexto</span></span>
            <span aria-hidden className="jav-am-switch" />
          </button>
          {/* Spec 022 · D6: solo tiene sentido si la selección viaja como contexto. */}
          <button
            role="menuitemcheckbox"
            aria-checked={capture.checked}
            aria-disabled={capture.disabled ? true : undefined}
            data-tip={capture.disabled ?? CAPTURE_TEXT.optionTip}
            className="jav-am-item"
            onClick={() => !capture.disabled && setPrefs({ captureSelection: !prefs.captureSelection })}
          >
            <Scan size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>{CAPTURE_TEXT.option}</span>
              {capture.disabled ? <span>{capture.disabled}</span> : !capture.checked && <span>Solo estructura, sin captura automática</span>}
            </span>
            <span aria-hidden className="jav-am-switch" />
          </button>
          </>}
          <button
            role="menuitemcheckbox"
            aria-checked={multi.active}
            aria-disabled={multiOff || undefined}
            data-tip={multi.blocker ?? (multi.active ? "Volver a un agente" : "Lanzar de 1 a 6 agentes a la vez")}
            className="jav-am-item"
            onClick={() => {
              if (multiOff) return;
              close();
              multi.onToggle();
            }}
          >
            <Users size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>Varios agentes…</span>
              {multiOff && <span>{multi.blocker}</span>}
            </span>
            {multi.active ? <Check size={14} aria-hidden className="jav-am-check" /> : <ChevronRight size={13} aria-hidden className="jav-am-chevron" />}
          </button>
          <div className="jav-am-divider" role="separator" />
          <p className="jav-am-group">Sugerencias</p>
          {SUGGESTIONS[role].map((s) => (
            <button
              key={s}
              role="menuitem"
              className="jav-am-item"
              onClick={() => {
                close();
                onSuggestion(s);
              }}
            >
              <Sparkles size={14} aria-hidden className="jav-am-icon" data-tone="accent" />
              <span className="jav-am-text"><span className="jav-am-clamp">{s}</span></span>
            </button>
          ))}
        </>
      )}
    </Popover>
  );
}
