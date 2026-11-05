import { Loader2 } from "lucide-react";
import { useRef, useSyncExternalStore, type RefObject } from "react";
import type { AssetSettingsField } from "../../../core/assets/settings.ts";
import { getAssets, subscribeAssets, closeAssetDialog } from "../../state/assets.ts";
import { clearProviderSetting, getAssetSettings, saveProviderSetting, setSettingsDraft, subscribeAssetSettings } from "../../state/assetSettings.ts";
import { useEditor } from "../../state/store.ts";
import { DialogShell, FIELD, LABEL, NOTE, PrimaryButton } from "./GenerateImageDialog.tsx";
import { SETTINGS_INTRO, SETTINGS_TITLE, clearBlocker, saveBlocker, settingRows, type SettingRow } from "./providerSettingsModel.ts";

const SECTIONS: { title: string; field: AssetSettingsField }[] = [
  { title: "OpenAI", field: "openaiKey" },
  { title: "Unsplash", field: "unsplashKey" },
  { title: "Generador local", field: "localUrl" },
];

const TONE: Record<SettingRow["tone"], string> = {
  ok: "bg-ok",
  off: "bg-muted",
  warn: "bg-danger",
};

const SECONDARY =
  "h-8 shrink-0 rounded-md bg-field px-3 text-[12px] text-fg transition-colors duration-150 hover:bg-panel-hi motion-reduce:transition-none";

function Row({ title, row, first, inputRef }: { title: string; row: SettingRow; first: boolean; inputRef?: RefObject<HTMLInputElement | null> }) {
  const s = useSyncExternalStore(subscribeAssetSettings, getAssetSettings);
  const connected = useEditor((st) => st.connected);
  const draft = s.drafts[row.field];
  const ctx = { connected, saving: s.saving };
  const save = saveBlocker(row, draft, ctx);
  const clear = clearBlocker(row, ctx);
  const id = `asset-settings-${row.field}`;
  const busy = s.saving === row.field;

  return (
    <form
      noValidate
      autoComplete="off"
      className={`flex flex-col gap-2 px-4 py-3 ${first ? "" : "border-t border-line"}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (!save) saveProviderSetting(row.field);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12px] font-semibold text-fg">{title}</h3>
        <span id={`${id}-status`} className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-hi">
          <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${TONE[row.tone]}`} />
          <span className="min-w-0 truncate" data-tip={row.status}>
            {row.status}
          </span>
        </span>
      </div>
      <label htmlFor={id} className={LABEL}>
        {row.label}
      </label>
      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          id={id}
          name={id}
          type={row.secret ? "password" : "text"}
          inputMode={row.secret ? undefined : "url"}
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          data-1p-ignore=""
          data-lpignore="true"
          disabled={!row.editable || busy}
          placeholder={row.placeholder}
          value={draft}
          aria-describedby={`${id}-status ${id}-note`}
          onChange={(e) => setSettingsDraft(row.field, e.target.value)}
          className={`${FIELD} ${row.secret ? "font-mono placeholder:font-sans" : ""} disabled:cursor-not-allowed disabled:opacity-50`}
        />
        {row.editable && (
          <PrimaryButton blocker={save}>{busy ? <Loader2 size={13} aria-label="Guardando" className="animate-spin motion-reduce:animate-none" /> : "Guardar"}</PrimaryButton>
        )}
        {row.canClear && (
          <button
            type="button"
            aria-disabled={clear ? "true" : undefined}
            data-tip={clear ?? `Borra ${row.secret ? "la clave guardada" : "la URL guardada"} de este equipo`}
            onClick={() => !clear && clearProviderSetting(row.field)}
            className={`${SECONDARY} ${clear ? "cursor-not-allowed opacity-50" : "hover:text-danger"}`}
          >
            Borrar
          </button>
        )}
      </div>
      {row.note && (
        <p id={`${id}-note`} className={NOTE}>
          {row.note}
        </p>
      )}
      {s.error && s.errorField === row.field && (
        <p role="alert" className="text-[12px] break-words text-danger">
          {s.error}
        </p>
      )}
    </form>
  );
}

/** Ajustes › Proveedores de imágenes. Montado en `InsertImageMenu` como el resto de diálogos de assets. */
export function ProviderSettingsDialog() {
  const assets = useSyncExternalStore(subscribeAssets, getAssets);
  const s = useSyncExternalStore(subscribeAssetSettings, getAssetSettings);
  const close = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLInputElement>(null);
  const rows = settingRows(s.view);
  const firstEditable = SECTIONS.find((x) => rows[x.field].editable)?.field;

  return (
    <DialogShell
      id="asset-settings"
      title={SETTINGS_TITLE}
      width="w-[min(520px,100%)]"
      describedBy="asset-settings-intro"
      initialFocus={firstEditable ? first : close}
      // Al llegar el estado se enfoca el primer campo editable (mientras carga, «Cerrar»).
      openSeq={assets.openSeq * 2 + (s.view ? 1 : 0)}
    >
      <p id="asset-settings-intro" className="px-4 pt-3 pb-1 text-[12px] leading-relaxed text-muted-hi">
        {SETTINGS_INTRO}
      </p>
      {!s.view && s.loading ? (
        <p role="status" className="flex items-center gap-1.5 p-4 text-[12px] text-muted-hi">
          <Loader2 size={14} aria-hidden className="shrink-0 animate-spin motion-reduce:animate-none" />
          Cargando los ajustes…
        </p>
      ) : (
        <div className="flex flex-col">
          {SECTIONS.map((x, i) => (
            <Row key={x.field} title={x.title} row={rows[x.field]} first={i === 0} inputRef={x.field === firstEditable ? first : undefined} />
          ))}
        </div>
      )}
      {s.error && !s.errorField && (
        <p role="alert" className="mx-4 mb-2 text-[12px] break-words text-danger">
          {s.error}
        </p>
      )}
      <span role="status" aria-live="polite" className="sr-only">
        {s.notice ? `${s.notice}${s.noticeSeq % 2 ? "\u200b" : ""}` : ""}
      </span>
      <footer className="flex min-h-12 items-center justify-between gap-2 border-t border-line p-3">
        <p className="min-w-0 flex-1 truncate text-[11px] text-muted" data-tip={s.notice ?? undefined}>
          {s.notice ?? "Los cambios se aplican sin reiniciar Jav."}
        </p>
        <button ref={close} type="button" onClick={closeAssetDialog} className={SECONDARY}>
          Cerrar
        </button>
      </footer>
    </DialogShell>
  );
}
