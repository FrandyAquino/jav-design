import { X } from "lucide-react";
import { useEffect, useRef } from "react";
import { maskKeys } from "../state/maskActions.ts";
import { useEditor } from "../state/store.ts";
import { formatShortcut, isMac } from "../ui/tooltipModel.ts";

/** Atajo en formato `aria-keyshortcuts` (se pinta con símbolos según el sistema) o un gesto escrito tal cual. */
type Keys = { aria: string } | { text: string };

const GROUPS: { title: string; items: [string, Keys[]][] }[] = [
  {
    title: "Herramientas",
    items: [
      ["Seleccionar", [{ aria: "V" }]],
      ["Frame, rectángulo, elipse, texto", [{ aria: "F" }, { aria: "R" }, { aria: "O" }, { aria: "T" }]],
      ["Pluma", [{ aria: "P" }]],
      ["Nota adhesiva (clic coloca, arrastrar dibuja)", [{ aria: "N" }]],
      ["Línea · flecha", [{ aria: "L" }, { aria: "Shift+L" }]],
      ["Escala", [{ aria: "K" }]],
      ["Interactuar (probar scroll y enlaces)", [{ aria: "I" }]],
      ["Mover lienzo", [{ aria: "H" }, { text: "Espacio" }]],
      [`Zoom: clic acerca, ${isMac() ? "⌥" : "Alt"} clic aleja, arrastrar encuadra`, [{ aria: "Z" }]],
    ],
  },
  {
    title: "Selección",
    items: [
      ["Seleccionar todo", [{ aria: "Meta+A" }]],
      ["Seleccionar lo más profundo", [{ text: `${isMac() ? "⌘" : "Ctrl"} clic` }]],
      ["Recuadro dentro de un frame", [{ text: `${isMac() ? "⌘" : "Ctrl"} + arrastrar` }]],
      ["Seleccionar similares", [{ aria: "Alt+Meta+A" }]],
      ["Selección múltiple", [{ text: "Arrastrar sobre el vacío" }, { text: "⇧ clic" }]],
      ["Entrar en el grupo · contenedor", [{ aria: "Enter" }, { aria: "Escape" }]],
      ["Menú de acciones", [{ text: "Clic derecho" }, { aria: "Shift+F10" }]],
    ],
  },
  {
    title: "Edición",
    items: [
      ["Copiar, cortar, pegar", [{ aria: "Meta+C" }, { aria: "Meta+X" }, { aria: "Meta+V" }]],
      ["Copiar como HTML", [{ aria: "Alt+Meta+C" }]],
      ["Duplicar", [{ aria: "Meta+D" }]],
      ["Borrar", [{ aria: "Backspace" }]],
      ["Renombrar capa", [{ aria: "F2" }]],
      ["Editar texto", [{ text: "Doble clic" }]],
      ["Editar puntos", [{ aria: "Enter" }]],
      ["Recortar imagen", [{ aria: "Enter" }, { text: "Doble clic" }]],
      ["Convertir en trazado", [{ aria: "Meta+E" }]],
      ["Usar como máscara · quitar máscara", [{ aria: maskKeys() }]],
      ["Unir · restar · intersecar · excluir", [{ aria: "Alt+Shift+U" }, { aria: "Alt+Shift+S" }, { aria: "Alt+Shift+I" }, { aria: "Alt+Shift+X" }]],
      ["Mover selección · paso mayor (configurable en Ajustes)", [{ text: "Flechas" }, { text: "⇧ Flechas" }]],
      ["Redimensionar con proporción · desde el centro", [{ text: "⇧ al arrastrar un tirador" }, { text: `${isMac() ? "⌥" : "Alt"} al arrastrar un tirador` }]],
      ["Sin imanes, guías ni espaciado al arrastrar", [{ text: `${isMac() ? "⌘" : "Ctrl"} al arrastrar` }]],
      ["Medir distancias a la capa bajo el cursor", [{ text: `Mantener ${isMac() ? "⌥" : "Alt"}` }]],
      ["Rotar en pasos de 15°", [{ text: "⇧ al arrastrar la esquina" }]],
      ["Deshacer · rehacer", [{ aria: "Meta+Z" }, { aria: "Shift+Meta+Z" }]],
    ],
  },
  {
    title: "Editar trazado",
    items: [
      ["Mover puntos · Pluma", [{ aria: "V" }, { aria: "P" }]],
      ["Curva ↔ esquina", [{ text: "Doble clic" }]],
      ["Insertar punto", [{ text: "Clic en un tramo" }]],
      ["Cortar tramo", [{ text: `${isMac() ? "⌥" : "Alt"} clic` }]],
      ["Romper simetría del manejador", [{ text: `${isMac() ? "⌥" : "Alt"} al arrastrar` }]],
      ["Salir", [{ aria: "Enter" }, { aria: "Escape" }]],
    ],
  },
  {
    title: "Recortar",
    items: [
      ["Mover la imagen", [{ text: "Arrastrar dentro" }, { text: "Flechas" }]],
      ["Mantener proporción", [{ text: "⇧ al arrastrar un tirador" }]],
      ["Desde el centro", [{ text: `${isMac() ? "⌥" : "Alt"} al arrastrar un tirador` }]],
      ["Aplicar", [{ aria: "Enter" }]],
      ["Cancelar", [{ aria: "Escape" }]],
    ],
  },
  {
    title: "Organizar",
    items: [
      ["Agrupar · desagrupar", [{ aria: "Meta+G" }, { aria: "Shift+Meta+G" }]],
      ["Envolver en frame", [{ aria: "Alt+Meta+G" }]],
      ["Auto layout", [{ aria: "Shift+A" }]],
      ["Voltear en horizontal · vertical", [{ aria: "Shift+H" }, { aria: "Shift+V" }]],
      ["Subir · bajar una capa", [{ aria: "Meta+]" }, { aria: "Meta+[" }]],
      ["Traer al frente · enviar al fondo", [{ aria: "Alt+Meta+]" }, { aria: "Alt+Meta+[" }]],
      ["Ocultar · bloquear", [{ aria: "Shift+Meta+H" }, { aria: "Shift+Meta+L" }]],
    ],
  },
  {
    title: "Componentes",
    items: [
      ["Crear componente", [{ aria: "Alt+Meta+K" }]],
      ["Desvincular instancia", [{ aria: "Alt+Meta+B" }]],
    ],
  },
  {
    title: "Agente",
    items: [
      ["Enviar · nueva línea", [{ aria: "Enter" }, { aria: "Shift+Enter" }]],
      ["Skills (al principio del mensaje)", [{ text: "/" }]],
      ["Poner en cola con el agente trabajando", [{ aria: "Enter" }]],
      ["Interrumpir y enviar ya", [{ aria: "Meta+Enter" }]],
    ],
  },
  {
    title: "Vista",
    items: [
      ["Zoom", [{ text: `${isMac() ? "⌘" : "Ctrl"} + rueda` }, { aria: "Meta+Plus" }, { aria: "Meta+Minus" }]],
      ["Ajustar a pantalla · a la selección", [{ aria: "Shift+1" }, { aria: "Shift+2" }]],
      ["Desplazar un frame sin salir de diseño", [{ text: `${isMac() ? "⌥" : "Alt"} + rueda` }]],
      ["Reglas y guías (arrastra desde una regla)", [{ aria: "Shift+R" }]],
      ["Ajuste a píxeles", [{ aria: "Meta+'" }]],
      ["Página anterior · siguiente", [{ text: "RePág" }, { text: "AvPág" }]],
      ["Mostrar u ocultar paneles", [{ aria: "Meta+\\" }]],
      ["Presentar · con vista del presentador", [{ aria: "Meta+Enter" }, { aria: "Meta+Alt+Enter" }]],
      ["Modo pizarra · salir (botón de la barra o la paleta)", [{ text: "Botón «Pizarra»" }, { text: `${isMac() ? "⌘" : "Ctrl"}K › Modo pizarra` }]],
      ["Buscar acciones (paleta de comandos)", [{ aria: "Meta+K" }]],
      ["Atajos de teclado", [{ text: "?" }]],
    ],
  },
  {
    title: "Dentro de la presentación",
    items: [
      ["Siguiente · anterior", [{ text: "→ ↓ Espacio" }, { text: "← ↑ ⇧Espacio" }]],
      ["Primera · última diapositiva", [{ text: "Inicio" }, { text: "Fin" }]],
      ["Ir a la diapositiva N", [{ text: "N + ↵" }]],
      ["Láser · dibujar · foco", [{ text: "L" }, { text: "D" }, { text: "S" }]],
      ["Borrar dibujos de esta diapositiva", [{ text: "E" }]],
      ["Acercar · alejar · encajar", [{ text: "+" }, { text: "-" }, { text: "Z" }]],
      ["Zoom al puntero", [{ text: `${isMac() ? "⌘" : "Ctrl"} + rueda` }]],
      ["Diapositivas ⇄ tour", [{ text: "T" }]],
      ["Vista del presentador ⇄ esta ventana", [{ text: "V" }]],
      ["Pausar o reanudar el temporizador", [{ text: "P" }]],
      ["Pantalla completa de esta ventana", [{ text: "F" }]],
      ["Terminar", [{ text: "Esc" }]],
    ],
  },
];

