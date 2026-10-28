import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDown,
  ArrowRight,
  Check,
  Component,
  Copy,
  Minus,
  PanelBottom,
  PanelLeft,
  PanelRight,
  PanelTop,
  Plus,
  Square,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { type AlignMode, type DistributeAxis, alignBlocker, alignOps, distributeOps } from "../../../core/operations/edit.ts";
import type { Op } from "../../../core/operations/ops.ts";
import { findResolved } from "../../../core/render/resolve.ts";
import { defaultSize, strokeSides, withSides } from "../../../core/render/style.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavNode, NodeProps, NumValue, StrokeSide } from "../../../core/model/types.ts";
import { NODE_TYPE_LABEL, isAbsolute, pageRoots } from "../../lib/doc.ts";
import { boundsOf, nodeEl } from "../../lib/dom.ts";
import { importKit, sendOps, showError, updateNode } from "../../services/net.ts";
import { useEditor, type InspectorTab } from "../../state/store.ts";
import { AgentChat } from "../agent/AgentChat.tsx";
import { ROLE_DOT, runningRole } from "../agent/roles.ts";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { VariablesPanel } from "./VariablesPanel.tsx";
import { ColorInput, Field, Grid, NumberInput, Section, Segmented, SelectInput, SizeInput, Switch, TextArea, TextInput, ToggleGroup, type ToggleOption } from "../../ui/fields.tsx";

export function Inspector() {
  const tab = useEditor((s) => s.tab);
  const setTab = useEditor((s) => s.setTab);
  const busyRole = useEditor((s) => runningRole(s.threads));
  // Un solo ancho para las tres pestañas: cambiar de pestaña no mueve el canvas.
  // Mínimo 320 porque el chat no cabe en menos.
  const panel = usePanelWidth("right", 340, 320, 680);
  const shown = useEditor((s) => s.panels);
  const tabs: { id: InspectorTab; label: string }[] = [
    { id: "design", label: "Diseño" },
    { id: "variables", label: "Variables" },
    { id: "agent", label: "Agente" },
  ];
  return (
    // Cerrado se oculta sin desmontar: el chat conserva el borrador y el scroll.
    <aside hidden={!shown} aria-label="Panel derecho" style={{ width: panel.width }} className="relative flex shrink-0 flex-col border-l border-line bg-panel">
      <ResizeHandle panel={panel} edge="left" label="Ancho del panel derecho" />
      <div role="tablist" aria-label="Panel" className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-1.5">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={`flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium transition-colors ${tab === t.id ? "bg-panel-hi text-fg" : "text-muted hover:bg-field hover:text-fg"}`}
          >
            {t.label}
            {t.id === "agent" && busyRole && <span role="status" aria-label="Agente trabajando" className={`size-1.5 rounded-full ${ROLE_DOT[busyRole]}`} />}
          </button>
        ))}
      </div>
      {tab === "agent" ? (
        <div className="min-h-0 flex-1">
          <AgentChat />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {tab === "design" && <DesignTab />}
          {tab === "variables" && <VariablesPanel />}
        </div>
      )}
    </aside>
  );
}

// ── Diseño ────────────────────────────────────────────────────────────

function DesignTab() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  if (!doc) return null;
  if (selection.length === 0) return <DocumentInfo />;
  if (selection.length > 1) {
    return (
      <Section title={`${selection.length} capas seleccionadas`}>
        <AlignRow />
        <button
          className="flex h-8 items-center justify-center gap-1.5 rounded-md bg-field text-[12px] text-fg hover:bg-panel-hi"
          onClick={() => sendOps(selection.filter((id) => !id.includes("/")).map((id) => ({ op: "delete", id })), "Borrar")}
        >
          <Trash2 size={13} /> Borrar selección
        </button>
      </Section>
    );
  }
  const id = selection[0];
  const node = findResolved(doc, id);
  if (!node) return null;
  return <NodeInspector key={id} id={id} node={node} />;
}

