import { setReusable } from "../../state/actions.ts";
import { useResponsive } from "../../state/responsive.ts";
import { responsiveRoot } from "../../../core/model/responsive.ts";
const ResponsiveSection = lazy(()=>import("../responsive/ResponsiveSection.tsx"));
const CodeLayerSection = lazy(() => import("../codeLayers/CodeLayerSection.tsx"));
import { isVariantSet } from "../../../core/model/componentVariants.ts";
import { Boxes, Check, Circle, Component, Copy, Crop, Diamond, Group, Hash, Image as ImageIcon, Pentagon, Smile, Spline, Square, Star, Table2, Type, type LucideIcon } from "lucide-react";
const ImportReceiptSection = lazy(() => import("../import/ImportReceiptSection.tsx"));
import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { findResolvedInEditor, locateInEditor } from "../../lib/documentLookup.ts";
import { modesAt } from "../../../core/render/theme.ts";
import { ICON_SET_INFO, iconCatalogIfLoaded, iconSetOf, loadIconCatalog, type IconCatalog, type IconSetId } from "../../../core/render/iconSets.ts";
import { familyPatch, ICON_SET_OPTIONS, iconPlaceholder, missingHint } from "../libraries/iconPicker.ts";
import { locate } from "../../../core/model/tree.ts";
import type { JavNode, NodeProps } from "../../../core/model/types.ts";
import { NODE_TYPE_LABEL, isAbsolute, nodeKindLabel } from "../../lib/doc.ts";
import { sendOps, showError, updateNode } from "../../services/net.ts";
import { useEditor, type InspectorTab } from "../../state/store.ts";
import { useDeferredSelection } from "../../state/deferredSelection.ts";
import { enterPathEdit } from "../../state/vectorActions.ts";
import { cropProblem, enterCrop, removeCrop } from "../../state/cropActions.ts";
import { ROLE_DOT, runningRole } from "../agent/roles.ts";
import { ErrorBoundary } from "../../ui/ErrorBoundary.tsx";
import { ResizeHandle, usePanelWidth } from "../../ui/ResizeHandle.tsx";
import { AppearanceSection } from "./AppearanceSection.tsx";
import { AutoLayoutSection } from "./AutoLayoutSection.tsx";
import { ConstraintsSection } from "./ConstraintsSection.tsx";
import { EffectsSection } from "./EffectsSection.tsx";
import { ExportSection } from "./ExportSection.tsx";
import { FillSection } from "./FillSection.tsx";
import { LayoutGridSection } from "./LayoutGridSection.tsx";
import { MaskSection } from "./MaskSection.tsx";
import { NoteColorSection } from "./NoteColorSection.tsx";
import { isNoteNode } from "../../../core/model/note.ts";
import { MultiInspector } from "./MultiInspector.tsx";
import { PagePanel } from "./PagePanel.tsx";
import { showConstraints } from "./layoutChildModel.ts";
import { FIT_OPTIONS } from "./paintModel.ts";
import { PositionSection } from "./PositionSection.tsx";
import { SlotSection } from "./SlotSection.tsx";
import { StrokeSection } from "./StrokeSection.tsx";
import { ThemeSection } from "./ThemeSection.tsx";
import { VectorSection } from "./VectorSection.tsx";
import { isShape } from "./vectorModel.ts";
import { ComponentPropsSection } from "./ComponentPropsSection.tsx";
import { InstanceSection } from "./InstanceSection.tsx";
import { insideInstanceNote } from "./instanceSectionModel.ts";
import { PropBindingSection } from "./PropBindingSection.tsx";
import { VariantsSection } from "./VariantsSection.tsx";
import { ColorInput, Section, Segmented, Switch, TextInput } from "../../ui/fields.tsx";
import { Tabs, TabsList, TabsTrigger } from "../../ui/arc/tabs/tabs.tsx";
import panelStyles from "../layers/EditorPanels.module.css";
import { useChatLayout } from "../../state/chatLayout.ts";
import { receiptRootOf } from "../../../core/model/importReceiptTree.ts";