/** Diálogo con todos los atajos, agrupados. Se abre con «?» o desde el botón de ayuda de la barra superior. */
export function ShortcutsDialog() {
  const open = useEditor((s) => s.shortcutsOpen);
  const close = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    close.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "?") return;
      e.preventDefault();
      e.stopPropagation();
      hide();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  const hide = () => {
    useEditor.setState({ shortcutsOpen: false });
    opener.current?.focus();
  };

  if (!open) return null;
  const mac = isMac();
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4 animate-fade-in motion-reduce:animate-none" onPointerDown={(e) => e.target === e.currentTarget && hide()}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="flex max-h-[min(640px,calc(100dvh-32px))] w-[min(720px,100%)] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl shadow-black/50 animate-pop-in motion-reduce:animate-none"
        onKeyDown={(e) => {
          // Foco atrapado entre Cerrar y la lista (enfocable para desplazarla con el teclado).
          if (e.key !== "Tab") return;
          e.preventDefault();
          (document.activeElement === close.current ? body.current : close.current)?.focus();
        }}
      >
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-line px-4">
          <h2 id="shortcuts-title" className="text-[13px] font-semibold text-fg">
            Atajos de teclado
          </h2>
          <button
            ref={close}
            type="button"
            aria-label="Cerrar"
            aria-keyshortcuts="Escape"
            onClick={hide}
            className="grid size-7 place-items-center rounded-md text-muted transition-colors duration-150 hover:bg-field hover:text-fg motion-reduce:transition-none"
          >
            <X size={14} aria-hidden />
          </button>
        </header>
        <div
          ref={body}
          tabIndex={0}
          aria-label="Lista de atajos"
          className="grid min-h-0 gap-x-8 gap-y-5 overflow-y-auto p-4 outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent sm:grid-cols-2"
        >
          {GROUPS.map((g) => (
            <section key={g.title} className="min-w-0">
              <h3 className="mb-1.5 text-[11px] font-medium text-muted">{g.title}</h3>
              <dl className="flex flex-col">
                {g.items.map(([label, keys]) => (
                  <div key={label} className="flex min-h-7 items-center justify-between gap-3 border-b border-line/60 py-1 last:border-b-0">
                    <dt className="min-w-0 text-[12px] text-fg">{label}</dt>
                    <dd className="flex shrink-0 flex-wrap justify-end gap-1">
                      {keys.map((k, i) => (
                        <kbd key={i} className="rounded border border-line bg-field px-1.5 py-0.5 font-sans text-[11px] whitespace-nowrap text-muted-hi">
                          {"aria" in k ? formatShortcut(k.aria, mac) : k.text}
                        </kbd>
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
