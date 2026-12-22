import {
  AlignVerticalJustifyCenter,
  AlignVerticalJustifyEnd,
  AlignVerticalJustifyStart,
  CaseLower,
  CaseSensitive,
  CaseUpper,
  Italic,
  Minus,
  MoveHorizontal,
  MoveVertical,
  Square,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart,
  Underline,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { JavNode, NodeProps, ThemeModes } from "../../../core/model/types.ts";
import { resolveNumber, resolveValue } from "../../../core/render/resolve.ts";
import { DEFAULT_FONT } from "../../../core/render/style.ts";
import { availableWeights, fontSource, hasItalic, textSizing, textSizingPatch, type TextSizing } from "../../../core/render/typography.ts";
import { nodeEl } from "../../lib/dom.ts";
import { useFontStatus } from "../../services/fonts.ts";
import { sendOps } from "../../services/net.ts";
import { useEditor } from "../../state/store.ts";
import { parseDecimal } from "../../ui/fieldDraft.ts";
import { ColorInput, Grid, NumberInput, Section, Segmented, SelectInput, Switch, TextArea } from "../../ui/fields.tsx";
import { FontPicker } from "./FontPicker.tsx";
import { LinkField } from "./LinkField.tsx";
import { clampLines, fitLines, statusLine, toggleDecoration, weightOptions, type Decoration } from "./textSectionModel.ts";

type Props = Partial<Record<keyof NodeProps, unknown>>;

/**
 * Sección «Texto» del Inspector (spec 011 · A). Se carga diferida desde `Inspector.tsx`: arrastra el catálogo
 * de Google (fuente, pesos, cursiva), que el chunk principal no debe cargar.
 */
export default function TextSection({ id, node, modes }: { id: string; node: JavNode; modes: ThemeModes }) {
  const doc = useEditor((s) => s.doc)!;
  const commit = (props: Props, intent?: string) => sendOps([{ op: "update", id, props }], intent);

  const rawFamily = node.fontFamily;
  const resolved = rawFamily === undefined ? DEFAULT_FONT : resolveValue(doc, rawFamily, modes);
  const family = typeof resolved === "string" && resolved ? resolved : DEFAULT_FONT;
  const source = fontSource(doc, rawFamily);
  const weight = Math.round(resolveNumber(doc, node.fontWeight, 400, modes));
  const fontSize = resolveNumber(doc, node.fontSize, 16, modes);
  const lineHeight = resolveNumber(doc, node.lineHeight, 1.4, modes);
  const sizing = textSizing(node);
  const italicAvailable = source === "system" || hasItalic(doc, family);
  const italic = node.fontStyle === "italic";

  const measure = () => {
    const el = nodeEl(id);
    return { w: el?.offsetWidth ?? 0, h: el?.offsetHeight ?? 0 };
  };

  const setSizing = (mode: TextSizing) => {
    if (mode === sizing) return;
    commit(textSizingPatch(node, mode, measure()), "Tamaño del texto");
  };

  const styleToggles: { key: "italic" | Decoration; Icon: LucideIcon; label: string; on: boolean; disabled?: string }[] = [
    {
      key: "italic",
      Icon: Italic,
      label: "Cursiva",
      on: italic,
      // Una cursiva ya puesta se puede quitar aunque la familia no la tenga.
      disabled: !italicAvailable && !italic ? `«${family}» no tiene cursiva en este documento` : undefined,
    },
    { key: "underline", Icon: Underline, label: "Subrayado", on: node.textDecoration === "underline" },
    { key: "line-through", Icon: Strikethrough, label: "Tachado", on: node.textDecoration === "line-through" },
  ];

  return (
    <Section title="Texto">
      <TextArea value={node.text ?? ""} onCommit={(v) => commit({ text: v })} />

      <FontPicker
        value={rawFamily}
        weight={weight}
        // Inter es la de siempre: elegirla quita la clave (los documentos no ganan claves).
        onChange={(f, w) => commit({ fontFamily: f === DEFAULT_FONT ? null : f, ...(w !== undefined ? { fontWeight: w } : {}) }, "Fuente")}
      />
      <FontStatusLine family={family} />

      <Grid>
        <NumberInput label="T" title="Tamaño de la fuente" value={node.fontSize ?? 16} onCommit={(v) => commit({ fontSize: v })} />
        <SelectInput
          label="Peso de la fuente"
          value={String(weight)}
          onChange={(v) => commit({ fontWeight: Number(v) })}
          options={weightOptions(availableWeights(doc, rawFamily, weight), weight)}
        />
        <NumberInput label="LH" title="Interlineado" value={node.lineHeight ?? 1.4} onCommit={(v) => typeof v === "number" && commit({ lineHeight: v })} />
        <NumberInput label="LS" title="Espaciado entre letras" value={node.letterSpacing ?? 0} onCommit={(v) => typeof v === "number" && commit({ letterSpacing: v || null })} />
      </Grid>

      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
        <div role="group" aria-label="Estilo del texto" className="flex h-7 items-center gap-0.5 rounded-md bg-field p-0.5">
          {styleToggles.map(({ key, Icon, label, on, disabled }) => (
            <button
              key={key}
              type="button"
              aria-label={label}
              aria-pressed={on}
              aria-disabled={disabled ? true : undefined}
              data-tip={disabled ?? label}
              onClick={() => {
                if (disabled) return;
                if (key === "italic") commit({ fontStyle: on ? null : "italic" });
                else commit({ textDecoration: toggleDecoration(node.textDecoration, key) });
              }}
              className={`grid h-6 w-7 place-items-center rounded-[5px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
                on ? "bg-accent/15 text-accent-soft" : "text-muted hover:bg-panel-hi hover:text-muted-hi"
              } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
            >
              <Icon size={13} aria-hidden />
            </button>
          ))}
        </div>
        <Segmented
          label="Mayúsculas y minúsculas"
          value={node.textTransform ?? "none"}
          onChange={(v) => commit({ textTransform: v === "none" ? null : v })}
          options={[
            { value: "none", label: <Minus size={12} aria-hidden />, title: "Sin cambio" },
            { value: "uppercase", label: <CaseUpper size={13} aria-hidden />, title: "MAYÚSCULAS" },
            { value: "lowercase", label: <CaseLower size={13} aria-hidden />, title: "minúsculas" },
            { value: "capitalize", label: <CaseSensitive size={13} aria-hidden />, title: "Tipo Título" },
          ]}
        />
      </div>

      <Grid>
        <Segmented
          label="Alineación del texto"
          value={node.textAlign ?? "left"}
          onChange={(v) => commit({ textAlign: v })}
          options={[
            { value: "left", label: <TextAlignStart size={12} aria-hidden />, title: "Izquierda" },
            { value: "center", label: <TextAlignCenter size={12} aria-hidden />, title: "Centro" },
            { value: "right", label: <TextAlignEnd size={12} aria-hidden />, title: "Derecha" },
          ]}
        />
        <IconSegmented
          label="Alineación vertical"
          value={node.verticalAlign ?? "top"}
          disabled={sizing === "fixed" ? undefined : "Solo con alto fijo: elige «Fijo» en Tamaño"}
          onChange={(v) => commit({ verticalAlign: v === "top" ? null : v })}
          options={[
            { value: "top", Icon: AlignVerticalJustifyStart, name: "Arriba" },
            { value: "middle", Icon: AlignVerticalJustifyCenter, name: "Centro" },
            { value: "bottom", Icon: AlignVerticalJustifyEnd, name: "Abajo" },
          ]}
        />
      </Grid>

      <IconSegmented<TextSizing>
        label="Tamaño del texto"
        value={sizing}
        onChange={setSizing}
        showText
        options={[
          { value: "auto-width", Icon: MoveHorizontal, name: "Ancho automático", tip: "Crece a lo ancho; una línea por párrafo" },
          { value: "auto-height", Icon: MoveVertical, name: "Alto automático", tip: "Ancho fijo; crece hacia abajo" },
          { value: "fixed", Icon: Square, name: "Fijo", tip: "Ancho y alto fijos" },
        ]}
      />

      {sizing !== "auto-width" && (
        <>
          <Switch
            label="Truncar con …"
            tip="Corta el texto con puntos suspensivos al llegar al máximo de líneas"
            checked={typeof node.maxLines === "number"}
            onChange={(on) => commit({ maxLines: on ? fitLines(sizing, measure().h, fontSize, lineHeight) : null }, "Truncar")}
          />
          {typeof node.maxLines === "number" && <LinesInput value={node.maxLines} onCommit={(n) => commit({ maxLines: n })} />}
        </>
      )}

      <LinkField value={node.href} onCommit={(href) => commit({ href }, "Enlace")} />

      <ColorInput modes={modes} value={node.color} onCommit={(v) => commit({ color: v })} />
    </Section>
  );
}

interface SegmentOption<T extends string> {
  value: T;
  Icon: LucideIcon;
  /** Nombre accesible y texto visible (si cabe). */
  name: string;
  tip?: string;
}

/**
 * Como `Segmented` (radiogroup, una parada de Tab, flechas), pero con nombre y tooltip separados y un motivo
 * de deshabilitado: los botones siguen recorriéndose con `aria-disabled` y explican por qué. El texto visible
 * solo aparece si el panel tiene sitio (container query); si no, quedan los iconos.
 */
function IconSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  showText = false,
}: {
  label: string;
  value: T;
  options: SegmentOption<T>[];
  onChange: (v: T) => void;
  disabled?: string;
  showText?: boolean;
}) {
  const current = Math.max(0, options.findIndex((o) => o.value === value));
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    const next = e.key === "Home" ? 0 : e.key === "End" ? options.length - 1 : step ? (current + step + options.length) % options.length : -1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (!disabled) onChange(options[next].value);
    (e.currentTarget.children[disabled ? current : next] as HTMLElement | undefined)?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled ? true : undefined}
      onKeyDown={onKeyDown}
      className={`@container flex h-7 min-w-0 rounded-md bg-field p-0.5 ${disabled ? "opacity-50" : ""}`}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-disabled={disabled ? true : undefined}
          aria-label={o.name}
          tabIndex={i === current ? 0 : -1}
          data-tip={disabled ? `${o.name} · ${disabled}` : o.tip ? `${o.name} · ${o.tip}` : o.name}
          onClick={() => !disabled && onChange(o.value)}
          className={`flex min-w-0 flex-1 items-center justify-center gap-1.5 rounded-[5px] text-[11px] transition-colors duration-150 focus-visible:outline-offset-[-2px] motion-reduce:transition-none ${
            value === o.value ? "bg-panel-hi text-fg shadow-sm" : `text-muted ${disabled ? "" : "hover:text-fg"}`
          } ${disabled ? "cursor-not-allowed" : ""}`}
        >
          <o.Icon size={12} aria-hidden className="shrink-0" />
          {showText && <span className="hidden truncate @[330px]:inline">{o.name}</span>}
        </button>
      ))}
    </div>
  );
}

/** «Líneas» 1–20; un valor fuera de rango se ajusta. */
function LinesInput({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      <label className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-4 shrink-0 text-[11px] text-muted">Líneas</span>
        <LinesDraft value={value} onCommit={onCommit} />
      </label>
    </div>
  );
}

function LinesDraft({ value, onCommit }: { value: number; onCommit: (n: number) => void }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const save = () => {
    const n = parseDecimal(draft);
    if (n === null) return setDraft(String(value));
    const next = clampLines(n);
    setDraft(String(next));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      aria-label="Máximo de líneas"
      inputMode="numeric"
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          const next = clampLines(value + (e.key === "ArrowUp" ? 1 : -1));
          if (next !== value) onCommit(next);
        }
        if (e.key === "Escape") {
          setDraft(String(value));
          const el = e.currentTarget;
          requestAnimationFrame(() => el.blur());
        }
      }}
      className="h-7 w-full min-w-0 rounded-md border border-transparent bg-field px-2 text-[12px] text-fg tabular-nums outline-none transition-colors duration-150 hover:border-line focus-visible:border-focus motion-reduce:transition-none"
    />
  );
}

/** Línea de estado de la fuente (A.3). «Cargando» solo aparece si tarda más de 300 ms. */
function FontStatusLine({ family }: { family: string }) {
  const status = useFontStatus(family);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (status !== "loading") return;
    const t = setTimeout(() => setSlow(true), 300);
    return () => clearTimeout(t);
  }, [status, family]);
  const line = status === "loading" && !slow ? null : statusLine(status, family);
  return (
    <p role="status" className={line ? `flex gap-1.5 text-[11px] leading-snug ${TONE[line.tone]}` : "sr-only"}>
      {line?.offline && <WifiOff size={12} aria-hidden className="mt-px shrink-0" />}
      {line && <span className="min-w-0">{line.text}</span>}
    </p>
  );
}

const TONE = { muted: "text-muted", "muted-hi": "text-muted-hi", danger: "text-danger" } as const;
