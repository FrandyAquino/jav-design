import { Bot, ChartColumn, CheckCircle2, Copy, Download, LayoutPanelTop, Mail, Moon, PanelTop, Plus, Sparkles, SquareMousePointer, Store, Sun, TextCursorInput, WandSparkles, X } from "lucide-react";
import { useRef, useState } from "react";
import { ARC_SECTIONS } from "../../../../core/library/arc/manifest.ts";
import { DocumentPreview } from "../DocumentPreview.tsx";
import type { HomeKit } from "../homeCatalog.ts";
import { quantity, SAMPLES } from "./catalog.ts";
import { SystemModal } from "./SystemModal.tsx";
import modal from "./Modal.module.css";
import css from "./SystemDrawer.module.css";

const icons = {
  arc: SquareMousePointer, "arc-blocks": LayoutPanelTop, "arc-ai": Sparkles, "arc-forms": TextCursorInput,
  "arc-ai-plus": Bot, "arc-charts": ChartColumn, "arc-special": WandSparkles, "arc-pages": PanelTop, "arc-site": Store,
};
const tabs = ["Todas","Formularios","Overlays","Datos"];
const demos = [
  ["Segmented Control","Lista y tablero",1], ["Badge","5 tonos",3], ["Avatar Group","Equipo",3],
  ["Toast","4 tonos",2], ["Stepper","Progreso",1], ["Usage Meter","Con límite",3],
] as const;
function Example({ index, active }: { index: number; active: boolean }) {
  switch (index) {
    case 0: return <span className={css.segments}><span data-on={!active}>Lista</span><span data-on={active}>Tablero</span></span>;
    case 1: return <span className={css.badges}>{active ? <em>Inactivo</em> : <><em>Activo</em><em>Error</em><em>Info</em></>}</span>;
    case 2: return <span className={css.avatars}><i /><i /><i />{active && <i />}<b>{active ? "+3" : "+4"}</b></span>;
    case 3: return <span className={css.saved}><CheckCircle2 size={11} />{active ? "Enviado" : "Guardado"}</span>;
    case 4: return <span className={css.steps}><b>1</b>—<b>2</b>—<b data-on={active}>3</b></span>;
    default: return <span className={css.meter}>{active ? "9,5" : "7,2"} / 10 GB<i style={{width:active ? "95%" : "72%"}} /></span>;
  }
}

function ArcPreview() {
  const [tab,setTab] = useState(0);
  const [notify,setNotify] = useState(true);
  const [email,setEmail] = useState("ana@estudio.mx");
  const [active,setActive] = useState<number>();
  const [sample,setSample] = useState<number>();
  const dragging = useRef<number | undefined>(undefined);
  const [result,setResult] = useState("");
  return <>
    <div className={modal.tabs} role="group" aria-label="Muestras de Arc">{tabs.map((label,i) => <button key={label} aria-pressed={tab === i} onClick={() => { setTab(i); setSample(undefined); }}>{label}</button>)}</div>
    <div className={css.live} onDragOver={event => { if (dragging.current !== undefined) event.preventDefault(); }}
      onDrop={event => {
        if (dragging.current === undefined) return;
        event.preventDefault();
        event.stopPropagation();
        setSample(dragging.current);
        dragging.current = undefined;
      }}>
      {sample === undefined ? <>
      <div>Button · Badge · Input · Switch<span><Sun size={12} />Claro</span><span><Moon size={12} />Oscuro</span></div>
      <div><button onClick={() => { setEmail(""); setResult("Nuevo"); }}><Plus size={14} />Nuevo cliente</button>
        <button onClick={() => setResult(email ? "Listo" : "Sin correo")}>Exportar</button><em role="status">{result || (notify ? "Activo" : "Inactivo")}</em></div>
      <label><Mail size={16} /><input aria-label="Correo de ejemplo" placeholder="Correo electrónico" value={email} onChange={event => { setEmail(event.target.value); setResult(""); }} /></label>
      <button role="switch" aria-checked={notify} onClick={() => { setNotify(!notify); setResult(""); }}>Avisarme por correo<i /></button>
      </> : <>
        <div>{demos[sample]![0]}<button onClick={() => setSample(undefined)}>Restablecer</button></div>
        <button className={css.try} aria-label="Cambiar estado de la muestra" onClick={() => setActive(active === sample ? undefined : sample)}>
          <Example index={sample} active={active === sample} />
        </button>
      </>}
    </div>
    <section>
      <div className={modal.heading}><strong>{tab ? tabs[tab] : "Más usados"}</strong><span>Arrastra a la vista previa</span></div>
      <div className={css.examples}>{demos.map(([name,caption,group],i) => tab && tab !== group ? null :
        <button key={name} draggable onDragStart={event => { dragging.current = i; event.dataTransfer.setData("text/plain",name); }}
          onDragEnd={() => { dragging.current = undefined; }} aria-pressed={sample === i}
          onClick={() => { setSample(sample === i ? undefined : i); setActive(undefined); }}>
          <span aria-hidden><Example index={i} active={active === i} /></span>{name}<small>{caption}</small>
        </button>)}</div>
    </section>
    <section>
      <div className={modal.heading}><strong>Qué trae</strong><span>{SAMPLES.arc!.count} en total</span></div>
      <div className={css.categories}>{ARC_SECTIONS.map(({id,name,count}) => {
        const Icon = icons[id];
        return <div key={name}><Icon size={14} />{name}<b>{count}</b></div>;
      })}</div>
    </section>
  </>;
}

