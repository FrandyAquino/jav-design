import { useRef, useSyncExternalStore } from "react";
import { ASSET_LIMITS, type IconStyle } from "../../../core/assets/assets.ts";
import { busySlots, closeAssetDialog, getAssets, setIconField, submitIcon, subscribeAssets } from "../../state/assets.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented } from "../../ui/fields.tsx";
import { loadPrefs } from "../agent/prefs.ts";
import { ICON_PLACEHOLDER, iconAgent, iconBlocker, iconNote } from "./assetsModel.ts";
import { DialogShell, FIELD, LABEL, NOTE, PrimaryButton, SecondaryButton } from "./GenerateImageDialog.tsx";

const STYLES: { value: IconStyle; label: string }[] = [
  { value: "outline", label: "Contorno" },
  { value: "filled", label: "Relleno" },
];

/** «Insertar imagen» › «Generar icono…» (§ Generar icono, D7). Montado en `InsertImageMenu`. */
export function IconDialog() {
  const s = useSyncExternalStore(subscribeAssets, getAssets);
  const connected = useEditor((st) => st.connected);
  const threads = useEditor((st) => st.threads);
  const activeThread = useEditor((st) => st.activeThread);
  const providers = useEditor((st) => st.providers);
  const input = useRef<HTMLInputElement>(null);
  const agent = iconAgent({ threads, activeThread, providers, preferred: loadPrefs().provider });
  const blocker = iconBlocker({ prompt: s.icon.prompt, agent, busy: busySlots(s.jobs, s.pending), connected, status: s.status });
  const note = iconNote(agent);

  const submit = () => {
    if (blocker || agent.mode === "none") return;
    submitIcon(agent.mode === "thread" ? { threadId: agent.threadId } : { provider: agent.provider });
  };

  return (
    <DialogShell id="asset-icon" title="Generar icono" describedBy={note ? "asset-icon-note" : undefined} initialFocus={input} openSeq={s.openSeq}>
      <form
        noValidate
        className="flex min-h-0 flex-col"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-4">
          <div className="flex flex-col gap-1">
            <label htmlFor="asset-icon-prompt" className={LABEL}>
              Describe el icono
            </label>
            <input
              ref={input}
              id="asset-icon-prompt"
              type="text"
              autoComplete="off"
              maxLength={ASSET_LIMITS.iconPromptChars}
              placeholder={ICON_PLACEHOLDER}
              value={s.icon.prompt}
              onChange={(e) => setIconField({ prompt: e.target.value })}
              className={FIELD}
            />
          </div>
          <div className="flex flex-col gap-1">
            <span className={LABEL}>Estilo</span>
            <Segmented label="Estilo" value={s.icon.style} options={STYLES} onChange={(style) => setIconField({ style })} />
          </div>
          {note && (
            <p id="asset-icon-note" className={NOTE}>
              {note}
            </p>
          )}
        </fieldset>
        <footer className="flex items-center justify-end gap-2 border-t border-line p-3">
          <SecondaryButton onClick={closeAssetDialog}>Cancelar</SecondaryButton>
          <PrimaryButton blocker={blocker} keys="Meta+Enter">
            Generar icono
          </PrimaryButton>
        </footer>
      </form>
    </DialogShell>
  );
}
