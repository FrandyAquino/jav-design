import { AppWindow, Cable, ImagePlus, MousePointer2, Palette, Plug, RotateCcw, Waves } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { motion } from "motion/react";
import { foldText } from "../../../core/model/text.ts";
import { parseNudgeInput, PREFERENCE_DEFAULTS } from "../../lib/editorPreferences.ts";
import { closeGeneralSettings, getPreferences, resetPreferences, setPreferences, subscribePreferences, systemReducesMotion } from "../../state/editorPreferences.ts";
import { openProviderSettings } from "../../state/assets.ts";
import { useEditor } from "../../state/store.ts";
import { Segmented, Switch, useDraft } from "../../ui/fields.tsx";
import { Button } from "../../ui/arc/button/button.tsx";
import { SearchField } from "../../ui/arc/search-field/search-field.tsx";
import { motionTokens } from "../../ui/arc/lib/motion-tokens.ts";
import { useReducedMotion } from "../../ui/useReducedMotion.ts";
import arcLayout from "../../ui/arc/blocks/settings-command/settings-command.module.css";
import styles from "./GeneralSettings.module.css";
import { CaptureSettings } from "../capture/CaptureSettings.tsx";
import { CAPTURE_SECTION_DESCRIPTION, CAPTURE_SECTION_TERMS, CAPTURE_SECTION_TITLE } from "../capture/captureSettingsModel.ts";
import { formatNudge, INVERT_ZOOM_LABEL, INVERT_ZOOM_NOTE, MOTION_OPTIONS, motionStatus, NUDGE_LABEL, NUDGE_NOTE, NUDGE_SHIFT_LABEL, RESET_LABEL, RESET_TIP, saveStatus, sectionInView, THEME_NOTE, THEME_OPTIONS } from "./generalSettingsModel.ts";

const RegistrySettings = lazy(() => import("../registries/RegistrySettings.tsx"));
const McpConnections = lazy(() => import("./McpConnections.tsx"));
const SECTIONS = [
  { id: "appearance", title: "Apariencia", icon: Palette, terms: "tema editor claro oscuro color" },
  { id: "motion", title: "Movimiento", icon: Waves, terms: "reducir animaciones sistema accesibilidad" },
  { id: "canvas", title: "Lienzo", icon: MousePointer2, terms: "zoom invertir direccion flechas mayus desplazamiento pasos teclado" },
  { id: "connections", title: "Conexiones", icon: Cable, terms: "registries shadcn arc pro origenes tokens proveedores imagenes openai unsplash" },
  { id: "mcp", title: "Conexiones MCP", icon: Plug, terms: "codex cli claude code t3 agentes implementar diseño frame proyecto" },
  { id: "capture", title: CAPTURE_SECTION_TITLE, icon: AppWindow, terms: CAPTURE_SECTION_TERMS },
] as const;
type SectionId = typeof SECTIONS[number]["id"];

function subscribeSystemMotion(fn: () => void): () => void {
  const q = window.matchMedia("(prefers-reduced-motion: reduce)");
  q.addEventListener("change", fn);
  return () => q.removeEventListener("change", fn);
}

function Group({ id, title, description, hidden, children }: { id: SectionId; title: string; description: string; hidden: boolean; children: ReactNode }) {
  return <section id={`general-settings-${id}`} data-settings-section={id} aria-labelledby={`general-settings-${id}-title`} hidden={hidden} tabIndex={-1} className={`${arcLayout.section} ${styles.section}`}>
    <header className={arcLayout.sectionHead}><h3 id={`general-settings-${id}-title`}>{title}</h3><p>{description}</p></header>
    <div className={styles.rows}>{children}</div>
  </section>;
}

function NudgeInput({ id, label, value, onCommit }: { id: string; label: string; value: number; onCommit: (n: number) => void }) {
  const draft = useDraft(formatNudge(value), (raw) => { const n = parseNudgeInput(raw); if (n === null) return false; onCommit(n); });
  return <div className={styles.nudge}>
    <label htmlFor={id}>{label}</label>
    <div><input id={id} name={id} inputMode="decimal" autoComplete="off" spellCheck={false} aria-describedby="general-settings-nudge-note" {...draft} /><span aria-hidden>px</span></div>
  </div>;
}

