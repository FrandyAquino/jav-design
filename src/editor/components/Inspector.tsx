import {
  AlignHorizontalSpaceAround,
  ArrowDown,
  ArrowRight,
  Bot,
  Component,
  Copy,
  Minus,
  Plus,
  Square,
  Trash2,
} from "lucide-react";
import { useMemo, useState } from "react";
import { findResolved } from "../../core/resolve.ts";
import { defaultSize } from "../../core/style.ts";
import { locate } from "../../core/tree.ts";
import type { JavNode, NodeProps, NumValue, Variable } from "../../core/types.ts";
import { isAbsolute } from "../lib/doc.ts";
import { nodeEl } from "../lib/dom.ts";
import { importKit, sendOps, setVariables, updateNode } from "../lib/net.ts";
import { useEditor, type InspectorTab } from "../lib/store.ts";
import { ColorInput, Grid, NumberInput, Section, Segmented, SelectInput, SizeInput, TextArea, TextInput } from "./fields.tsx";

export function Inspector() {
  const tab = useEditor((s) => s.tab);
  const setTab = useEditor((s) => s.setTab);
  const tabs: { id: InspectorTab; label: string }[] = [
    { id: "design", label: "Diseño" },
    { id: "variables", label: "Variables" },
    { id: "agent", label: "Agente" },
  ];
  return (
    <aside className="flex w-[268px] shrink-0 flex-col border-l border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors ${tab === t.id ? "bg-panel-hi text-fg" : "text-muted hover:text-fg"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "design" && <DesignTab />}
        {tab === "variables" && <VariablesTab />}
        {tab === "agent" && <AgentTab />}
      </div>
    </aside>
  );
}

// ── Diseño ────────────────────────────────────────────────────────────

const TYPE_LABEL: Record<string, string> = {
  frame: "Frame",
  rect: "Rectángulo",
  ellipse: "Elipse",
  text: "Texto",
  image: "Imagen",
  icon: "Icono",
  instance: "Instancia",
};