const ALIGN_ACTIONS: { mode: AlignMode; label: string; Icon: LucideIcon }[] = [
  { mode: "left", label: "Alinear a la izquierda", Icon: AlignStartVertical },
  { mode: "hcenter", label: "Centrar horizontalmente", Icon: AlignCenterVertical },
  { mode: "right", label: "Alinear a la derecha", Icon: AlignEndVertical },
  { mode: "top", label: "Alinear arriba", Icon: AlignStartHorizontal },
  { mode: "vcenter", label: "Centrar verticalmente", Icon: AlignCenterHorizontal },
  { mode: "bottom", label: "Alinear abajo", Icon: AlignEndHorizontal },
];

const DISTRIBUTE_ACTIONS: { axis: DistributeAxis; label: string; Icon: LucideIcon }[] = [
  { axis: "h", label: "Distribuir horizontalmente", Icon: AlignHorizontalDistributeCenter },
  { axis: "v", label: "Distribuir verticalmente", Icon: AlignVerticalDistributeCenter },
];

/** Alinear y distribuir la selección múltiple (solo hermanos libres; ver `alignBlocker`). */
function AlignRow() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const blocker = useMemo(() => (doc ? alignBlocker(doc, selection) : "Sin documento"), [doc, selection]);
  const count = selection.filter((id) => !id.includes("/")).length;

  const run = (label: string, build: (d: NonNullable<typeof doc>, ids: string[], bounds: ReturnType<typeof boundsOf>) => Op[]) => {
    const { doc: current, selection: ids, camera } = useEditor.getState();
    if (!current) return;
    try {
      const ops = build(current, ids, boundsOf(ids.filter((id) => !id.includes("/")), camera.zoom));
      if (ops.length) sendOps(ops, label);
    } catch (err) {
      showError(err instanceof Error ? err.message : String(err));
    }
  };

  const btn =
    "grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-field hover:text-fg active:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted";

  const separator = <span role="separator" aria-orientation="vertical" className="mx-1 h-4 w-px shrink-0 bg-line" />;

  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Alinear y distribuir" className="flex min-w-0 items-center gap-1">
        {ALIGN_ACTIONS.map(({ mode, label, Icon }) => (
          <Fragment key={mode}>
            {mode === "top" && separator}
            <button
              type="button"
              aria-label={label}
              data-tip={blocker ?? label}
              disabled={!!blocker}
              onClick={() => run("Alinear", (d, ids, b) => alignOps(d, ids, b, mode))}
              className={btn}
            >
              <Icon size={14} />
            </button>
          </Fragment>
        ))}
        {separator}
        {DISTRIBUTE_ACTIONS.map(({ axis, label, Icon }) => {
          const reason = blocker ?? (count < 3 ? "Selecciona al menos tres capas para distribuir" : null);
          return (
            <button
              key={axis}
              type="button"
              aria-label={label}
              data-tip={reason ?? label}
              disabled={!!reason}
              onClick={() => run("Distribuir", (d, ids, b) => distributeOps(d, ids, b, axis))}
              className={btn}
            >
              <Icon size={14} />
            </button>
          );
        })}
      </div>
      {blocker ? (
        <p className="text-[11px] leading-snug text-muted">{blocker}.</p>
      ) : (
        count < 3 && <p className="text-[11px] leading-snug text-muted">Distribuir necesita al menos tres capas.</p>
      )}
    </div>
  );
}

