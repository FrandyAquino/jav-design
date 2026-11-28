# Plan de ejecución · Arc y fluidez

Encargo del 2026-11-28: el usuario rechazó la UI anterior y autorizó investigar, rediseñar y corregir en paralelo. Rama `t3/arc-ui-ux-performance`; base `556d274f923328a8ee454d729ef83c421bf4d26d`. Se conservan los cambios locales anteriores, documentos y adjuntos. No se usan stash ni cambios destructivos para comparar.

## Investigación previa y decisiones

Fuentes y mapa: `arc-adoption.md`, `design-accessibility.md`, `chat-interactions.md`, `canvas-performance.md`. La auditoría distingue 31 familias de superficies y 28 áreas del chat. No equivale a ejecutar cada combinación.

- Arc Pro autenticado responde 200; configuración de desarrollo usa `ARC_PRO_TOKEN` privado y namespace `@uiarc-pro`. Las fuentes Pro se usan solo en el chrome como producto final.
- Reutilizar primitivas reales Arc y composición de bloques. Las demos con datos internos, respuestas simuladas, cuenta, billing, progreso ficticio y atajos propios no se montan como app.
- Tema y fuentes del documento no heredan el rediseño. Google Sans Flex se mantiene como elección del usuario para el chrome; Arc se adapta mediante tokens.
- La gramática nueva sustituye la iteración rechazada: navegación separada de herramientas, paneles con jerarquía clara, formularios legibles y estados inmediatos. No basta cambiar colores.
- Los controles frecuentes son compactos; el contenido y los campos se leen a 12–14 px. Rango desktop mínimo 960×600, panel agente 320 px. Teclado y objetivos de 24 px o separación equivalente.
- Movimiento basado en la fuente Arc recibida, interrumpible y sin rebote en estados. Nada de blur/escalado por token de chat, animación de geometría del canvas ni espera artificial antes de enviar operaciones.

## Responsables y orden

1. Responsable principal: configuración/procedencia Arc, tokens aislados, reduced motion explícito, fachada Popover/controles compartidos, normalización de diálogos, especialistas adversariales y aceptación integral.
2. Ingeniería chat: tres fallos reproducidos primero (recibos persistentes, seguimiento del streaming, recuperación de cola), luego composición y selectores Arc con valores/estados reales. Propiedad de `features/agent`, servicios relacionados y extensión aditiva del recibo de cola si hace falta.
3. Ingeniería shell: cabecera, navegación/páginas, pestañas del inspector, Inicio y ajustes buscables. Reutilizar Arc con fuentes Jav. No modificar lógica de nodos ni servicios de chat.
4. Rendimiento canvas: comparar copias idénticas en dev/compilado, perfilar costes y cambiar solo causas demostradas. Ninguna reescritura de culling por hipótesis.
5. Revisión independiente: intentar romper datos, foco, identidad, cancelación y fluidez. Corregir y repetir la reproducción antes de emitir resultado.

## Contratos irrenunciables

Toda acción anterior mantiene una ruta alcanzable. Envíos/cola no se aceptan por silencio ni se repiten automáticamente. Rechazo conserva texto, skills e imágenes, incluso al desmontar el compositor y con un borrador nuevo. Cambiar esfuerzo/modelo describe el próximo mensaje y no altera un turno en marcha. Plan/crítico/permisos conservan guardas servidor.

Los campos mantienen borrador/Enter/blur/Escape y variables. Menús y diálogos mantienen foco, anidamiento, cancelación inerte y recuperación. No se pierde información para simplificar la pantalla. Materialización de canvas y exportadores siguen los contratos existentes.

## Evidencia requerida

- Reproducción antes/después de cada defecto CHAT-01/02/03; regresiones con ref tardío, desconexión, desmontaje, doble activación e imágenes.
- Runtime, documento/carga, ventana, muestras y límites en toda cifra de rendimiento. Dev no acredita app empaquetada; snapshots sintéticos no acreditan tiempo de modelo.
- Matriz de superficies: claro/oscuro, texto largo, mínimo de ventana, 320 px de chat, teclado, reduced motion, error y recuperación. Un fallo queda visible hasta resolverse o quedar concretamente bloqueado.
- `npm run typecheck`, suite completa, UI-shots pertinentes, bundle sin elevar límite; revisión visual de PNG y herramientas de accesibilidad. Conservar y distinguir los 11 fallos Chrome preexistentes si siguen reproduciéndose.
- Ningún token en Git, UI de lectura, mensajes ni logs; no fuentes Pro convertidas en kits exportables.

No usar «todo mejorado» como sustituto de la cobertura. La entrega enumera exactamente qué se ejecutó y cualquier límite de entorno o proveedor.