/** Estructura y navegación de Arc Pro settings-command, sin schema demo ni guardado simulado. */
export function GeneralSettingsBody() {
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<SectionId>("appearance");
  const [registriesOpen, setRegistriesOpen] = useState(false);
  const { prefs, saved } = useSyncExternalStore(subscribePreferences, getPreferences);
  const connected = useEditor(s => s.connected);
  const systemReduces = useSyncExternalStore(subscribeSystemMotion, systemReducesMotion);
  const reduced = useReducedMotion();
  const navId = useId();
  const scroll = useRef<HTMLDivElement>(null);
  const status = saveStatus(saved);
  const isDefault = (Object.keys(PREFERENCE_DEFAULTS) as (keyof typeof PREFERENCE_DEFAULTS)[]).every(k => prefs[k] === PREFERENCE_DEFAULTS[k]);
  const term = foldText(query.trim());
  const shown = new Set(SECTIONS.filter(section => !term || foldText(`${section.title} ${section.terms}`).includes(term)).map(section => section.id));
  // Sección pedida desde la navegación: se respeta hasta que acaba ese scroll o la persona toca el área (al final del
  // scroll, «Conexiones» no llega al tercio superior y el cálculo marcaría la última).
  const pinned = useRef<SectionId | null>(null);
  useEffect(() => {
    const root = scroll.current;
    if (!root) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      if (pinned.current) return;
      const top = root.getBoundingClientRect().top;
      const heads = [...root.querySelectorAll<HTMLElement>("[data-settings-section]:not([hidden])")].flatMap(section => {
        const id = SECTIONS.find(s => s.id === section.dataset.settingsSection)?.id;
        const head = section.querySelector("header") ?? section;
        return id ? [{ id, top: head.getBoundingClientRect().top - top }] : [];
      });
      const id = sectionInView(heads, { height: root.clientHeight, scrollTop: root.scrollTop, scrollHeight: root.scrollHeight });
      if (id) setCurrent(id);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(measure); };
    const onScrollEnd = () => { pinned.current = null; };
    const release = () => { pinned.current = null; };
    root.addEventListener("scroll", onScroll, { passive: true });
    root.addEventListener("scrollend", onScrollEnd);
    root.addEventListener("wheel", release, { passive: true });
    root.addEventListener("pointerdown", release);
    root.addEventListener("keydown", release);
    measure();
    return () => {
      if (frame) cancelAnimationFrame(frame);
      root.removeEventListener("scroll", onScroll);
      root.removeEventListener("scrollend", onScrollEnd);
      root.removeEventListener("wheel", release);
      root.removeEventListener("pointerdown", release);
      root.removeEventListener("keydown", release);
    };
  }, [query]);
  const goTo = (id: SectionId) => {
    setQuery(""); setCurrent(id); pinned.current = id;
    requestAnimationFrame(() => document.getElementById(`general-settings-${id}`)?.scrollIntoView({ block: "start", behavior: reduced ? "instant" : "smooth" }));
  };
  return <>
    <div className={styles.frame}>
      <aside className={`${arcLayout.nav} ${styles.nav}`}>
        <div className={styles.search}><SearchField label="Buscar ajustes" aria-label="Buscar ajustes" placeholder="Buscar ajustes…" value={query} onValueChange={setQuery} /></div>
        <nav aria-label="Secciones de ajustes"><ul>{SECTIONS.map(section => <li key={section.id}>
          <button type="button" className={arcLayout.navItem} aria-current={current === section.id && !term ? "location" : undefined} aria-controls={`general-settings-${section.id}`} onClick={() => goTo(section.id)}>
            {current === section.id && !term && <motion.span className={arcLayout.navHighlight} layoutId={`settings-nav-${navId}`} transition={reduced ? { duration: 0 } : motionTokens.spring.morph} aria-hidden />}
            <section.icon size={15} aria-hidden /><span className={arcLayout.navLabel}>{section.title}</span>
          </button>
        </li>)}</ul></nav>
      </aside>
      <div ref={scroll} className={`${arcLayout.scroller} ${styles.scroller}`}>
        <Group id="appearance" title="Apariencia" description="El espacio de trabajo, a tu manera." hidden={!shown.has("appearance")}>
          <div className={styles.row}><div><h4>Tema del editor</h4><p id="general-settings-theme-note">{THEME_NOTE}</p></div><div data-jav-setting="theme"><Segmented label="Tema del editor" value={prefs.theme} options={THEME_OPTIONS} onChange={theme => setPreferences({ theme })} /></div></div>
        </Group>
        <Group id="motion" title="Movimiento" description="Feedback claro, con la intensidad que prefieras." hidden={!shown.has("motion")}>
          <div className={styles.row}><div><h4>Reducir animaciones</h4><p aria-live="polite">{motionStatus(prefs.motion, systemReduces)}</p></div><div data-jav-setting="motion"><Segmented label="Reducir animaciones" value={prefs.motion} options={MOTION_OPTIONS} onChange={motion => setPreferences({ motion })} /></div></div>
        </Group>
        <Group id="canvas" title="Lienzo" description="Navegación y precisión al editar." hidden={!shown.has("canvas")}>
          <div className={styles.row} data-jav-setting="invertZoom"><div><h4>Dirección del zoom</h4><p>{INVERT_ZOOM_NOTE}</p></div><Switch label={INVERT_ZOOM_LABEL} checked={prefs.invertZoom} onChange={invertZoom => setPreferences({ invertZoom })} /></div>
          <div className={styles.row} data-jav-setting="nudge"><div><h4>Desplazamiento con teclado</h4><p id="general-settings-nudge-note">{NUDGE_NOTE}</p></div><div className={styles.nudgeGrid}><NudgeInput id="general-settings-nudge" label={NUDGE_LABEL} value={prefs.nudge} onCommit={nudge => setPreferences({ nudge })} /><NudgeInput id="general-settings-nudge-shift" label={NUDGE_SHIFT_LABEL} value={prefs.nudgeShift} onCommit={nudgeShift => setPreferences({ nudgeShift })} /></div></div>
        </Group>
        <Group id="connections" title="Conexiones" description="Fuentes de componentes y proveedores de imágenes." hidden={!shown.has("connections")}>
          <div className={styles.row}><div><h4>Proveedores de imágenes</h4><p>Claves privadas y generador local.</p></div><Button size="sm" variant="secondary" disabled={!connected} onClick={() => { closeGeneralSettings(); requestAnimationFrame(() => openProviderSettings(document.querySelector<HTMLElement>("[data-jav-settings-trigger]"))); }}><ImagePlus size={14} aria-hidden />Configurar proveedores</Button></div>
          <div className={styles.row}><div><h4>Registries de componentes</h4><p>Arc UI, shadcn y otros orígenes autorizados.</p></div><Button size="sm" variant="secondary" aria-expanded={registriesOpen} aria-controls="general-settings-registry-content" onClick={() => setRegistriesOpen(value => !value)}>Orígenes y tokens privados…</Button></div>
          <div id="general-settings-registry-content" hidden={!registriesOpen}>{registriesOpen && <Suspense fallback={<p role="status" className={styles.note}>Cargando orígenes…</p>}><RegistrySettings /></Suspense>}</div>
        </Group>
        <Group id="mcp" title="Conexiones MCP" description="Comparte el diseño y su código con un cliente externo. El acceso es de lectura y requiere que Jav Design esté abierto." hidden={!shown.has("mcp")}>
          <Suspense fallback={<p role="status" className={styles.note}>Cargando conexiones…</p>}><McpConnections connected={connected} /></Suspense>
        </Group>
        <Group id="capture" title={CAPTURE_SECTION_TITLE} description={CAPTURE_SECTION_DESCRIPTION} hidden={!shown.has("capture")}>
          <CaptureSettings />
        </Group>
        {!shown.size && <p role="status" className={styles.empty}>No hay ajustes que coincidan con «{query.trim()}». Prueba con tema, zoom o conexiones.</p>}
      </div>
    </div>
    <footer className={styles.footer}>
      <p role="status" data-jav-settings-status={status.warn ? "unsaved" : "saved"} className={status.warn ? styles.warning : styles.note}>{status.text}</p>
      <Button size="sm" variant="ghost" type="button" data-tip={isDefault ? "Ya están los valores predeterminados" : RESET_TIP} aria-disabled={isDefault ? "true" : undefined} onClick={() => !isDefault && resetPreferences()}><RotateCcw size={13} aria-hidden />{RESET_LABEL}</Button>
    </footer>
  </>;
}