function NodeInspector({ id, node }: { id: string; node: JavNode }) {
  const doc = useEditor((s) => s.doc)!;
  const located = locate(doc, id);
  const source = located?.node;
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const el = nodeEl(id);
  const measuredW = el ? el.offsetWidth : 0;
  const measuredH = el ? el.offsetHeight : 0;
  const absolute = isAbsolute(doc, id);
  const insideInstance = id.includes("/");
  const component = source?.type === "instance" ? locate(doc, source.ref ?? "")?.node : null;
  const isFrame = node.type === "frame";
  const layout = node.layout ?? "none";

  return (
    <div>
      <Section
        title={NODE_TYPE_LABEL[source?.type ?? node.type] ?? node.type}
        action={<CopyIdButton key={id} id={id} />}
      >
        <TextInput value={node.name ?? ""} placeholder={NODE_TYPE_LABEL[node.type]} onCommit={(v) => commit({ name: v || null })} />
        {component && (
          <div className="flex items-center gap-2 rounded-md bg-component/12 px-2 py-1.5 text-[11px] text-component">
            <Component size={12} /> Instancia de <b className="font-semibold">{component.name ?? component.id}</b>
          </div>
        )}
        {insideInstance && <p className="text-[11px] leading-snug text-muted">Dentro de una instancia: los cambios se guardan como override.</p>}
      </Section>

      <Section title="Posición y tamaño">
        {absolute && (
          <Grid>
            <NumberInput label="X" value={node.x ?? 0} onCommit={(v) => typeof v === "number" && commit({ x: v })} />
            <NumberInput label="Y" value={node.y ?? 0} onCommit={(v) => typeof v === "number" && commit({ y: v })} />
          </Grid>
        )}
        <SizeInput label="W" value={node.width ?? defaultSize(node, "width")} measured={measuredW} onCommit={(v) => commit({ width: v })} />
        <SizeInput label="H" value={node.height ?? defaultSize(node, "height")} measured={measuredH} onCommit={(v) => commit({ height: v })} />
      </Section>

      {isFrame && (
        <Section title="Auto layout">
          <Segmented
            label="Dirección del auto layout"
            value={layout}
            onChange={(v) => commit({ layout: v === "none" ? null : v })}
            options={[
              { value: "none", label: <><Square size={12} aria-hidden className="shrink-0" /><span className="truncate">Libre</span></>, title: "Libre" },
              { value: "horizontal", label: <><ArrowRight size={12} aria-hidden className="shrink-0" /><span className="truncate">Horizontal</span></>, title: "Horizontal" },
              { value: "vertical", label: <><ArrowDown size={12} aria-hidden className="shrink-0" /><span className="truncate">Vertical</span></>, title: "Vertical" },
            ]}
          />
          {layout !== "none" && (
            <>
              <Grid>
                <NumberInput label="Gap" title="Espacio entre hijos" value={node.gap} placeholder="0" onCommit={(v) => commit({ gap: v })} />
                <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />
              </Grid>
              <Grid>
                <SelectInput
                  label="Alinear"
                  value={node.align ?? "start"}
                  onChange={(v) => commit({ align: v })}
                  options={[
                    { value: "start", label: "Alinear: inicio" },
                    { value: "center", label: "Alinear: centro" },
                    { value: "end", label: "Alinear: final" },
                    { value: "stretch", label: "Alinear: estirar" },
                  ]}
                />
                <SelectInput
                  label="Justificar"
                  value={node.justify ?? "start"}
                  onChange={(v) => commit({ justify: v })}
                  options={[
                    { value: "start", label: "Justif.: inicio" },
                    { value: "center", label: "Justif.: centro" },
                    { value: "end", label: "Justif.: final" },
                    { value: "between", label: "Justif.: separar" },
                  ]}
                />
              </Grid>
              <Switch label="Envolver" tip="Los hijos pasan a otra línea cuando no caben" checked={!!node.wrap} onChange={(v) => commit({ wrap: v || null })} />
            </>
          )}
          {layout === "none" && <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />}
          <Switch label="Recortar contenido" tip="Oculta lo que sobresale del frame" checked={!!node.clip} onChange={(v) => commit({ clip: v || null })} />
        </Section>
      )}

      {node.type === "text" && (
        <Section title="Texto">
          <TextArea value={node.text ?? ""} onCommit={(v) => commit({ text: v })} />
          <Grid>
            <NumberInput label="T" value={node.fontSize ?? 16} onCommit={(v) => commit({ fontSize: v })} />
            <SelectInput
              label="Peso de la fuente"
              value={String(node.fontWeight ?? 400)}
              onChange={(v) => commit({ fontWeight: Number(v) })}
              options={["300", "400", "500", "600", "700", "800"].map((w) => ({ value: w, label: `Peso ${w}` }))}
            />
            <NumberInput label="LH" value={node.lineHeight ?? 1.4} onCommit={(v) => typeof v === "number" && commit({ lineHeight: v })} />
            <NumberInput label="LS" value={node.letterSpacing ?? 0} onCommit={(v) => typeof v === "number" && commit({ letterSpacing: v || null })} />
          </Grid>
          <Segmented
            label="Alineación del texto"
            value={node.textAlign ?? "left"}
            onChange={(v) => commit({ textAlign: v })}
            options={[
              { value: "left", label: "Izq." },
              { value: "center", label: "Centro" },
              { value: "right", label: "Der." },
            ]}
          />
          <ColorInput value={node.color} onCommit={(v) => commit({ color: v })} />
        </Section>
      )}

      {node.type === "icon" && (
        <Section title="Icono">
          <TextInput value={node.icon ?? ""} placeholder="arrow-right" onCommit={(v) => commit({ icon: v })} />
          <ColorInput value={node.color} onCommit={(v) => commit({ color: v })} />
          <a className="self-start rounded-sm text-[11px] text-accent-soft hover:underline" href="https://lucide.dev/icons" target="_blank" rel="noreferrer">
            Ver iconos Lucide
          </a>
        </Section>
      )}

      {node.type === "image" && (
        <Section title="Imagen">
          <TextInput value={node.src ?? ""} placeholder="https://…" onCommit={(v) => commit({ src: v })} />
          <Segmented label="Ajuste de la imagen" value={node.fit ?? "cover"} onChange={(v) => commit({ fit: v })} options={[{ value: "cover", label: "Cubrir" }, { value: "contain", label: "Contener" }]} />
        </Section>
      )}

      {node.type !== "text" && node.type !== "icon" && (
        <Section title="Relleno">
          <ColorInput value={node.fill} onCommit={(v) => commit({ fill: v })} />
        </Section>
      )}

      {node.type !== "text" && node.type !== "icon" && (
        <Section
          title="Borde"
          action={
            node.stroke ? (
              <IconButton title="Quitar borde" onClick={() => commit({ stroke: null })}><Minus size={12} /></IconButton>
            ) : (
              <IconButton title="Añadir borde" onClick={() => commit({ stroke: { color: doc.variables["jav.line"] ? "$jav.line" : "#E7E4DC", width: 1 } })}>
                <Plus size={12} />
              </IconButton>
            )
          }
        >
          {node.stroke && (
            <>
              <ColorInput value={node.stroke.color} allowEmpty={false} onCommit={(v) => commit({ stroke: { ...node.stroke!, color: v } })} />
              <Grid>
                <NumberInput label="W" title="Grosor del borde" value={node.stroke.width} onCommit={(v) => v !== null && commit({ stroke: { ...node.stroke!, width: v } })} />
                <ToggleGroup
                  label="Lados del borde"
                  value={strokeSides(node.stroke)}
                  options={SIDE_OPTIONS}
                  requiredTitle="Debe quedar un lado; para quitar el borde usa −"
                  onChange={(sides) => commit({ stroke: withSides(node.stroke!, sides) })}
                />
              </Grid>
            </>
          )}
        </Section>
      )}

      <Section title="Apariencia">
        <Grid>
          {node.type !== "text" && node.type !== "icon" && node.type !== "ellipse" && (
            <NumberInput label="Radio" title="Radio de esquina" value={Array.isArray(node.radius) ? node.radius[0] : node.radius} placeholder="0" onCommit={(v) => commit({ radius: v })} />
          )}
          <NumberInput
            label="Opacidad"
            title="Opacidad en %"
            value={Math.round((node.opacity ?? 1) * 100)}
            onCommit={(v) => typeof v === "number" && commit({ opacity: v >= 100 ? null : Math.max(0, v) / 100 })}
          />
        </Grid>
      </Section>

      <Section
        title="Sombra"
        action={
          node.shadow ? (
            <IconButton title="Quitar sombra" onClick={() => commit({ shadow: null })}><Minus size={12} /></IconButton>
          ) : (
            <IconButton title="Añadir sombra" onClick={() => commit({ shadow: { x: 0, y: 8, blur: 24, spread: -6, color: "rgba(20,19,26,0.18)" } })}>
              <Plus size={12} />
            </IconButton>
          )
        }
      >
        {node.shadow && (
          <>
            <Grid>
              <NumberInput label="Y" title="Desplazamiento vertical" value={node.shadow.y} onCommit={(v) => typeof v === "number" && commit({ shadow: { ...node.shadow!, y: v } })} />
              <NumberInput label="Desenfoque" value={node.shadow.blur} onCommit={(v) => typeof v === "number" && commit({ shadow: { ...node.shadow!, blur: Math.max(0, v) } })} />
            </Grid>
            <ColorInput value={node.shadow.color} allowEmpty={false} onCommit={(v) => commit({ shadow: { ...node.shadow!, color: v } })} />
          </>
        )}
      </Section>

      {isFrame && !insideInstance && (
        <Section title="Componente">
          <Switch
            label="Reutilizable"
            tip="Conviértelo en componente Jav para crear instancias"
            checked={!!source?.reusable}
            onChange={(v) => commit({ reusable: v || null })}
          />
          {source?.reusable && (
            <button
              className="flex h-7 items-center justify-center gap-1.5 rounded-md bg-component/15 text-[12px] text-component hover:bg-component/25"
              onClick={() => sendOps([{ op: "insert", parent: located?.parent?.id ?? null, node: { type: "instance", ref: id, ...(absolute ? { x: (source.x ?? 0) + 40, y: (source.y ?? 0) + 40 } : {}) } }], "Instanciar")}
            >
              <Component size={12} /> Crear instancia
            </button>
          )}
        </Section>
      )}
    </div>
  );
}