export default function SystemDrawer({ kit, close, disabled, copy, launchKit }: {
  kit: HomeKit; close: () => void; disabled: boolean; copy: () => void; launchKit: () => void;
}) {
  const count = SAMPLES[kit.id]?.count;
  const [preparing, setPreparing] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  async function downloadArc(button: HTMLButtonElement) {
    setPreparing(true);
    setDownloadError(false);
    try {
      // El catálogo completo solo se necesita al descargar. El archivo es independiente del documento activo.
      const { kitDocument } = await import("../../../../core/library/kits.ts");
      if (!button.isConnected) return;
      const blob = new Blob([JSON.stringify(kitDocument("arc", "Arc"))], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "Arc.jav";
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
      }
    } catch {
      setDownloadError(true);
    } finally {
      setPreparing(false);
    }
  }
  return <SystemModal kind="drawer" close={close}>
    <div className={css.drawer} onKeyDown={event => {
      if (event.key === "Enter" && event.target === event.currentTarget && !disabled && !event.repeat) launchKit();
    }} tabIndex={-1}>
      <header className={modal.header}><span>{kit.name[0]}</span><div><h2 id="system-title">{kit.name}</h2>
        <p>{kit.id === "arc" ? quantity(count!) + " · " + SAMPLES.arc!.caption : count ? "Sistema de base · " + quantity(count) : "Guía de referencia"}</p></div>
        {kit.id === "arc" && <button className={modal.button} aria-label="Descargar Arc.jav" disabled={preparing} aria-busy={preparing}
          onClick={event => void downloadArc(event.currentTarget)}><Download size={15} />{preparing ? "Preparando…" : "Descargar .jav"}</button>}
        <button className={modal.close} aria-label="Cerrar vista previa" onClick={close}><X size={16} /></button>
      </header>
      {downloadError && <p role="alert">No se pudo preparar Arc.jav. Vuelve a intentarlo.</p>}
      <div className={css.scroll}>
        {kit.id === "arc" ? <ArcPreview /> : <>
          <div className={css.frame}><DocumentPreview kitId={kit.id} /></div>
          <h3>{SAMPLES[kit.id]?.caption}</h3><p>{kit.description}</p>
          {kit.requires?.length && <p>Incluye las bases necesarias para usar este kit.</p>}
        </>}
      </div>
      <footer className={modal.footer}>
        {!!count && <button className={modal.button} disabled={disabled} onClick={copy}><Copy size={15} />Duplicar como mío</button>}
        <button className={modal.primary} disabled={disabled} onClick={launchKit}>Nuevo proyecto con {kit.name}<kbd>↵</kbd></button>
      </footer>
    </div>
  </SystemModal>;
}
