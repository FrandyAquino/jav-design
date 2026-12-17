import { BookOpen, Bot, ChartColumn, Check, ChevronDown, LayoutPanelTop, PanelTop, Sparkles, Store, TextCursorInput, WandSparkles, type LucideIcon } from "lucide-react";
import { memo } from "react";
import css from "./Specimens.module.css";

const ICONS: Record<string, LucideIcon> = {
  "arc-blocks": LayoutPanelTop, "arc-ai": Sparkles, "arc-forms": TextCursorInput, "arc-ai-plus": Bot,
  "arc-charts": ChartColumn, "arc-special": WandSparkles, "arc-pages": PanelTop, "arc-site": Store,
};

export const Specimen = memo(function Specimen({ id }: { id: string }) {
  const Icon = ICONS[id] ?? BookOpen;
  return <span className={css.sample} aria-hidden data-specimen={id}>
    {id === "jav" ? <>
      <span><b>Crear informe</b><em>Nuevo</em></span>
      <span className={css.sales}><span>Ingresos<small>48,2 K <i>+12 %</i></small></span><span><strong>Ventas</strong>Esta semana</span></span>
    </> : id === "shadcn" ? <>
      <span><b>Continuar</b><b>Cancelar</b><em>Beta</em></span>
      <span className={css.email}>m@ejemplo.com</span>
      <span className={css.consent}><Check size={14} />Recordarme<i /></span>
    </> : id === "arc" ? <>
      <span className={css.period}><b>Día</b><b>Semana</b><b>Mes</b><b>Exportar<ChevronDown size={14} /></b></span>
      <span className={css.people}><span>Ana Ruiz<em>Activo</em></span><span>Leo Paz<em>Pendiente</em></span></span>
    </> : id === "folio" ? <span><b>Suscribirse</b><em>Ensayo</em></span>
      : id === "pulso" ? <span><b>● Desplegado</b><em>⌘K</em></span>
      : id === "brote" ? <span><b>Hecho</b><em>Agua 2/8</em></span>
      : <span className={css.tile}><Icon size={22} /><em>{id.startsWith("arc-") ? "Usa Arc" : id === "referencias" ? "Guía" : "Kit"}</em></span>}
  </span>;
});