function PaddingInput({ value, onCommit }: { value: NodeProps["padding"]; onCommit: (v: NodeProps["padding"] | null) => void }) {
  const text = value === undefined ? "" : Array.isArray(value) ? value.join(" ") : String(value);
  return (
    <Field label="Padding" title="Uno, dos o cuatro valores: 16 · 12 24 · 8 16 8 16">
      <TextInput
        value={text}
        placeholder="0"
        onCommit={(raw) => {
          const parts = raw.trim().split(/[\s,]+/).filter(Boolean).map((p): NumValue => (p.startsWith("$") ? p : Number.parseFloat(p)));
          if (parts.length === 0) return onCommit(null);
          if (parts.some((p) => typeof p === "number" && !Number.isFinite(p))) return;
          if (parts.length === 1) onCommit(parts[0]);
          else if (parts.length === 2) onCommit([parts[0], parts[1]]);
          else if (parts.length === 4) onCommit([parts[0], parts[1], parts[2], parts[3]]);
        }}
      />
    </Field>
  );
}

/** Id del nodo en mono con copiar al portapapeles y confirmación breve. */
function CopyIdButton({ id }: { id: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(id);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      showError("No pude copiar el id. Tu navegador no dio permiso para usar el portapapeles.");
    }
  };
  return (
    <button
      type="button"
      data-tip={copied ? "Copiado" : `Copiar id: ${id}`}
      aria-label={`Copiar id ${id}`}
      onClick={copy}
      className={`-my-1 -mr-1.5 flex h-6 min-w-0 max-w-[60%] items-center gap-1 rounded-md px-1.5 font-mono text-[11px] transition-colors hover:bg-panel-hi ${
        copied ? "text-ok" : "text-muted hover:text-muted-hi"
      }`}
    >
      <span className="min-w-0 truncate">{copied ? "Copiado" : id}</span>
      {copied ? <Check size={12} className="shrink-0" /> : <Copy size={12} className="shrink-0" />}
    </button>
  );
}

