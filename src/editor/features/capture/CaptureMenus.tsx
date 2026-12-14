import { Check, ChevronDown, Laptop, Monitor, MoreHorizontal, MousePointerClick, ScrollText, SlidersHorizontal, Smartphone, Tablet, Timer } from "lucide-react";
import type { CaptureDelay, CaptureRegionKind } from "../../../core/editorProtocol.ts";
import { useSyncExternalStore } from "react";
import { PREVIEW_ZOOMS, type WebDevice } from "../../../core/web/devices.ts";
import { Segmented } from "../../ui/fields.tsx";
import { Popover } from "../../ui/Popover.tsx";
import { getCapture, subscribeCapture, setCaptureZoom, setCaptureDevice, setCaptureField } from "../../state/capture.ts";
import {
  BUSY_REASON,
  COMPONENTIZE_HINT,
  COMPONENTIZE_LABEL,
  DELAY_LABEL,
  DELAY_OPTIONS,
  delayLabel,
  delayTriggerName,
  DEVICE_LABEL,
  DEVICE_OPTIONS,
  deviceLabel,
  deviceTriggerName,
  folderTip,
  MORE_LABEL,
  moreTip,
  OPEN_FOLDER_LABEL,
  OPTIONS_LABEL,
  PREPARE_HINT,
  PREPARE_LABEL,
  REGION_LABEL,
} from "./captureBarModel.ts";

/**
 * Menús y controles de opciones de la barra de captura (spec 066 · F2-T11, F3-T7 y F4-T7), separados de
 * `CaptureBar.tsx` para que la barra quede en una sola responsabilidad. Textos y motivos: `captureBarModel.ts`.
 */

const REGION_ICONS = { viewport: Monitor, page: ScrollText, element: MousePointerClick } as const;
const DEVICE_ICONS = { desktop: Laptop, tablet: Tablet, mobile: Smartphone } as const;

/** Disparador de solo icono (34 px) de los menús de la barra. */
const ICON_TRIGGER =
  "flex size-[var(--control-height-md)] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-control)] text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-expanded:bg-panel-hi motion-reduce:transition-none";

/** Disparador con texto y chevron (o solo icono en estrecho). */
const triggerClass = (narrow: boolean) =>
  `flex h-[var(--control-height-md)] shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-control)] px-2 text-[12px] font-medium text-fg transition-colors duration-150 hover:bg-panel-hi aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-expanded:bg-panel-hi motion-reduce:transition-none ${narrow ? "" : "pr-1.5"}`;

const SEGMENT_KEYS: ReadonlySet<string> = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

