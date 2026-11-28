# Sistema de interfaz Jav

Dirección vigente por el encargo de 2026-11-28: reutilizar Arc UI/Pro como base real de la interfaz y resolver defectos de interacción y latencia. El usuario rechazó la iteración previa; sus capturas y resultados son evidencia histórica, no aprobación visual. Pen permanece como referente de edición. La nueva instrucción del usuario sustituye la marca anterior por su logo de carpetas coral/ámbar con J oscura. Se preservan documentos y Google Sans Flex; la interfaz adopta carbón, grises cálidos y acentos del logo.

## Fuentes de verdad

- `src/editor/design-system/foundations.css`: tipografía local y compatibilidad de tokens existentes.
- `src/editor/design-system/arc-foundation.css` y `arc-bridge.css`: fuente Arc adaptada a body, temas, densidad desktop y aliases Jav. No importar los resets globales sobre el mundo del documento.
- `src/editor/ui/arc/PROVENANCE.json`: origen, licencia y hashes de las fuentes recibidas. Los demos no consumidos se eliminan; Pro no se convierte en un kit exportable.
- `src/editor/design-system/controls.css`: primitivas visuales del chrome y región de arrastre nativa.
- `src/editor/ui/`: campos, menús, tooltip y separadores accesibles. Ampliarlos antes de crear componentes paralelos.
- `docs/design/ui-refactor.md`: referencias, alcance y verificación del refactor.
- `docs/design/specialists.md`: especialistas y skills reutilizables.
- `docs/design/arc-research/`: investigación, inventario de 31 familias, fallos reproducidos y matriz de aceptación adversarial.

## Fundamentos

Google Sans Flex para la interfaz, 11 px auxiliares, 12 px controles, 13–14 px títulos de panel. Pesos 400/500/600. Código e identificadores conservan monospace. La familia del documento permanece independiente y su valor predeterminado sigue siendo Inter.

Espaciado de 4/8/12/16 px; controles compactos de 28 px, campos de propiedades de 30 px y formularios de 34 px y cabecera de 52 px. Radios desktop de 8/12/16 px sobre tokens Arc. Las secciones de inspector usan separadores; no tarjetas anidadas. Iconos Lucide de 14–16 px, con nombre accesible para toda acción sin texto.

Oscuro: canvas de trabajo `stage`, panel `panel`, campo `field`, hover `panel-hi`. Claro: equivalentes claros con contraste propio. `fg`, `muted`, `muted-hi` describen jerarquía; no bajar opacidad de texto habilitado para hacerlo secundario. `accent` identifica foco/selección y acciones primarias; estados de error, agentes y componentes mantienen su significado.

La elevación se reserva a menús, tooltips, diálogos y herramientas flotantes. El usuario autorizó transparencias y glassmorphism. El vidrio usa una superficie de 92–93% de opacidad en herramientas y 98% en menús, borde y reflejo interior, con blur estático de 16px limitado a rail y popovers. Paneles grandes, compositor, diálogos y mensajes usan materiales sólidos o translúcidos sin backdrop blur para controlar el coste. No animar blur ni aplicar filtros al canvas. `prefers-reduced-transparency` y forced-colors eliminan el efecto. No redefinir globalmente las utilidades de Tailwind para afectar diseños del canvas.

## Interacción y movimiento

La fuente Arc recibida define instant 100 ms, fast 150 ms, exit 140 ms, standard 200 ms; springs snappy 200 ms y smooth/morph 300 ms, todos sin rebote. CSS spring 440 ms. La documentación web de Arc tenía valores distintos: manda la fuente fijada y su adaptación, no una tabla antigua. Son decisiones de implementación; no mediciones de Pen.

El arrastre de panel, pan, zoom y transformaciones del canvas siguen al puntero sin transición CSS ni escritura por fotograma. Los paneles cambian de tamaño inmediatamente; la aparición usa opacidad, sin interpolar el ancho del documento. Cerrar un menú interrumpe su entrada al desmontarlo. No se retrasa una acción esperando una animación. El sistema y la preferencia explícita de movimiento reducido desactivan movimiento espacial.

Menús y diálogos usan Arc/Radix mediante fachadas Jav, con portal dentro del modal activo, Escape del nivel superior y retorno de foco al liberar el trap. No añadir listeners globales de foco paralelos. Los modos de dibujo ceden el teclado a las capas visibles. Pestañas: un tab stop, flechas/Home/End, IDs estables y activación pointer/AXPress. Separadores mantienen el gesto directo y su contrato en píxeles.

El envío del chat pertenece a un registro por ref independiente del compositor. Pending, rejected y unknown son estados distintos. No se acepta por timeout ni se repite automáticamente; texto, skills e imágenes conservan propietario al cambiar de vista. Modelo/esfuerzo/rol visibles describen el próximo mensaje. Streaming sigue altura real cuando la persona permanece al final y respeta su desplazamiento manual.

## Composición

La cabecera del editor expone **cinco entradas**: Inicio, documento, búsqueda, Exportar y Más acciones. El menú organiza Diseñar, Documento, Vista y edición, Colaboración y Ajustes; no volver a sacar cada herramienta a la fila principal. Los diálogos viven fuera de los submenús para conservar borradores y foco.

Inicio es la entrada predeterminada en `/`: Recientes, Proyectos y Sistemas de diseño. Los proyectos son documentos `.jav` reales; recientes usa aperturas confirmadas en este navegador y fechas reales de modificación como respaldo, etiquetadas por separado. Sistemas muestra librerías publicadas y kits existentes, con creación confirmada antes de entrar a Librerías. No inventar miniaturas, fechas o recursos. `?view=editor` y la extensión IDE son entradas explícitas de editor; los archivos abiertos desde el sistema operativo también entran al documento correspondiente.

La composición de Inicio es una biblioteca visual: proyecto destacado de 220 px, miniaturas de documentos y demos de kits reales, nombres/fechas separados y carga diferida acotada. No volver a sustituir el contenido visual por tarjetas de iconos. Contratos y límites en `docs/design/home-gallery.md`.

Rail vertical compacto de nueve accesos agrupados, con acciones secundarias nombradas y atajos; icono/estado del grupo refleja la herramienta activa. Salida de Pizarra explícita. Ajustes mantiene navegación/búsqueda; el chat conserva sus contratos de entrega.

macOS: una fila compartida con los controles nativos, región de arrastre que excluye botones, enlaces y campos. Windows/Linux conservan su marco nativo. IDE conserva su modo de documento único.

## Calidad y portabilidad

Conservar `core → server/editor`, operaciones atómicas y fuentes de verdad existentes. Los tokens CSS no dependen de React; pueden ser la base de JavCollections, pero aún no constituyen un paquete publicado. Las primitivas de JavDesign sí dependen del editor: no presentarlas como biblioteca universal.

Antes de cerrar: tipos, suite completa, presupuesto del bundle y capturas reales claras/oscuras, tamaño mínimo, teclado, reduced motion y estados de error. Un pase de fixtures no acredita proveedores remotos ni todas las plataformas nativas. Nunca declarar una superficie completa sin revisar su render y sus acciones.