const SIDE_OPTIONS: ToggleOption<StrokeSide>[] = [
  { value: "top", icon: PanelTop, label: "Borde superior" },
  { value: "right", icon: PanelRight, label: "Borde derecho" },
  { value: "bottom", icon: PanelBottom, label: "Borde inferior" },
  { value: "left", icon: PanelLeft, label: "Borde izquierdo" },
];

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      data-tip={title}
      aria-label={title}
      onClick={onClick}
      className="-my-0.5 grid size-6 place-items-center rounded-md text-muted transition-colors hover:bg-panel-hi hover:text-fg active:bg-panel-hi/70"
    >
      {children}
    </button>
  );
}

const SHORTCUTS: [string, string][] = [
  ["V", "Seleccionar"],
  ["F · R · O · T", "Frame, rectángulo, elipse, texto"],
  ["H / Espacio", "Mover lienzo"],
  ["⌘ + rueda", "Zoom"],
  ["Doble clic", "Entrar en grupo / editar texto"],
  ["F2 · doble clic en Capas", "Renombrar capa"],
  ["⌘ clic", "Seleccionar lo más profundo"],
  ["Arrastre en vacío", "Selección múltiple"],
  ["⌘C · ⌘X · ⌘V", "Copiar, cortar, pegar"],
  ["⌘D", "Duplicar"],
  ["⌘G · ⇧⌘G", "Agrupar · desagrupar"],
  ["⇧A", "Auto layout"],
  ["⌘ al arrastrar", "Sin imanes"],
  ["⌘Z · ⇧⌘Z", "Deshacer · rehacer"],
  ["⌘⌥K", "Convertir en componente"],
  ["⇧1", "Ajustar a pantalla"],
  ["⌘\\", "Mostrar u ocultar paneles"],
  ["⌘] · ⌘[", "Subir · bajar una capa (⌥ al frente · al fondo)"],
  ["⇧⌘H · ⇧⌘L", "Ocultar · bloquear"],
  ["⇧2", "Zoom a la selección"],
  ["Clic derecho · ⇧F10", "Menú de acciones"],
];