export function RegionControl({
  value,
  options,
  narrow,
  disabled,
  elementTip,
}: {
  value: CaptureRegionKind;
  options: readonly { value: CaptureRegionKind; label: string }[];
  narrow: boolean;
  disabled: boolean;
  /** Tooltip de «Elemento» (lo elegido); solo cuando la opción existe. */
  elementTip?: string;
}) {
  const items = options.map((o) => {
    const Icon = REGION_ICONS[o.value];
    const title = o.value === "element" && elementTip ? elementTip : o.label;
    return narrow ? { value: o.value, label: <Icon size={14} aria-hidden />, title } : { value: o.value, label: o.label, ...(o.value === "element" ? { title } : {}) };
  });
  // Inerte durante la captura: sigue en el orden de tabulación (el motivo se lee en `data-tip`), atenuado, y ni el
  // clic ni las flechas cambian nada. `aria-disabled` va en un `group` (rol que lo admite y lo hereda a los radios).
  return (
    <div
      role="group"
      className={`shrink-0 ${disabled ? "cursor-not-allowed opacity-40" : ""}`}
      aria-disabled={disabled ? true : undefined}
      data-tip={disabled ? BUSY_REASON : undefined}
      onKeyDownCapture={(e) => {
        // El Segmented mueve el foco con flechas, Inicio y Fin aunque no cambie el valor: deshabilitado, no se mueve.
        if (disabled && SEGMENT_KEYS.has(e.key)) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <Segmented<CaptureRegionKind>
        label={REGION_LABEL}
        value={value}
        options={items}
        onChange={(region) => {
          if (!disabled) setCaptureField({ region });
        }}
      />
    </div>
  );
}

/** Opción de un menú de radio: activa con check; bloqueada (en curso) `aria-disabled` con el motivo, sin efecto. */
function RadioItem({ label, on, disabled, onPick, tip }: { label: string; on: boolean; disabled: boolean; onPick: () => void; tip?: string }) {
  const blocked = disabled && !on;
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={on}
      aria-disabled={blocked ? true : undefined}
      data-tip={blocked ? BUSY_REASON : tip}
      onClick={() => {
        if (!blocked) onPick();
      }}
      className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
        on ? "bg-panel-hi text-fg" : blocked ? "cursor-not-allowed text-muted" : "text-fg hover:bg-field"
      }`}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {on && <Check size={12} aria-hidden className="shrink-0 text-accent-soft" />}
    </button>
  );
}

/**
 * «Agrupar repeticiones en componentes» (F3-T7): `menuitemcheckbox` de dos líneas con check. En curso queda
 * `aria-disabled` con el motivo (vale para la próxima captura; la actual ya salió con su valor).
 */
function ComponentizeItem({ on, disabled, onToggle }: { on: boolean; disabled: boolean; onToggle: () => void }) {
  return <CheckItem label={COMPONENTIZE_LABEL} hint={COMPONENTIZE_HINT} on={on} disabled={disabled} onToggle={onToggle} />;
}

/** `menuitemcheckbox` de dos líneas con check; en curso queda `aria-disabled` con el motivo. */
function CheckItem({ label, hint, on, disabled, onToggle }: { label: string; hint: string; on: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="menuitemcheckbox"
      aria-checked={on}
      aria-disabled={disabled ? true : undefined}
      aria-description={hint}
      data-tip={disabled ? BUSY_REASON : undefined}
      onClick={() => {
        if (!disabled) onToggle();
      }}
      className={`flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
        disabled ? "cursor-not-allowed opacity-50" : "hover:bg-field"
      }`}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-fg">{label}</span>
        <span aria-hidden className="block text-[11px] leading-snug text-muted">{hint}</span>
      </span>
      {/* Hueco fijo: el texto no salta al marcar o desmarcar. */}
      <span aria-hidden className="mt-0.5 flex size-3 shrink-0 items-center justify-center">
        {on && <Check size={12} className="text-accent-soft" />}
      </span>
    </button>
  );
}

const toggleComponentize = (on: boolean) => setCaptureField({ componentize: !on });

/** «Más opciones» (`MoreHorizontal`): ajustes de la conversión; lo elegido va en el tooltip del disparador. */
export function MoreMenu({ componentize, disabled }: { componentize: boolean; disabled: boolean }) {
  const tip = moreTip(componentize);
  return (
    <Popover
      align="right"
      label={MORE_LABEL}
      className="w-[264px]"
      trigger={() => (
        <button type="button" aria-label={MORE_LABEL} data-tip={disabled ? `${tip}. ${BUSY_REASON}` : tip} className={ICON_TRIGGER}>
          <MoreHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <ComponentizeItem
          on={componentize}
          disabled={disabled}
          onToggle={() => {
            close();
            toggleComponentize(componentize);
          }}
        />
      )}
    </Popover>
  );
}

const GroupTitle = ({ children }: { children: string }) => <p aria-hidden className="px-2 pt-1 pb-0.5 text-[11px] text-muted">{children}</p>;
const Separator = () => <div role="separator" className="my-1 h-px bg-line" />;

/**
 * Un solo menú «Opciones de captura» cuando la fila no da más: región, retardo y agrupar; en la vista integrada
 * también dispositivo y «Abrir carpeta…». Lo elegido va en el tooltip del disparador (`tip`).
 */
function PreviewZoomOptions({ close, disabled }: { close(): void; disabled: boolean }) {
  const { preview, devtools } = useSyncExternalStore(subscribeCapture, getCapture);
  if (!preview) return null;
  return <div role="group" aria-label="Zoom de la vista previa">
    <GroupTitle>Zoom de la vista previa</GroupTitle>
    <p className="px-2 text-[11px] text-muted">Ancho de captura: {preview.width} px</p>
    {PREVIEW_ZOOMS.map(mode => <RadioItem key={mode} label={mode === "fit" ? "Ajustar al panel" : `${mode} %`}
      on={preview.mode === mode} disabled={disabled || devtools} onPick={() => { close(); if (mode !== preview.mode) void setCaptureZoom(mode); }} />)}
  </div>;
}

export function OptionsMenu({
  region,
  regions,
  delay,
  componentize,
  disabled,
  tip,
  device,
  folder,
  prepare,
  inlineRegion = false,
}: {
  region: CaptureRegionKind;
  regions: readonly { value: CaptureRegionKind; label: string }[];
  delay: CaptureDelay;
  componentize: boolean;
  disabled: boolean;
  tip: string;
  device?: WebDevice;
  folder?: { label: string | null; onOpen: () => void };
  /** «Preparar contenido fuera de pantalla» (solo capas; vale para «Página entera»). */
  prepare?: { on: boolean };
  /** La región ya está en la barra (panel integrado): el menú no la repite. */
  inlineRegion?: boolean;
}) {
  return (
    <Popover
      align="right"
      label={OPTIONS_LABEL}
      className="w-[264px]"
      trigger={() => (
        <button type="button" aria-label={OPTIONS_LABEL} data-tip={disabled ? `${tip}. ${BUSY_REASON}` : tip} className={ICON_TRIGGER}>
          <SlidersHorizontal size={14} aria-hidden />
        </button>
      )}
    >
      {(close) => (
        <>
          {!inlineRegion && (
            <>
              <div role="group" aria-label={REGION_LABEL}>
                <GroupTitle>{REGION_LABEL}</GroupTitle>
                {regions.map((o) => (
                  <RadioItem key={o.value} label={o.label} on={o.value === region} disabled={disabled} onPick={() => {
                    close();
                    if (o.value !== region) setCaptureField({ region: o.value });
                  }} />
                ))}
              </div>
              <Separator />
            </>
          )}
          <div role="group" aria-label={DELAY_LABEL}>
            <GroupTitle>{DELAY_LABEL}</GroupTitle>
            {DELAY_OPTIONS.map((o) => (
              <RadioItem key={o.value} label={o.label} on={o.value === delay} disabled={disabled} onPick={() => {
                close();
                if (o.value !== delay) setCaptureField({ delayMs: o.value });
              }} />
            ))}
          </div>
          {device && (
            <>
              <Separator />
              <div role="group" aria-label={DEVICE_LABEL}>
                <GroupTitle>{DEVICE_LABEL}</GroupTitle>
                {DEVICE_OPTIONS.map((o) => (
                  <RadioItem key={o.value} label={o.label} on={o.value === device} disabled={disabled} onPick={() => {
                    close();
                    if (o.value !== device) void setCaptureDevice(o.value);
                  }} />
                ))}
              </div>
              <Separator />
              <PreviewZoomOptions close={close} disabled={disabled} />
            </>
          )}
          <Separator />
          <ComponentizeItem
            on={componentize}
            disabled={disabled}
            onToggle={() => {
              close();
              toggleComponentize(componentize);
            }}
          />
          {prepare && (
            <CheckItem
              label={PREPARE_LABEL}
              hint={PREPARE_HINT}
              on={prepare.on}
              disabled={disabled}
              onToggle={() => {
                close();
                setCaptureField({ prepareOffscreen: !prepare.on });
              }}
            />
          )}
          {folder && (
            <>
              <Separator />
              <button
                type="button"
                role="menuitem"
                aria-disabled={disabled ? true : undefined}
                data-tip={disabled ? BUSY_REASON : folderTip(folder.label)}
                onClick={() => {
                  if (disabled) return;
                  close();
                  folder.onOpen();
                }}
                className={`flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[12px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                  disabled ? "cursor-not-allowed text-muted" : "text-fg hover:bg-field"
                }`}
              >
                <span className="shrink-0">{OPEN_FOLDER_LABEL}</span>
                {folder.label && <span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted">{folder.label}</span>}
              </button>
            </>
          )}
        </>
      )}
    </Popover>
  );
}

export function DelayMenu({ value, narrow, disabled }: { value: CaptureDelay; narrow: boolean; disabled: boolean }) {
  const name = delayTriggerName(value);
  return (
    <Popover
      align="right"
      label={DELAY_LABEL}
      className="min-w-[160px]"
      trigger={() => (
        <button type="button" aria-label={name} data-tip={name} aria-disabled={disabled ? true : undefined} className={triggerClass(narrow)}>
          {narrow ? <Timer size={14} aria-hidden /> : <span className="whitespace-nowrap">{delayLabel(value)}</span>}
          {!narrow && <ChevronDown size={12} aria-hidden className="text-muted" />}
        </button>
      )}
    >
      {(close) =>
        DELAY_OPTIONS.map((o) => (
          <RadioItem key={o.value} label={o.label} on={o.value === value} disabled={disabled} onPick={() => {
            close();
            if (o.value !== value) setCaptureField({ delayMs: o.value });
          }} />
        ))
      }
    </Popover>
  );
}

/**
 * «Dispositivo» de la vista integrada («Escritorio · 1440», «Tablet · 768», «Móvil · 390»). El check cambia cuando
 * el servidor confirma el cambio de viewport (`setCaptureDevice`), no antes.
 */
export function DeviceMenu({ value, narrow, disabled }: { value: WebDevice; narrow: boolean; disabled: boolean }) {
  const name = deviceTriggerName(value);
  const Icon = DEVICE_ICONS[value];
  return (
    <Popover
      align="right"
      label={DEVICE_LABEL}
      className="min-w-[176px]"
      trigger={() => (
        <button type="button" aria-label={name} data-tip={disabled ? `${name}. ${BUSY_REASON}` : name} aria-disabled={disabled ? true : undefined} className={triggerClass(narrow)}>
          <Icon size={14} aria-hidden className="shrink-0" />
          {!narrow && <span className="whitespace-nowrap tabular-nums">{deviceLabel(value)}</span>}
          {!narrow && <ChevronDown size={12} aria-hidden className="text-muted" />}
        </button>
      )}
    >
      {(close) =>
        DEVICE_OPTIONS.map((o) => (
          <RadioItem key={o.value} label={o.label} on={o.value === value} disabled={disabled} onPick={() => {
            close();
            if (o.value !== value) void setCaptureDevice(o.value);
          }} />
        ))
      }
    </Popover>
  );
}
