import { useEffect, useReducer, useState, useSyncExternalStore } from "react";
import { clearCaptureData, getCapture, loadCaptureSettings, saveCaptureEngine, saveCaptureSettings, subscribeCapture } from "../../state/capture.ts";
import type { CaptureSearchEngine } from "../../../core/web/captureSearch.ts";
import { useEditor } from "../../state/store.ts";
import { Button } from "../../ui/arc/button/button.tsx";
import { SelectInput, Switch } from "../../ui/fields.tsx";
import styles from "../settings/GeneralSettings.module.css";
import {
  CLEAR_BUSY_LABEL,
  CLEAR_CONFIRM_HINT,
  CLEAR_DONE_TEXT,
  CLEAR_FAILED,
  CLEAR_TITLE,
  CLEAR_WINDOW_MS,
  ENGINE_HELP,
  ENGINE_OPTIONS,
  ENGINE_TITLE,
  REMEMBER_TIP,
  REMEMBER_TITLE,
  RETRY_LABEL,
  SETTINGS_LOADING,
  SETTINGS_LOAD_FAILED,
  SETTINGS_SAVE_FAILED,
  clearHasTimer,
  clearHelp,
  clearLabel,
  isBrowserOpen,
  reduceClear,
  rememberHelp,
  settingsErrorText,
} from "./captureSettingsModel.ts";

/**
 * Filas de Ajustes › General › «Navegador de captura» (spec 066 · F2-T12). El `Group` y su título los pone
 * `GeneralSettingsBody`. «Recordar sesiones» se guarda al cambiarlo; «Cerrar sesión y borrar datos» no tiene
 * deshacer, así que pide confirmación en dos clics en el mismo sitio (plazo de 4 s), sin modal.
 */
export function CaptureSettings() {
  const connected = useEditor((s) => s.connected);
  const capture = useSyncExternalStore(subscribeCapture, getCapture);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const [engineDraft, setEngineDraft] = useState<CaptureSearchEngine | null>(null);
  const [engineError, setEngineError] = useState<string | null>(null);
  const [clearError, setClearError] = useState<string | null>(null);
  const [phase, send] = useReducer(reduceClear, "idle");
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const loaded = capture.settings !== null;
  const browserOpen = isBrowserOpen(capture.browser);

  useEffect(() => {
    if (!connected) return;
    let live = true;
    setLoadError(null);
    loadCaptureSettings().catch((err: unknown) => live && setLoadError(settingsErrorText(err, SETTINGS_LOAD_FAILED)));
    return () => { live = false; };
  }, [connected, attempt]);

  // Un único plazo de 4 s por fase (confirmar, o el texto «Datos borrados»).
  useEffect(() => {
    if (!clearHasTimer(phase)) return;
    const timer = setTimeout(() => send("expire"), CLEAR_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const changeRemember = (value: boolean) => {
    setOptimistic(value);
    setSaveError(null);
    saveCaptureSettings(value)
      .catch((err: unknown) => setSaveError(settingsErrorText(err, SETTINGS_SAVE_FAILED)))
      .finally(() => setOptimistic(null));
  };

  const changeEngine = (engine: CaptureSearchEngine) => {
    setEngineDraft(engine);
    setEngineError(null);
    saveCaptureEngine(engine)
      .catch((err: unknown) => setEngineError(settingsErrorText(err, SETTINGS_SAVE_FAILED)))
      .finally(() => setEngineDraft(null));
  };

  const pressClear = () => {
    if (!connected || phase === "clearing") return;
    const next = reduceClear(phase, "click");
    send("click");
    if (next !== "clearing") {
      setClearError(null);
      return;
    }
    clearCaptureData().then(
      () => send("ok"),
      (err: unknown) => {
        setClearError(settingsErrorText(err, CLEAR_FAILED));
        send("fail");
      },
    );
  };

  const status = clearError ?? (phase === "done" ? CLEAR_DONE_TEXT : phase === "confirm" ? CLEAR_CONFIRM_HINT : "");
  const remember = optimistic ?? capture.settings?.remember ?? false;

  return (
    <>
      {/* Una sola etiqueta: el Switch nombra la fila y su ayuda va debajo (11 px; `.row p` la pinta en el gris
          secundario, que sí llega a AA en el tema claro). Sin ajustes cargados no hay Switch: el título lo sustituye. */}
      <div className={styles.row} data-jav-setting="captureRemember">
        {loaded ? (
          <div>
            <Switch label={REMEMBER_TITLE} checked={remember} onChange={changeRemember} tip={REMEMBER_TIP} />
            {/* La fila del Switch mide 30 px con la etiqueta centrada: con −1 px la ayuda queda a la misma distancia de
                «Recordar sesiones» que la de cualquier título de fila de su texto (4 px entre líneas, no 9). */}
            <p aria-live="polite" className="-mt-px!">{rememberHelp(capture.pendingRemember)}</p>
            {saveError && <p role="alert" className={styles.warning}>{saveError}</p>}
          </div>
        ) : (
          <>
            <div>
              <h4>{REMEMBER_TITLE}</h4>
              {loadError ? (
                <p role="alert" className={styles.warning}>{loadError}</p>
              ) : (
                <p role="status">{connected ? SETTINGS_LOADING : "Sin conexión con el servidor Jav"}</p>
              )}
            </div>
            {loadError && connected && <Button size="sm" variant="secondary" onClick={retry}>{RETRY_LABEL}</Button>}
          </>
        )}
      </div>
      {loaded && (
        <div className={styles.row} data-jav-setting="captureEngine">
          <div>
            <h4>{ENGINE_TITLE}</h4>
            <p>{ENGINE_HELP}</p>
            {engineError && <p role="alert" className={styles.warning}>{engineError}</p>}
          </div>
          <SelectInput<CaptureSearchEngine> label={ENGINE_TITLE} value={engineDraft ?? capture.settings?.engine ?? "duckduckgo"} options={ENGINE_OPTIONS} onChange={changeEngine} />
        </div>
      )}
      <div className={styles.row} data-jav-setting="captureClear">
        <div>
          <h4>{CLEAR_TITLE}</h4>
          <p>{clearHelp(browserOpen)}</p>
        </div>
        <Button
          size="sm"
          variant="danger"
          aria-disabled={!connected || phase === "clearing" ? "true" : undefined}
          data-tip={!connected ? "Sin conexión con el servidor Jav" : phase === "clearing" ? CLEAR_BUSY_LABEL : undefined}
          onClick={pressClear}
        >
          {clearLabel(phase)}
        </Button>
        {/* Siempre montado: un `role="status"` que aparece de golpe no siempre se anuncia. */}
        <p role="status" className={status ? (clearError ? styles.warning : styles.note) : undefined}>{status}</p>
      </div>
    </>
  );
}