// Diferida: la sección «Texto» arrastra el catálogo de Google Fonts (~70 KB), que el chunk principal no carga.
const AgentChat = lazy(() => import("../agent/AgentChat.tsx").then((m) => ({ default: m.AgentChat })));
const InteractiveStatesSection = lazy(() => import("./InteractiveStatesSection.tsx"));
const PrototypeSection = lazy(() => import("../prototype/PrototypeSection.tsx"));
const TextSection = lazy(() => import("./TextSection.tsx"));
// Diferida: «Código» arrastra los exportadores de core/export, que solo hacen falta al abrir la pestaña.
const CodePanel = lazy(() => import("../code/CodePanel.tsx"));
const PathTextSection = lazy(() => import("../drawing/PathTextSection.tsx"));
const DataSection = lazy(() => import("../data/DataSection.tsx"));
const SemanticsSection = lazy(() => import("./SemanticsSection.tsx"));
// Pestaña propia: su tabla, menús de modos y celdas no pesan en el arranque.
const VariablesPanel = lazy(() => import("./VariablesPanel.tsx").then((m) => ({ default: m.VariablesPanel })));
const DevPanel = lazy(() => import('../handoff/DevPanel.tsx'));

export function Inspector() {
  const tab = useEditor((s) => s.tab);
  const setTab = useEditor((s) => s.setTab);
  const busyRole = useEditor((s) => runningRole(s.threads));
  // Un solo ancho para todas las pestañas: cambiar de pestaña no mueve el canvas.
  // Mínimo 320 porque el chat no cabe en menos.
  const panel = usePanelWidth("right", 320, 320, 680);
  const shown = useEditor((s) => s.panels && s.rightPanel);
  const wide = useChatLayout((s) => s.wide) && tab === "agent" && shown;
  const aside = useRef<HTMLElement>(null);
  // Con el chat ampliado encima, lo que queda debajo sigue montado (capturas, agentes en vivo) pero no recibe foco.
  useEffect(() => {
    if (!wide) return;
    const under = [...(aside.current?.parentElement?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && el !== aside.current && !el.inert);
    for (const el of under) el.inert = true;
    return () => { for (const el of under) el.inert = false; };
  }, [wide]);
  const tabs: { id: InspectorTab; label: string }[] = [
    { id: "design", label: "Diseño" },
    { id: "variables", label: "Variables" },
    { id: "agent", label: "Agente" },
    // «Código» reúne la exportación y el handoff (Dev) con un selector interno: cinco pestañas no cabían sin apretarse.
    { id: "code", label: "Código" },
  ];
  const shownTab: InspectorTab = tab === "dev" ? "code" : tab;
  return (
    // Cerrado se oculta sin desmontar: el chat conserva el borrador y el scroll.
    <aside ref={aside} id="editor-panel-right" hidden={!shown} data-chat-wide={wide || undefined} aria-label="Panel derecho" style={wide ? undefined : { width: panel.width }} className={`jav-panel ${panelStyles.panel} ${panelStyles.right}`}>
      {!wide && <ResizeHandle panel={panel} edge="left" label="Ancho del panel derecho" />}
      <div className={`jav-sheet ${panelStyles.sheetRight}`}>
      <Tabs value={shownTab} onValueChange={(value) => { if (value !== shownTab && tabs.some(item => item.id === value)) setTab(value as InspectorTab); }} className={panelStyles.tabsRoot}>
      <div className={panelStyles.tabsHeader}>
      <TabsList aria-label="Panel">
        {tabs.map((t) => (
          <TabsTrigger
            key={t.id}
            value={t.id}
            id={`inspector-tab-${t.id}`}
            aria-controls={`inspector-panel-${t.id}`}
          >
            {t.label}
            {t.id === "agent" && busyRole && <span role="status" aria-label="Agente trabajando" className={`size-1.5 rounded-full ${ROLE_DOT[busyRole]}`} />}
          </TabsTrigger>
        ))}
      </TabsList>
      </div>
      {tabs.map((item) => (
        <div
          key={item.id}
          id={`inspector-panel-${item.id}`}
          role="tabpanel"
          aria-labelledby={`inspector-tab-${item.id}`}
          hidden={shownTab !== item.id}
          className={panelStyles.content}
        >
          {shownTab === item.id && (
            item.id === "design" ? (
              <div className="jav-inspector-scroll min-h-0 flex-1 overflow-y-auto">
                <ErrorBoundary part="el panel de diseño" className="h-full"><DesignTab /></ErrorBoundary>
              </div>
            ) : item.id === "variables" ? (
              // Sin scroll aquí: Variables fija cabecera y pie, y solo desplaza la lista.
              <div className="flex min-h-0 flex-1 flex-col">
                <ErrorBoundary part="el panel de variables" className="h-full"><Suspense fallback={null}><VariablesPanel /></Suspense></ErrorBoundary>
              </div>
            ) : item.id === "code" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <CodeViewSwitch dev={tab === "dev"} onChange={(dev) => setTab(dev ? "dev" : "code")} />
                <div id="inspector-code-view" role="tabpanel" aria-labelledby={tab === "dev" ? "inspector-tab-dev" : "inspector-subtab-code"} className="min-h-0 flex-1">
                  <ErrorBoundary part={tab === "dev" ? "el panel Dev" : "el panel de código"} resetKey={tab} className="h-full">
                    <Suspense fallback={null}>{tab === "dev" ? <DevPanel /> : <CodePanel />}</Suspense>
                  </ErrorBoundary>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1">
                <ErrorBoundary part="el chat" className="h-full">
                  <Suspense fallback={null}><AgentChat /></Suspense>
                </ErrorBoundary>
              </div>
            )
          )}
        </div>
      ))}
      </Tabs>
      </div>
    </aside>
  );
}

