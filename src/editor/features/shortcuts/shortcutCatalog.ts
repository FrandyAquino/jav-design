import type { KeyPlatform } from "../../../core/keyboard/types.ts";
import { backKeys, frontKeys } from "../../lib/arrangeKeys.ts";
import { keyPlatform } from "../../lib/keyboardScope.ts";
import { maskKeys } from "../../state/maskActions.ts";

/** Las combinaciones usan los mismos identificadores ARIA que la barra de herramientas.
 * Un gesto solo ilumina sus teclas físicas, nunca letras tomadas del texto descriptivo. */
type Binding = string | { text: string; keys: string[] };
type Action = [label: string, bindings: Binding[], detail?: string];
interface Section { title: string; items: Action[]; more?: Action[] }

/** `platform` distingue Windows de Linux donde las teclas difieren (frente/fondo); por defecto, la de este navegador. */
export function shortcutCatalog(mac: boolean, platform: KeyPlatform = mac ? "mac" : keyPlatform() === "linux" ? "linux" : "windows") {
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  const shift = mac ? "⇧" : "Mayús";
  const gesture = (text: string, ...keys: string[]) => ({ text, keys });
  const groups: Section[] = [
    {
      title: "Herramientas",
      items: [
        ["Seleccionar", ["V"]],
        ["Frame, rectángulo, elipse, texto", ["F", "R", "O", "T"]],
        ["Pluma", ["P"]],
        ["Nota adhesiva", ["N"], "Un clic coloca la nota y arrastrar la dibuja"],
        ["Línea · flecha", ["L", "Shift+L"]],
        ["Escala", ["K"]],
        ["Interactuar", ["I"], "Prueba el desplazamiento y los enlaces"],
        ["Mover lienzo", ["H", "Space"]],
        ["Zoom", ["Z"], `Clic para acercar, ${alt} clic para alejar y arrastrar para encuadrar`],
      ],
    },
    {
      title: "Selección",
      items: [
        ["Seleccionar todo", ["Meta+A"]],
        ["Seleccionar lo más profundo", [gesture(`${mod} clic`, "Meta")], `Atraviesa contenedores y capas bloqueadas; mantén ${mod} para ver la ruta. Una capa tapada: clic derecho › Seleccionar capa`],
        ["Recuadro dentro de un frame", [gesture(`${mod} + arrastrar`, "Meta")]],
        ["Seleccionar similares", ["Alt+Meta+A"]],
        ["Selección múltiple", [gesture("Arrastrar sobre el vacío"), gesture(`${shift} clic`, "Shift")]],
        ["Entrar en el grupo · contenedor", ["Enter", "Escape"]],
        ["Menú de acciones", [gesture("Clic derecho"), "Shift+F10"]],
      ],
    },
    {
      title: "Edición",
      items: [
        ["Copiar, cortar, pegar", ["Meta+C", "Meta+X", "Meta+V"]],
        ["Copiar como HTML", ["Alt+Meta+C"]],
        ["Duplicar", ["Meta+D"], `${mod} + D duplica la selección y la coloca encima`],
        ["Borrar", ["Backspace"]],
        ["Renombrar capa", ["F2"]],
        ["Editar texto", [gesture("Doble clic")]],
        ["Deshacer · rehacer", ["Meta+Z", "Shift+Meta+Z"]],
      ],
      more: [
        ["Editar puntos", ["Enter"]],
        ["Recortar imagen", ["Enter", gesture("Doble clic")]],
        ["Convertir en trazado", ["Meta+E"]],
        ["Usar como máscara · quitar máscara", [maskKeys(mac)]],
        ["Unir · restar · intersecar · excluir", ["Alt+Shift+U", "Alt+Shift+S", "Alt+Shift+I", "Alt+Shift+X"]],
        ["Mover selección · paso mayor (configurable en Ajustes)", [gesture("Flechas"), gesture(`${shift} Flechas`, "Shift")]],
        ["Redimensionar con proporción · desde el centro", [gesture(`${shift} al arrastrar un tirador`, "Shift"), gesture(`${alt} al arrastrar un tirador`, "Alt")]],
        ["Sin imanes, guías ni espaciado al arrastrar", [gesture(`${mod} al arrastrar`, "Meta")]],
        ["Medir distancias a la capa bajo el cursor", [gesture(`Mantener ${alt}`, "Alt")]],
        ["Rotar en pasos de 15°", [gesture(`${shift} al arrastrar la esquina`, "Shift")]],
      ],
    },
    {
      title: "Editar trazado",
      items: [
        ["Mover puntos · Pluma", ["V", "P"]],
        ["Curva ↔ esquina", [gesture("Doble clic")]],
        ["Insertar punto", [gesture("Clic en un tramo")]],
        ["Cortar tramo", [gesture(`${alt} clic`, "Alt")]],
        ["Romper simetría del manejador", [gesture(`${alt} al arrastrar`, "Alt")]],
        ["Salir", ["Enter", "Escape"]],
      ],
    },
  ];
  const extra: Section[] = [
    {
      title: "Recortar",
      items: [
        ["Mover la imagen", [gesture("Arrastrar dentro"), gesture("Flechas")]],
        ["Mantener proporción", [gesture(`${shift} al arrastrar un tirador`, "Shift")]],
        ["Desde el centro", [gesture(`${alt} al arrastrar un tirador`, "Alt")]],
        ["Aplicar", ["Enter"]],
        ["Cancelar", ["Escape"]],
      ],
    },
    {
      title: "Organizar",
      items: [
        ["Agrupar · desagrupar", ["Meta+G", "Shift+Meta+G"]],
        ["Envolver en frame", ["Alt+Meta+G"]],
        ["Auto layout", ["Shift+A"]],
        ["Voltear en horizontal · vertical", ["Shift+H", "Shift+V"]],
        ["Subir · bajar una capa", ["Meta+]", "Meta+["]],
        ["Traer al frente · enviar al fondo", [frontKeys(platform), backKeys(platform)]],
        ["Ocultar · bloquear", ["Shift+Meta+H", "Shift+Meta+L"]],
      ],
    },
    { title: "Componentes", items: [["Crear componente", ["Alt+Meta+K"]], ["Desvincular instancia", ["Alt+Meta+B"]]] },
    {
      title: "Agente",
      items: [
        ["Enviar · nueva línea", ["Enter", "Shift+Enter"]],
        ["Skills (al principio del mensaje)", [gesture("/")]],
        ["Poner en cola con el agente trabajando", ["Enter"]],
        ["Interrumpir y enviar ya", ["Meta+Enter"]],
      ],
    },
    {
      title: "Vista",
      items: [
        ["Zoom", [gesture(`${mod} + rueda`, "Meta"), "Meta+Plus", "Meta+Minus"]],
        ["Zoom al 100 %", ["Meta+0", "Shift+0"], "Tamaño real, como en el navegador"],
        ["Ajustar a pantalla · a la selección", ["Shift+1", "Shift+2"]],
        ["Desplazar un frame sin salir de diseño", [gesture(`${alt} + rueda`, "Alt")]],
        ["Reglas y guías (arrastra desde una regla)", ["Shift+R"]],
        ["Ajuste a píxeles", ["Meta+'"]],
        ["Página anterior · siguiente", [gesture("RePág"), gesture("AvPág")]],
        ["Mostrar u ocultar paneles", ["Meta+\\"]],
        ["Presentar · con vista del presentador", ["Meta+Enter", "Meta+Alt+Enter"]],
        ["Modo pizarra · salir", [gesture("Botón «Pizarra»"), gesture(`${mac ? "⌘K" : "Ctrl+K"} › Modo pizarra`, "Meta", "K")]],
        ["Buscar acciones (paleta de comandos)", ["Meta+K"]],
        ["Atajos de teclado", ["?"]],
      ],
    },
    {
      title: "Dentro de la presentación",
      items: [
        ["Siguiente · anterior", [gesture("→ ↓ Espacio", "Space"), gesture(`← ↑ ${shift} Espacio`, "Shift", "Space")]],
        ["Primera · última diapositiva", [gesture("Inicio"), gesture("Fin")]],
        ["Ir a la diapositiva N", [gesture("N + ↵", "Enter")]],
        ["Láser · dibujar · foco", ["L", "D", "S"]],
        ["Borrar dibujos de esta diapositiva", ["E"]],
        ["Acercar · alejar · encajar", ["Plus", "Minus", "Z"]],
        ["Zoom al puntero", [gesture(`${mod} + rueda`, "Meta")]],
        ["Diapositivas ⇄ tour", ["T"]],
        ["Vista del presentador ⇄ esta ventana", ["V"]],
        ["Pausar o reanudar el temporizador", ["P"]],
        ["Pantalla completa de esta ventana", ["F"]],
        ["Terminar", ["Escape"]],
      ],
    },
  ];
  return { groups, extra };
}