function DesignTab() {
  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  if (!doc) return null;
  if (selection.length === 0) return <DocumentInfo />;
  if (selection.length > 1) {
    return (
      <Section title={`${selection.length} capas seleccionadas`}>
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
        title={TYPE_LABEL[source?.type ?? node.type] ?? node.type}
        action={
          <button title="Copiar id" className="flex items-center gap-1 font-mono text-[10px] text-muted hover:text-fg" onClick={() => navigator.clipboard?.writeText(id)}>
            {id} <Copy size={10} />
          </button>
        }
      >
        <TextInput value={node.name ?? ""} placeholder={TYPE_LABEL[node.type]} onCommit={(v) => commit({ name: v || null })} />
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
            value={layout}
            onChange={(v) => commit({ layout: v === "none" ? null : v })}
            options={[
              { value: "none", label: <Square size={13} />, title: "Libre" },
              { value: "horizontal", label: <ArrowRight size={13} />, title: "Horizontal" },
              { value: "vertical", label: <ArrowDown size={13} />, title: "Vertical" },
            ]}
          />
          {layout !== "none" && (
            <>
              <Grid>
                <NumberInput label="↔" value={node.gap} placeholder="Gap" onCommit={(v) => commit({ gap: v })} />
                <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />
              </Grid>
              <Grid>
                <SelectInput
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
              <Toggle label="Envolver (wrap)" checked={!!node.wrap} onChange={(v) => commit({ wrap: v || null })} />
            </>
          )}
          {layout === "none" && <PaddingInput value={node.padding} onCommit={(v) => commit({ padding: v })} />}
          <Toggle label="Recortar contenido" checked={!!node.clip} onChange={(v) => commit({ clip: v || null })} />
        </Section>
      )}

      {node.type === "text" && (
        <Section title="Texto">
          <TextArea value={node.text ?? ""} onCommit={(v) => commit({ text: v })} />
          <Grid>
            <NumberInput label="T" value={node.fontSize ?? 16} onCommit={(v) => commit({ fontSize: v })} />
            <SelectInput
              value={String(node.fontWeight ?? 400)}
              onChange={(v) => commit({ fontWeight: Number(v) })}
              options={["300", "400", "500", "600", "700", "800"].map((w) => ({ value: w, label: `Peso ${w}` }))}
            />
            <NumberInput label="LH" value={node.lineHeight ?? 1.4} onCommit={(v) => typeof v === "number" && commit({ lineHeight: v })} />
            <NumberInput label="LS" value={node.letterSpacing ?? 0} onCommit={(v) => typeof v === "number" && commit({ letterSpacing: v || null })} />
          </Grid>
          <Segmented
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
          <a className="text-[11px] text-accent hover:underline" href="https://lucide.dev/icons" target="_blank" rel="noreferrer">
            Ver iconos Lucide
          </a>
        </Section>
      )}

      {node.type === "image" && (
        <Section title="Imagen">
          <TextInput value={node.src ?? ""} placeholder="https://…" onCommit={(v) => commit({ src: v })} />
          <Segmented value={node.fit ?? "cover"} onChange={(v) => commit({ fit: v })} options={[{ value: "cover", label: "Cubrir" }, { value: "contain", label: "Contener" }]} />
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
              <NumberInput label="W" value={node.stroke.width} onCommit={(v) => v !== null && commit({ stroke: { ...node.stroke!, width: v } })} />
            </>
          )}
        </Section>
      )}

      <Section
        title="Efectos"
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
        <Grid>
          {node.type !== "text" && node.type !== "icon" && node.type !== "ellipse" && (
            <NumberInput label="R" value={Array.isArray(node.radius) ? node.radius[0] : node.radius} placeholder="Radio" onCommit={(v) => commit({ radius: v })} />
          )}
          <NumberInput
            label="%"
            value={Math.round((node.opacity ?? 1) * 100)}
            onCommit={(v) => typeof v === "number" && commit({ opacity: v >= 100 ? null : Math.max(0, v) / 100 })}
          />
        </Grid>
        {node.shadow && (
          <>
            <Grid>
              <NumberInput label="Y" value={node.shadow.y} onCommit={(v) => typeof v === "number" && commit({ shadow: { ...node.shadow!, y: v } })} />
              <NumberInput label="B" value={node.shadow.blur} onCommit={(v) => typeof v === "number" && commit({ shadow: { ...node.shadow!, blur: Math.max(0, v) } })} />
            </Grid>
            <ColorInput value={node.shadow.color} allowEmpty={false} onCommit={(v) => commit({ shadow: { ...node.shadow!, color: v } })} />
          </>
        )}
      </Section>

      {isFrame && !insideInstance && (
        <Section title="Componente">
          <Toggle label="Reutilizable (componente Jav)" checked={!!source?.reusable} onChange={(v) => commit({ reusable: v || null })} />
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
    <label className="flex min-w-0 items-center gap-1.5" title="Padding: 16 · 12 24 · 8 16 8 16">
      <span className="w-4 shrink-0 text-[10px] text-muted">
        <AlignHorizontalSpaceAround size={11} />
      </span>
      <TextInput
        value={text}
        placeholder="Padding"
        onCommit={(raw) => {
          const parts = raw.trim().split(/[\s,]+/).filter(Boolean).map((p): NumValue => (p.startsWith("$") ? p : Number.parseFloat(p)));
          if (parts.length === 0) return onCommit(null);
          if (parts.some((p) => typeof p === "number" && !Number.isFinite(p))) return;
          if (parts.length === 1) onCommit(parts[0]);
          else if (parts.length === 2) onCommit([parts[0], parts[1]]);
          else if (parts.length === 4) onCommit([parts[0], parts[1], parts[2], parts[3]]);
        }}
      />
    </label>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-center justify-between text-[12px] text-muted hover:text-fg">
      {label}
      <input type="checkbox" className="accent-[var(--color-accent)]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

function IconButton({ title, onClick, children }: { title: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button title={title} onClick={onClick} className="grid size-5 place-items-center rounded text-muted hover:bg-panel-hi hover:text-fg">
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
];

function DocumentInfo() {
  const doc = useEditor((s) => s.doc)!;
  const stats = useMemo(() => {
    let nodes = 0;
    let comps = 0;
    const visit = (ns: JavNode[]) => ns.forEach((n) => (nodes++, n.reusable && comps++, n.children && visit(n.children)));
    visit(doc.children);
    return { nodes, comps };
  }, [doc]);
  return (
    <div>
      <Section title={doc.name}>
        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat value={doc.children.length} label="Pantallas" />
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
              onClick={() => importKit(k.id)}
              className="flex items-center gap-2.5 rounded-md bg-field px-2.5 py-2 text-left enabled:hover:bg-panel-hi disabled:opacity-50"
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
      <div className="text-[10px] text-muted">{label}</div>
    </div>
  );
}

// ── Variables ─────────────────────────────────────────────────────────

function VariablesTab() {
  const doc = useEditor((s) => s.doc);
  const [name, setName] = useState("");
  const [type, setType] = useState<Variable["type"]>("color");
  if (!doc) return null;
  const entries = Object.entries(doc.variables).sort(([a], [b]) => a.localeCompare(b));
  const add = () => {
    const clean = name.trim();
    if (!/^[\w.-]+$/.test(clean)) return;
    setVariables({ [clean]: { type, value: type === "color" ? "#5B4BFF" : type === "number" ? 0 : "" } });
    setName("");
  };
  return (
    <div>
      <Section title="Nueva variable">
        <div className="flex gap-1.5">
          <input
            className="h-7 min-w-0 flex-1 rounded-md bg-field px-2 font-mono text-[11px] text-fg outline-none focus:ring-1 focus:ring-accent"
            placeholder="jav.nombre"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()}
          />
          <select className="h-7 rounded-md bg-field px-1 text-[11px] text-muted" value={type} onChange={(e) => setType(e.target.value as Variable["type"])}>
            <option value="color">Color</option>
            <option value="number">Número</option>
            <option value="string">Texto</option>
          </select>
          <button className="grid size-7 place-items-center rounded-md bg-accent text-white" onClick={add} title="Añadir">
            <Plus size={13} />
          </button>
        </div>
      </Section>
      <div className="px-2 py-2">
        {entries.map(([key, v]) => (
          <div key={key} className="group flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-field">
            <div className="min-w-0 flex-1">
              <div className="truncate font-mono text-[11px] text-fg">${key}</div>
              {v.description && <div className="truncate text-[10px] text-muted">{v.description}</div>}
            </div>
            <div className="w-[118px] shrink-0">
              {v.type === "color" ? (
                <ColorInput value={String(v.value)} allowEmpty={false} onCommit={(value) => value && !value.startsWith("$") && setVariables({ [key]: { ...v, value } })} />
              ) : (
                <TextInput
                  value={String(v.value)}
                  onCommit={(raw) => setVariables({ [key]: { ...v, value: v.type === "number" ? Number.parseFloat(raw) || 0 : raw } })}
                />
              )}
            </div>
            <button className="invisible text-muted group-hover:visible hover:text-danger" title="Borrar" onClick={() => setVariables({ [key]: null })}>
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Agente ────────────────────────────────────────────────────────────

const MCP_COMMAND = "claude mcp add jav-design -s user -- ~/jav-design/node_modules/.bin/tsx ~/jav-design/src/server/mcp.ts";

function AgentTab() {
  const activity = useEditor((s) => s.activity);
  const setSelection = useEditor((s) => s.setSelection);
  const entries = [...activity].reverse();
  return (
    <div>
      <Section title="Jav Agent">
        <div className="flex items-start gap-2.5 rounded-lg bg-agent/10 p-2.5">
          <div className="grid size-7 shrink-0 place-items-center rounded-md bg-agent text-white">
            <Bot size={15} />
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Tus agentes (Claude Code, Codex, Cursor…) diseñan aquí vía MCP. Pídele por ejemplo: <span className="text-fg">“Diseña en Jav Design una pantalla de login móvil con el estilo Jav”.</span>
          </p>
        </div>
        <details className="text-[11px] text-muted">
          <summary className="cursor-pointer hover:text-fg">Conectar otro agente</summary>
          <code className="mt-2 block rounded-md bg-field p-2 font-mono text-[10px] leading-relaxed break-all text-fg">{MCP_COMMAND}</code>
        </details>
      </Section>
      <Section title="Actividad">
        {entries.length === 0 && <p className="text-[11px] text-muted">Todavía no hay cambios en esta sesión.</p>}
        {entries.map((a) => (
          <button
            key={a.id}
            className="flex w-full items-start gap-2 rounded-md px-1.5 py-1.5 text-left hover:bg-field"
            onClick={() => a.nodeIds.length && setSelection(a.nodeIds.filter((id) => !!document.querySelector(`[data-jav-id="${CSS.escape(id)}"]`)).slice(0, 20))}
          >
            <span className={`mt-1 size-1.5 shrink-0 rounded-full ${a.agent === "Tú" ? "bg-muted" : "bg-agent"}`} />
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] text-fg">
                <b className="font-semibold">{a.agent}</b> · {a.summary}
              </span>
              <span className="text-[10px] text-muted">{new Date(a.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            </span>
          </button>
        ))}
      </Section>
    </div>
  );
}