function DesignTab() {
  const doc = useEditor((s) => s.doc);
  const rawSelection = useDeferredSelection();
  // Tras deshacer (o un borrado de otro lado) la selección puede apuntar a capas que ya no existen: se ignoran
  // y, si no queda ninguna, se muestra el panel de la página en vez de un Inspector en blanco.
  const selection = useMemo(() => (doc ? rawSelection.filter((id) => locateInEditor(doc, id) || findResolvedInEditor(doc, id)) : rawSelection), [doc, rawSelection]);
  if (!doc) return null;
  if (selection.length === 0) return <PagePanel />;
  if (selection.length > 1) return <MultiInspector key={selection.join(",")} ids={selection} />;
  const id = selection[0];
  const node = findResolvedInEditor(doc, id);
  if (!node) return null;
  return <ErrorBoundary key={id} part="el panel de esta capa" resetKey={node} className="h-full"><NodeInspector key={id} id={id} node={node} /></ErrorBoundary>;
}

/** Fila «Recortar» / «Quitar recorte» de la sección Imagen (spec 023 · D7): el motivo, si no se puede, va en el botón. */
function CropRow({ id, cropped }: { id: string; cropped: boolean }) {
  const doc = useEditor((s) => s.doc);
  const cropping = useEditor((s) => s.crop?.id === id);
  const problem = doc ? cropProblem(doc, id) : null;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        aria-disabled={problem || cropping ? true : undefined}
        aria-keyshortcuts="Enter"
        data-tip={problem ?? undefined}
        onClick={() => {
          if (!problem && !cropping) enterCrop(id);
        }}
        className={`inline-flex h-7 items-center gap-1.5 rounded-md bg-field px-2.5 text-[12px] text-fg transition-colors duration-150 motion-reduce:transition-none ${
          problem || cropping ? "cursor-not-allowed opacity-40" : "hover:bg-panel-hi"
        }`}
      >
        <Crop size={13} aria-hidden />
        Recortar
      </button>
      {cropped && (
        <button type="button" onClick={() => removeCrop(id)} className="rounded-sm text-[11px] text-accent-soft hover:underline">
          Quitar recorte
        </button>
      )}
    </div>
  );
}

