import { AtSign, Camera, Crosshair, Eye, ImageUp, ListChecks, Plus, Scan, Slash } from "lucide-react";
import { MAX_MESSAGE } from "../../services/attachments.ts";
import { useEditor } from "../../state/store.ts";
import { Popover } from "../../ui/Popover.tsx";
import { CAPTURE_TEXT, captureOption, type Prefs } from "./prefs.ts";

export interface ComposerPlusMenuProps {
  prefs: Prefs;
  setPrefs: (p: Partial<Prefs>) => void;
  /** Bandeja llena (`MAX_ATTACHMENTS`). */
  full: boolean;
  deck?: boolean;
  /** Abre el selector de archivos: se llama dentro del mismo gesto del clic. */
  onPickFiles: () => void;
  onCapture: () => void;
  /** Plan antes de editar: `blocked` = motivo si no aplica. */
  plan: { on: boolean; blocked: string | null; onToggle: () => void };
  /** «Solo revisar» (el Crítico, sin editar): `blocked` = motivo si no aplica (grupo, deck, equipo). */
  review: { on: boolean; blocked: string | null; onToggle: () => void };
  /** Escribe `/` en el compositor para abrir las skills. */
  onSkill: () => void;
  /** Escribe `@` en el compositor para mencionar una capa. */
  onMention: () => void;
}

/** Menú `+` del compositor: adjuntar, captura, contexto de la selección, plan, «Solo revisar» y skills. */
export function ComposerPlusMenu({ prefs, setPrefs, full, deck, onPickFiles, onCapture, plan, review, onSkill, onMention }: ComposerPlusMenuProps) {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const capture = captureOption(prefs);
  const marked = plan.on || review.on;
  return (
    <Popover
      side="top"
      align="left"
      anchored
      label="Adjuntar y opciones"
      className="jav-agent-menu w-[280px]"
      trigger={(open) => (
        <button
          type="button"
          aria-label="Adjuntar y opciones"
          data-tip="Adjuntar, plan, revisar y skills"
          className="jav-composer-plus"
          data-state={open ? "open" : "closed"}
          data-marked={marked || undefined}
        >
          <Plus size={15} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          <button
            type="button"
            role="menuitem"
            aria-disabled={full || undefined}
            data-tip={full ? MAX_MESSAGE : "PNG, JPG, WebP o GIF. También puedes pegarlas o arrastrarlas."}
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
            type="button"
            role="menuitem"
            aria-disabled={full || !doc || undefined}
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
            <button type="button" role="menuitemcheckbox" aria-checked={prefs.withSelection} className="jav-am-item" onClick={() => setPrefs({ withSelection: !prefs.withSelection })}>
              <Crosshair size={14} aria-hidden className="jav-am-icon" />
              <span className="jav-am-text"><span>Enviar la selección como contexto</span></span>
              <span aria-hidden className="jav-am-switch" />
            </button>
            {/* Spec 022 · D6: solo tiene sentido si la selección viaja como contexto. */}
            <button
              type="button"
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
                {capture.disabled && <span>{capture.disabled}</span>}
              </span>
              <span aria-hidden className="jav-am-switch" />
            </button>
          </>}
          <div className="jav-am-divider" role="separator" />
          <button
            type="button"
            role="menuitemcheckbox"
            aria-label="Modo plan"
            aria-checked={plan.on}
            aria-disabled={plan.blocked ? true : undefined}
            aria-keyshortcuts={plan.blocked ? undefined : "Shift+Tab"}
            data-tip={plan.blocked ?? "Primero un plan que apruebas. Atajo: ⇧Tab con el mensaje vacío"}
            className="jav-am-item"
            onClick={() => !plan.blocked && plan.onToggle()}
          >
            <ListChecks size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>Plan antes de editar</span>
              <span>{plan.blocked ?? "Revisas los pasos antes de que cambie nada"}</span>
            </span>
            <span aria-hidden className="jav-am-switch" />
          </button>
          <button
            type="button"
            role="menuitemcheckbox"
            aria-label="Solo revisar"
            aria-checked={review.on}
            aria-disabled={review.blocked ? true : undefined}
            data-tip={review.blocked ?? undefined}
            className="jav-am-item"
            onClick={() => !review.blocked && review.onToggle()}
          >
            <Eye size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text">
              <span>Solo revisar</span>
              <span>{review.blocked ?? "El Crítico mira con capturas y no edita. Solo este mensaje"}</span>
            </span>
            <span aria-hidden className="jav-am-switch" />
          </button>
          <div className="jav-am-divider" role="separator" />
          <button
            type="button"
            role="menuitem"
            className="jav-am-item"
            onClick={() => {
              close();
              onSkill();
            }}
          >
            <Slash size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text"><span>Usar una skill…</span></span>
            <kbd className="jav-am-right">/</kbd>
          </button>
          <button type="button" role="menuitem" className="jav-am-item" onClick={() => { close(); onMention(); }}>
            <AtSign size={14} aria-hidden className="jav-am-icon" />
            <span className="jav-am-text"><span>Mencionar una capa…</span></span>
            <kbd className="jav-am-right">@</kbd>
          </button>
        </>
      )}
    </Popover>
  );
}
