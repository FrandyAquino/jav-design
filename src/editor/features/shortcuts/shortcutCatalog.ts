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
        ["Entrar en el grupo · contenedor", ["Enter", "Shift+Enter"], "Esc también sube al contenedor y, en una raíz, deja de elegirla"],
        ["Menú de acciones", [gesture("Clic derecho"), "Shift+F10"]],
      ],
      more: [
        ["Buscar capas · siguiente · anterior", ["Meta+F", "Enter", "Shift+Enter"], "Por nombre, texto o id en la página actual"],
      ],
    },
    {
      title: "Edición",
      items: [
        ["Copiar, cortar, pegar", ["Meta+C", "Meta+X", "Meta+V"]],
        ["Copiar como HTML", ["Alt+Meta+C"]],
        ["Duplicar", ["Meta+D"], `${mod} + D duplica la selección; si mueves la copia, repetirlo repite el paso. Una pantalla se copia a su derecha`],
        ["Borrar", ["Backspace"]],
        ["Renombrar capa", ["F2"]],
        ["Editar texto", [gesture("Doble clic")]],
        ["Deshacer · rehacer", ["Meta+Z", "Shift+Meta+Z"]],
      ],
      more: [
        ["Pegar para reemplazar la selección", ["Shift+Meta+R"], "Las capas copiadas sustituyen a las elegidas en el mismo sitio; también en el clic derecho"],
        ["Pegar estilo", ["Alt+Meta+V"], "Copia una capa con ⌘C y aplica su aspecto a las elegidas, sin tocar su contenido, tamaño ni posición"],
        ["Cuentagotas", ["C"], "Elige un color de la pantalla y lo aplica al relleno (o al color del texto) de la selección; sin selección lo copia; Esc cancela. Dentro de un selector de color, su botón lo aplica a ese campo"],
        ["Alinear texto a la izquierda · centro · derecha · justificado", ["Alt+Meta+L", "Alt+Meta+T", "Alt+Meta+R", "Alt+Meta+J"]],
        ["Alinear a la izquierda · centro · derecha", ["Alt+A", "Alt+H", "Alt+D"], "Varias capas entre sí; una sola, con el frame que la contiene"],
        ["Alinear arriba · en medio · abajo", ["Alt+W", "Alt+V", "Alt+S"]],
        ...(mac ? [["Distribuir en horizontal · vertical", ["Control+Alt+H", "Control+Alt+V"]] as Action] : []),
        ["Opacidad de la selección", [gesture("0 – 9")], "5 = 50 %, 4 y 5 seguidos = 45 %, 0 = 100 %, dos ceros = 0 %"],
        ["Negrita · cursiva · subrayado", ["Meta+B", "Meta+I", "Meta+U"]],
        ["Agrandar · reducir el texto", ["Shift+Meta+.", "Shift+Meta+,"]],
        ["Dibujar 1:1 · desde el centro", [gesture(`${shift} al dibujar una forma o un frame`, "Shift"), gesture(`${alt} al dibujar`, "Alt")]],
        ["Editar puntos", ["Enter"]],
        ["Recortar imagen", ["Enter", gesture("Doble clic")]],
        ["Convertir en trazado", ["Meta+E"]],
        ["Usar como máscara · quitar máscara", [maskKeys(mac)]],
        ["Unir · restar · intersecar · excluir", ["Alt+Shift+U", "Alt+Shift+S", "Alt+Shift+I", "Alt+Shift+X"]],
        ["Mover selección · paso mayor (configurable en Ajustes)", [gesture("Flechas"), gesture(`${shift} Flechas`, "Shift")], "En un auto layout, las flechas cambian el orden de la capa"],
        ["Redimensionar con proporción · desde el centro", [gesture(`${shift} al arrastrar un tirador`, "Shift"), gesture(`${alt} al arrastrar un tirador`, "Alt")]],
        ["Ajustar un texto o un auto layout a su contenido", [gesture("Doble clic en un borde o esquina")]],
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
        ["Ampliar o reducir el chat", ["Meta+Shift+\\"]],
        ["Volver al documento anterior", ["Control+Tab"], "En la app de escritorio; en el navegador, usa las pestañas de la cabecera"],
        ["Reabrir la última pestaña cerrada", ["Shift+Meta+T"], "En la app de escritorio; en el navegador, desde la paleta de comandos"],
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