function DocumentInfo() {
  const doc = useEditor((s) => s.doc)!;
  const screens = useEditor((s) => pageRoots(s.doc, s.pageId).length);
  const stats = useMemo(() => {
    let nodes = 0;
    let comps = 0;
    const visit = (ns: JavNode[]) => ns.forEach((n) => (nodes++, n.reusable && comps++, n.children && visit(n.children)));
    for (const p of doc.pages) visit(p.children);
    return { nodes, comps };
  }, [doc]);
  return (
    <div>
      <Section title={doc.name}>
        <div className="grid grid-cols-2 gap-2 text-center">
          <Stat value={doc.pages.length} label="Páginas" />
          <Stat value={screens} label="Pantallas" />
          <Stat value={stats.comps} label="Componentes" />
          <Stat value={Object.keys(doc.variables).length} label="Variables" />
        </div>
      </Section>
      <Section title="Kits de componentes">
        {[
          { id: "shadcn", name: "shadcn/ui", detail: "Button, Input, Card, Tabs, Alert…", marker: "sh-kit" },
          { id: "jav", name: "Jav Kit", detail: "Button, Badge, StatCard", marker: "jav-kit" },
        ].map((k) => {
          const present = !!locate(doc, k.marker);
          return (
            <button
              key={k.id}
              disabled={present}
              data-tip={present ? `${k.name} ya está en este documento` : `Importar ${k.name}`}
              onClick={() => importKit(k.id)}
              className="flex items-center gap-2.5 rounded-md bg-field px-2.5 py-2 text-left transition-colors enabled:hover:bg-panel-hi disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Component size={14} className="shrink-0 text-component" />
              <span className="min-w-0 flex-1">
                <span className="block text-[12px] text-fg">{k.name}</span>
                <span className="block truncate text-[11px] text-muted">{present ? "Ya está en este documento" : k.detail}</span>
              </span>
              {!present && <Plus size={13} className="text-muted" />}
            </button>
          );
        })}
      </Section>
      <Section title="Atajos">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} className="flex justify-between gap-3 text-[11px]">
            <span className="text-muted">{v}</span>
            <kbd className="font-mono whitespace-nowrap text-fg">{k}</kbd>
          </div>
        ))}
      </Section>
    </div>
  );
}

function Stat({ value, label }: { value: number; label: string }) {
  return (
    <div className="rounded-md bg-field py-2">
      <div className="text-[15px] font-semibold text-fg tabular-nums">{value}</div>
      <div className="truncate px-0.5 text-[11px] tracking-tight text-muted" data-tip={label}>{label}</div>
    </div>
  );
}

// ── Variables ─────────────────────────────────────────────────────────