/** Icono dentro del campo del nombre (Pen ha4WG · «Name Field»): el mismo que la capa en el árbol. */
const NAME_ICON: Record<JavNode["type"], LucideIcon> = {
  frame: Hash, group: Group, rect: Square, ellipse: Circle, text: Type, table: Table2, image: ImageIcon,
  icon: Smile, instance: Diamond, path: Spline, polygon: Pentagon, star: Star,
};

const ICON_LINK_TEXT: Record<IconSetId, string> = { lucide: "Ver iconos Lucide", material: "Ver Material Symbols", phosphor: "Ver iconos Phosphor" };

/**
 * Familia y nombre del icono (spec 033 · D11). Cambiar de familia es un lote «Cambiar familia de icono» con `iconSet`
 * y, si el nombre existe en la nueva, su canónico; si no, se conserva y aparece la pista (solo con el catálogo cargado).
 */
function IconFields({ id, node }: { id: string; node: JavNode }) {
  const set = iconSetOf(node);
  const [catalogs, setCatalogs] = useState<Partial<Record<IconSetId, IconCatalog>>>(() => ({ lucide: iconCatalogIfLoaded("lucide") ?? undefined }));
  const catalog = catalogs[set] ?? iconCatalogIfLoaded(set);
  useEffect(() => {
    if (catalog) return;
    let alive = true;
    loadIconCatalog(set).then(
      (c) => alive && setCatalogs((prev) => ({ ...prev, [set]: c })),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [set, catalog]);
  const changeSet = async (next: IconSetId) => {
    if (next === set) return;
    let target: IconCatalog | null = iconCatalogIfLoaded(next);
    try {
      target ??= await loadIconCatalog(next);
    } catch {
      target = null;
    }
    // Tras el await el nodo pudo cambiar o desaparecer: el parche sale del vigente.
    const doc = useEditor.getState().doc;
    const current = doc ? locate(doc, id)?.node : null;
    if (current?.type !== "icon") return;
    sendOps([{ op: "update", id, props: familyPatch(current.icon, next, target) }], "Cambiar familia de icono");
  };
  const hint = missingHint(node.icon, set, catalog);
  return (
    <>
      {/* Fila de Field sin <label>: un clic en el texto activaría la primera opción del radiogroup. */}
      <div className="flex min-w-0 items-center gap-1.5">
        <span aria-hidden className="min-w-4 shrink-0 text-[11px] text-muted">
          Familia
        </span>
        <div className="min-w-0 flex-1">
          <Segmented label="Familia" value={set} onChange={(v) => void changeSet(v)} options={ICON_SET_OPTIONS} />
        </div>
      </div>
      <TextInput aria-label="Nombre del icono" value={node.icon ?? ""} placeholder={iconPlaceholder(set)} onCommit={(v) => updateNode(id, { icon: v })} />
      {hint && (
        <p role="status" className="text-[11px] leading-snug text-muted">
          {hint}
        </p>
      )}
    </>
  );
}

function NodeInspector({ id, node }: { id: string; node: JavNode }) {
  const responsivePreview = useResponsive(s=>s.preview);
  const docId = useEditor(s=>s.docId);
  const doc = useEditor((s) => s.doc)!;
  const located = locate(doc, id);
  const source = located?.node;
  const commit = (props: Partial<Record<keyof NodeProps, unknown>>) => updateNode(id, props);
  const absolute = isAbsolute(doc, id);
  const insideInstance = id.includes("/");
  // Capa interna de instancia: override, o propiedad si el campo está vinculado (spec 031 · D14).
  const insideNote = useMemo(() => insideInstanceNote(doc, id), [doc, id]);
  const component = source?.type === "instance" ? locate(doc, source.ref ?? "")?.node : null;
  const isFrame = node.type === "frame";
  // Un grupo no tiene caja propia (spec 016 · D7): sin tamaño, pintura, efectos ni auto layout.
  const isGroup = node.type === "group";
  // Texto e icono se pintan con `color`: sin relleno ni borde (spec 012 · D2). Un grupo no se pinta.
  const painted = node.type !== "text" && node.type !== "icon" && !isGroup;
  // Modos efectivos del nodo (incluido su `theme`): las muestras de color resuelven `$variable` en ellos.
  const modes = useMemo(() => modesAt(doc, id), [doc, id]);
  // Vectores (spec 020 · D13): sección propia y pintura como una forma.
  const vector = isShape(node.type);
  const themable = isFrame || isGroup || source?.type === "instance";
  // U10: el recibo solo se carga si la capa está en un frame importado con recibo.
  const semanticIds = useMemo(() => [id], [id]);
  const hasReceipt = useMemo(() => !insideInstance && receiptRootOf(doc, id) !== null, [doc, id, insideInstance]);

  if (responsivePreview?.docId===docId && responsiveRoot(doc,id)?.id===responsivePreview.rootId) return <Suspense fallback={null}><ResponsiveSection id={id}/></Suspense>;
  return (
    <div className="jav-node-inspector">
      <Section
        title={nodeKindLabel(source ?? node)}
        action={isFrame && !insideInstance && (
          <button type="button" className="jav-head-toggle" aria-pressed={!!source?.reusable} aria-label="Componente reutilizable"
            data-tip={source?.reusable ? "Es un componente: se pueden crear instancias" : "Convertir en componente reutilizable"}
            onClick={() => setReusable(id, !source?.reusable)}>
            <Component size={13} aria-hidden />
          </button>
        )}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <TextInput icon={isVariantSet(source) ? Boxes : source?.reusable ? Component : NAME_ICON[source?.type ?? node.type]} aria-label="Nombre de la capa" value={node.name ?? ""} placeholder={NODE_TYPE_LABEL[node.type]} onCommit={(v) => commit({ name: v || null })} />
          </div>
          <CopyIdButton key={id} id={id} />
        </div>
        {component && (
          <div className="flex items-center gap-2 rounded-md bg-component/12 px-2 py-1.5 text-[11px] text-component">
            <Component size={12} /> Instancia de <b className="font-semibold">{component.name ?? component.id}</b>
          </div>
        )}
        {insideNote && <p className="text-[11px] leading-snug text-muted">{insideNote}</p>}
      </Section>

      {(node.table || node.chart) && <Suspense fallback={null}><DataSection id={id} /></Suspense>}
      <InstanceSection id={id} />
      {themable && <ThemeSection id={id} theme={source ? source.theme : node.theme} />}
      <SlotSection id={id} />
      <VariantsSection id={id} />
      {!insideInstance && (source?.variantSet || source?.reusable || source?.type === "instance") && <Suspense fallback={null}><InteractiveStatesSection id={id} /></Suspense>}
      <ComponentPropsSection id={id} />

      <PositionSection id={id} node={node} source={source} />

      <MaskSection id={id} node={node} />
      {source && !insideInstance && isNoteNode(source) && <NoteColorSection id={id} node={source} />}

      {node.type === "path" && <Suspense fallback={null}><PathTextSection node={node} /></Suspense>}
      {vector && <VectorSection id={id} node={node} onEditPoints={() => enterPathEdit(id)} />}

      {source && showConstraints(doc, id) && <ConstraintsSection id={id} node={source} />}

      {isFrame && !node.chart && <AutoLayoutSection id={id} node={node} />}

      {node.type === "text" && (
        <Suspense fallback={<Section title="Texto" />}>
          <TextSection id={id} node={node} modes={modes} />
        </Suspense>
      )}

      {node.type === "icon" && (
        <Section title="Icono">
          <IconFields id={id} node={node} />
          <ColorInput modes={modes} value={node.color} onCommit={(v) => commit({ color: v })} />
          <a className="self-start rounded-sm text-[11px] text-accent-soft hover:underline" href={ICON_SET_INFO[iconSetOf(node)].url} target="_blank" rel="noreferrer">
            {ICON_LINK_TEXT[iconSetOf(node)]}
          </a>
        </Section>
      )}

      {node.type === "image" && (
        <Section title="Imagen">
          <TextInput aria-label="Dirección de la imagen" value={node.src ?? ""} placeholder="https://…" onCommit={(v) => commit({ src: v })} />
          {node.crop ? (
            <p className="text-[11px] leading-snug text-muted">Con recorte, el ajuste no se aplica.</p>
          ) : (
            <Segmented
              label="Ajuste de la imagen"
              value={node.fit ?? "cover"}
              onChange={(v) => commit({ fit: v === "cover" ? null : v })}
              options={FIT_OPTIONS.map((o) => ({ value: o.value, label: o.label, title: o.tip }))}
            />
          )}
          <CropRow id={id} cropped={!!node.crop} />
        </Section>
      )}

      {/* Orden de Pen ha4WG · Estado 6: Apariencia, Relleno, Borde, Efectos y Exportar; lo que el diseño no trae, después. */}
      <AppearanceSection id={id} node={node} />
      {painted && <FillSection id={id} node={node} modes={modes} />}
      {painted && <StrokeSection id={id} node={node} modes={modes} />}
      {!isGroup && <EffectsSection id={id} node={node} modes={modes} />}
      <Suspense fallback={null}><SemanticsSection ids={semanticIds} /></Suspense>
      {source && !insideInstance && <ExportSection id={id} node={source} />}
      <PropBindingSection id={id} />

      {/* Sprint 6 · B: no va en overrides, así que solo en frames propios (no dentro de una instancia). */}
      {isFrame && !insideInstance && <LayoutGridSection id={id} grid={node.layoutGrid} readOnly={false} />}

      {isFrame && !insideInstance && (
        <Section title="Componente">
          <Switch
            label="Reutilizable"
            tip="Conviértelo en componente Jav para crear instancias"
            checked={!!source?.reusable}
            onChange={(v) => setReusable(id, v)}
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

      {source && !insideInstance && (
        <Section title="Prototipo" defaultOpen={false} summary={source.prototype?.length ? `${source.prototype.length} ${source.prototype.length === 1 ? "enlace" : "enlaces"}` : "Sin enlaces"}>
          <Suspense fallback={null}><PrototypeSection id={id} /></Suspense>
        </Section>
      )}
      {hasReceipt && <Suspense fallback={null}><ImportReceiptSection id={id} /></Suspense>}
      <Suspense fallback={null}><ResponsiveSection id={id}/></Suspense>
      {!node.chart && <Suspense fallback={null}><CodeLayerSection id={id}/></Suspense>}
    </div>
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
      className="jav-id-chip"
      data-copied={copied || undefined}
    >
      <span className="min-w-0 truncate">{copied ? "Copiado" : id}</span>
      {copied ? <Check size={11} aria-hidden className="shrink-0" /> : <Copy size={11} aria-hidden className="shrink-0" />}
    </button>
  );
}

/** Selector interno de «Código»: exportar código o el panel Dev (handoff, medidas, requisitos). */
function CodeViewSwitch({ dev, onChange }: { dev: boolean; onChange: (dev: boolean) => void }) {
  const items = [{ id: "inspector-subtab-code", label: "Código", value: false }, { id: "inspector-tab-dev", label: "Dev", value: true }] as const;
  return (
    <div role="tablist" aria-label="Vista de código" className="mx-3 mt-2 flex shrink-0 gap-0.5 rounded-lg bg-field p-0.5"
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        onChange(!dev);
        requestAnimationFrame(() => document.getElementById(dev ? "inspector-subtab-code" : "inspector-tab-dev")?.focus());
      }}>
      {items.map((item) => (
        <button key={item.id} id={item.id} type="button" role="tab" aria-selected={dev === item.value} aria-controls="inspector-code-view" tabIndex={dev === item.value ? 0 : -1}
          onClick={() => onChange(item.value)}
          className="h-7 flex-1 rounded-md text-[12px] font-medium text-muted transition-colors duration-150 hover:text-fg aria-selected:bg-panel-hi aria-selected:text-fg motion-reduce:transition-none">
          {item.label}
        </button>
      ))}
    </div>
  );
}
