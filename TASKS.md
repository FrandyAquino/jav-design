# TASKS · Hoja de ruta de Jav Design

Integración local de Sprints 10–12 verificada: [estado y evidencia](docs/sprints-10-12-integration.md). Los cierres individuales son históricos; este informe describe la validación conjunta.

Lista viva de lo que falta, sacada de comparar el código de Jav con la documentación oficial de pen.dev (docs.pen.dev y `@pen.dev/cli` 0.3.13, octubre 2026). Se trabaja de arriba abajo, una tarea cada vez.

**Cómo usarla**
- Marca `[x]` al terminar y añade el commit o la spec: `[x] 1.1 … (abc1234, spec 009)`.
- Una tarea grande lleva spec en `docs/specs/` antes de empezar (`/jav-factory`).
- "Hecho" significa: `npm run typecheck && npm test` en verde, pruebas nuevas en `tests/`, capturas con `scripts/ui-shots.ts` si cambia la UI, herramientas MCP y guías (`src/server/api/guidelines.ts`) actualizadas si el agente debe usarlo, y `AGENTS.md` o skills al día si cambia la arquitectura.
- Prioridad: **P1** se nota en los primeros minutos · **P2** diferenciador · **P3** completa el producto.

**Leyenda de áreas:** `core` modelo y ops · `editor` UI · `server` RPC, MCP y agentes · `export` · `desktop`.

---

## Rendimiento transversal · 2026-11-20

Inicio visual con miniaturas reales y carga acotada implementado localmente: [galería](docs/design/home-gallery.md). Inicio principal y cabecera de cinco accesos, integrados en main (`72f04c7`): [evidencia](docs/design/workspace-verification.md). Refinamiento de marca, herramientas y chat de 2026-11-28 en [chrome-polish](docs/design/chrome-polish.md), integrado en main (`72f04c7`). Adopción Arc previa: [sistema](DESIGN.md), [entrega y límites](docs/design/arc-research/delivery.md), [matriz de aceptación](docs/design/arc-research/acceptance-matrix.md). La primera iteración permanece como registro histórico. Los once fallos de runtime Chrome fueron corregidos conservando el aislamiento; la suite posterior pasó 4353/4353 sin omisiones. No equivale a aceptación completa de cada plataforma o flujo.

- [x] Diferir kits del arranque y reducir trabajo en lotes, proyección responsive, capas y selectores del chat (44ec3f0). [Mediciones, validación y límites](docs/optimize/app-performance-report.md).
- [x] Reconectar observadores al reemplazar el mundo de una página; detectar tablas diferidas y limpiar listeners anteriores (44ec3f0).
- [x] Perfilar y aislar suscripciones completas de NodeView, recursos visuales y dependencias de instancias (5352dfd).
- [x] Reducir el pan con muchas raíces mediante traslación compartida y memoización de etiquetas, conservando medidas DOM; la caché geométrica anterior sigue descartada (5352dfd).
- [x] Medir frames de 10.000 descendientes y una mezcla sintética de 14.771 nodos/425 componentes/496 instancias; conservar hijos y eliminar trabajo ajeno (5352dfd). El culling sigue por raíces.

---

## Rendimiento interactivo, chat y agentes · ampliación

- [x] Sincronización incremental revisada y recuperable, colas/planes completos y controles de presupuesto por evento (717fce5).
- [x] Conversaciones/compositor/presencia estables durante streaming; confirmación por recibo y restauración de envíos rechazados (5352dfd).
- [x] Paletas lineales, reutilización tipográfica por dependencias y menos trabajo de minimapa/canvas (5352dfd).
- [x] Validación en navegador y Electron macOS arm64 empaquetado, Codex real y dos trabajadores solapados; 4.250 pruebas y regresiones UI. [Resultados y límites](docs/optimize/interactive-performance-report.md).
- [x] Notificaciones por nodo, recursos por dependencias, menos mediciones de constraints y batches sin versiones vacías; 4.266 pruebas y renders reales en navegador/Electron (c7cbe6f). [Nodos modificados, renders y límites](docs/optimize/node-fanout-report.md).
- [x] Evitar índices de features ausentes, reutilizar snapshots por página y omitir trabajo visual de secciones lejanas elegibles; 4.271 pruebas, 50 controles de virtualización, ocho estados UI y app macOS ejecutada (8286fb5). [Documentos grandes: mediciones y límites](docs/optimize/large-document-report.md).

---

## Ya hecho (referencia)

- [x] Abrir los proyectos nuevos sin cuenta regresiva, agilizar el análisis del Crítico y verificar las escrituras consecutivas del autoguardado. Implementación en `a44a00ec`.
- [x] Frames, rect, elipse, texto, imagen, icono, instancias; auto layout (dirección, gap, padding, align, justify, wrap).
- [x] Componentes con overrides, desvincular, restablecer, ir al principal.
- [x] Variables color/número/texto con `$nombre`.
- [x] Páginas (crear, duplicar, renombrar, reordenar, borrar).
- [x] Kits Jav y shadcn, panel de Librerías, iconos Lucide.
- [x] Menú contextual, capas bloqueadas, orden de apilado, alinear y distribuir.
- [x] MCP `jav_*` (17 herramientas), capturas, exportación HTML y React + Tailwind v4.
- [x] Chat con Claude Code y Codex: Diseñador + Crítico automático, plan, permisos, adjuntos de imagen.
- [x] Presencia de agentes en vivo y "seguir al agente".
- [x] App de escritorio macOS (Electron).
- [x] Arquitectura por capas con prueba de dependencias; `AGENTS.md` como guía única.

---

## Sprint 1 · Núcleo visual (P1)

### 1.1 Temas en variables y alias · `core` `editor` `server` · hecho en 1ca9256
- [x] Variables con valor por tema (columnas: Claro, Oscuro…) y varios ejes de tema (p. ej. Modo y Dispositivo).
- [x] Alias: una variable puede apuntar a otra (`$color.primary` → `$blue.600`).
- [x] Tema aplicado por frame (se hereda en el subárbol) y en instancias.
- [x] Panel de Variables con columnas por tema y selector de tema en el Inspector.
- [x] Exportación: `theme.css` con `@media`/clase `.dark` y HTML respetando el tema.
- [x] MCP: `jav_set_variables` y guías con temas. Kits Jav y shadcn con claro/oscuro.
- Hecho cuando: cambiar un frame a Oscuro repinta todo su contenido y exporta igual.

### 1.2 Tipografía completa · `core` `editor` `export` · hecho en 89d7f83
- [x] Selector de fuente en el Inspector con Google Fonts (búsqueda, carga bajo demanda).
- [x] Fuentes propias (.ttf/.otf/.woff/.woff2) por documento.
- [x] Alineación vertical, subrayado, tachado, mayúsculas, enlace (`href`).
- [x] Modo de tamaño de texto: ancho automático / alto automático / fijo; truncado con límite de líneas.
- [x] Exportación con `@font-face` o Google Fonts y clases Tailwind equivalentes.

### 1.3 Rellenos, bordes y efectos múltiples · `core` `editor` `export` · hecho en a46022c
- [x] Varios rellenos apilados (color, degradado, imagen) con opacidad y modo de fusión por capa.
- [x] Editor visual de degradados (lineal, radial, angular) con paradas.
- [x] Imagen como relleno de frame/rect (rellenar, ajustar, estirar).
- [x] Borde interior / centrado / exterior, discontinuo, varios bordes.
- [x] Efectos: varias sombras, sombra interior, desenfoque de capa, desenfoque de fondo.
- [x] Modo de fusión del nodo.
- [x] Inspector: radio por esquina y sombra completa (X, Y, desenfoque, extensión) en la UI.

### 1.4 Rotación y voltear · `core` `editor` `export` · hecho en 5f89030
- [x] Propiedad `rotation` en el modelo y en `nodeStyle`.
- [x] Tirador de rotación en el canvas (Shift = pasos de 15°) y campo en el Inspector.
- [x] Voltear horizontal y vertical (⇧H / ⇧V).

### 1.5 Redimensionado completo · `editor` · hecho en 2ab5335
- [x] Tiradores en los lados además de las esquinas.
- [x] Shift mantiene proporción, Alt redimensiona desde el centro.
- [x] Redimensionar una selección múltiple.
- [x] Herramienta Escala (K): escala también texto, bordes y radios.
- [x] Imanes también al redimensionar.

### 1.6 Layout avanzado · `core` `editor` `export` · hecho en 2020e26
- [x] Posición absoluta dentro de un auto layout (sacar un hijo del flujo).
- [x] `justify: space-around`, `align: baseline`.
- [x] Mín./máx. de ancho y alto.
- [x] Export React: un frame libre (`layout: none`) dentro de otro libre sale con `absolute` y `relative` a la vez (gana `relative` y se desplaza); visto en 1.4.
- [x] Constraints al redimensionar el padre en frames libres (izquierda, derecha, centro, escalar).

### 1.7 Selección y grupos · `core` `editor` · hecho en 1225ed8
- [x] Selección por recuadro dentro de frames (⌘+arrastrar) y no solo en la raíz.
- [x] Tipo `group` real (sin layout propio) además de "Envolver en frame" (⌘⌥G).
- [x] Seleccionar similares; edición de propiedades en selección múltiple desde el Inspector.

### 1.8 Frames con scroll e Interactuar · `core` `editor` `server` `export` · hecho (f51bba7), spec 017
- [x] `overflow` (`hidden`, `scroll-y`, `scroll-x`, `scroll`) con `clip: true` como forma canónica de recortar; «Desbordamiento» en el Inspector.
- [x] Herramienta Interactuar (I): rueda con enganche, flechas, enlaces con aviso; ⌥ + rueda en diseño.
- [x] Exportación HTML y React con scroll; `jav_screenshot` con aviso de contenido oculto y `expand: true`.

---

## Sprint 2 · Agentes en paralelo y variantes (P2)

### 2.1 Varios agentes a la vez · `server` `editor` · hecho en 419cedb
- [x] Lanzar de 1 a 6 agentes en una misma petición (spec 021).
- [x] Modo "Repartir": cada agente se queda una parte (sección o pantalla) dentro de un contenedor reservado (spec 021).
- [x] Modo "Lado a lado": la misma tarea con modelos distintos para comparar (spec 021).
- [x] Detener uno o todos; cada uno con su cursor y color (spec 021).
- [x] Herramienta MCP para que un agente externo lance subagentes de diseño (equivalente a `spawn_agents`) (spec 021).

### 2.2 Variantes ("dame 3 opciones") · `server` `editor` · hecho en 192e8b6
- [x] Generar de 2 a 6 variantes de layout o de estilo de la selección, en frames lado a lado (spec 019).
- [x] Elegir una (las demás se archivan o se borran) y seguir iterando sobre ella (spec 019).
- [x] El Crítico puede puntuar las variantes y recomendar una (spec 019).

### 2.3 Chat más completo · `editor` `server` · hecho en e7de624, spec 022
- [x] Unificar la tipografía del campo de escritura, los mensajes enviados y las respuestas del agente y del Crítico. Verificado en Chrome con `agent-markdown` (ad614258).
- [x] Uso de contexto, tokens y coste estimado por conversación. (spec 022)
- [x] Notificación al terminar un encargo (también del sistema en escritorio). (spec 022)
- [x] Comandos `/` con skills (y skills propias del usuario). (spec 022)
- [x] Cola de mensajes mientras el agente trabaja, e interrumpir con cambio de rumbo. (spec 022)
- [x] Captura automática de la selección como contexto visual del turno. (spec 022)
- [x] "Deshacer todo lo que hizo el agente" en un encargo (punto de control). (spec 022)
- [x] Compositor: arreglar el selector de modelo recortado ("So…") en paneles estrechos. (spec 022)

### 2.4 Estilos predefinidos · `server` `core` · hecho en 1de1771
- [x] Catálogo de estilos visuales (arquetipos: editorial, técnico, bento, dashboard…) que el agente consulta y aplica.
- [x] Herramienta MCP para listar y cargar un estilo con sus parámetros (fuentes, colores, imágenes).

---

## Sprint 3 · Traer diseños desde fuera (P2)

### 3.1 Vectores · `core` `editor` `export` · hecho (spec 020, 5b9883a)
- [x] Tipo `path` con puntos (suave o esquina) y regla de relleno. (spec 020, 5b9883a)
- [x] Herramienta Pluma (P), editar puntos y manejadores, insertar y cortar segmentos. (spec 020, 5b9883a)
- [x] Polígono y estrella; línea y flecha. (spec 020, 5b9883a)
- [x] Operaciones booleanas (unir, restar, intersecar, excluir). (spec 020, 5b9883a)
- [x] Exportación a SVG en línea en HTML y React. (spec 020, 5b9883a)

### 3.2 Importar SVG e imágenes · `core` `editor` · hecho en 1524824, spec 023
- [x] Pegar o soltar SVG y convertirlo en vectores editables (spec 023).
- [x] Recortar imagen en el canvas (spec 023).
- [x] Máscaras (spec 023).

### 3.3 Importar una web · `server` `editor` `desktop` · hecho en 11186e0, spec 025
- [x] Importar una URL (también localhost) como capas editables, con tamaño de dispositivo (spec 025, 11186e0).
- [x] Importar solo un elemento (selector) o la página completa (spec 025, 11186e0).
- [x] Herramienta MCP equivalente para que el agente lo haga: `jav_import_web` (spec 025, 11186e0).
- [x] Textos con estilos mezclados (una fila por línea, un texto por tramo), auto layout de los contenedores flex (solo si Jav los reproduce en su sitio) y fuentes propias de la página (`@font-face` que cargó, al documento solo si importa la persona desde el editor) (spec 025 · «Fidelidad ampliada»).

### 3.4 Importar Figma · `core` `editor` · hecho en 07f1938, spec 026
- [x] Abrir un `.fig` completo con imágenes (ZIP/fig-kiwi, deflate y zstd propios; imágenes > 3 MB recomprimidas o marcadores) (spec 026, 07f1938).
- [x] Pegar capas copiadas de Figma (un insert; imágenes como marcadores) (spec 026, 07f1938).
- [x] Prueba manual con `.fig` reales: cinco UI kits (4,9–193 MB) importan y coinciden con la miniatura de Figma; corrige topes y lectura de datos reales (spec 026, «Prueba manual»).
- Fuera de alcance (con aviso): texto enriquecido, variables, prototipos, FigJam/Slides, ZIP64, diccionarios zstd; kits de más de 20 000 capas se recortan.

### 3.5 Importar `.jav` desde la web · `editor` · hecho en eec9fde, spec 024
- [x] Botón Importar en la web (hoy solo existe en la app de escritorio). También soltar/pegar un `.jav` sobre el canvas (spec 024, eec9fde).

---

## Sprint 4 · Salida (P2)

### 4.1 Descargas de imagen · `editor` `server` `export` · hecho en 276ca73, spec 027
- [x] Exportar PNG, JPEG, WebP y PDF con escala (1×, 2×, 3×) desde el Inspector y el menú (spec 027).
- [x] Ajustes de exportación por capa (formato y escala guardados en el nodo) (spec 027).
- [x] MCP `jav_export_image` (spec 027).

### 4.2 Panel Código · `editor` `export` · hecho en d72a969, spec 028
- [x] Panel con el código de la selección: React + Tailwind, HTML + Tailwind, HTML + CSS (spec 028).
- [x] Opciones: documento completo, incluir assets, nombres o ids de capa como atributos (spec 028).
- [x] Copiar como HTML (⌘⌥C) (spec 028).
- [x] Exportar React de varios frames o de una página entera (spec 028).
- [x] El aviso «Copia estas N imágenes en ./assets/» lista solo las imágenes que usa el código generado (revisión).

### 4.3 Presentaciones · `editor` `export` · hecho en 64c4f8c, spec 029
- [x] Frames de nivel superior como diapositivas, panel de diapositivas (spec 029).
- [x] Modo presentar (⌘↵) a pantalla completa (spec 029).
- [x] Exportar presentación a PDF multipágina (spec 029).

---

## Sprint 5 · Componentes y librerías (P2–P3)

### 5.1 Slots · `core` `editor` · hecho en 35bd666, spec 030
- [x] Marcar un frame vacío del componente como slot ("Convertir en slot") (spec 030).
- [x] La instancia rellena el slot con su contenido; componentes sugeridos (spec 030).
- [x] Indicador visual del slot en el canvas (spec 030).

### 5.2 Variantes y props de componente · `core` `editor` `export` · hecho en 99ad12f, spec 031
(pen.dev no las tiene: sería ventaja nuestra.)
- [x] Conjuntos de variantes (Tamaño, Estado…) con selector en la instancia (spec 031).
- [x] Props booleanas (mostrar/ocultar), de texto y de intercambio de instancia (spec 031).
- [x] Exportación React con esas props (spec 031).
- [x] Integrado en main (`72f04c7`, spec 035): índice y resultados de ciclos reutilizados por exportación de propiedades; sin caché entre documentos editados.
- [x] Integrado en main (`72f04c7`, spec 035): `Switch compact` compartido en `ui/fields.tsx`; propiedades deja de duplicar la pista.
- [x] Estado histórico verificado el 2026-11-04: `20261103-133112-c56a` terminó CANCELLED (eventos 98–99), después de BLOCKED; último hallazgo corregido en 99ad12f. Registro conservado, sin entrega de fábrica; no corresponde `grant` ni se marca COMPLETED (spec 035).

### 5.3 Librerías compartidas · `core` `server` `editor` · hecho en 99126d9, spec 032
- [x] Convertir un documento en librería y usarla desde otros documentos (spec 032).
- [x] Propagar cambios del origen y reconectar si se mueve (spec 032).
- [x] Resolver conflictos de variables al pegar entre documentos (spec 032).
- [x] Estado histórico verificado el 2026-11-04: `20261103-171503-a4c9` terminó CANCELLED (eventos 53–54), después de BLOCKED; hallazgos restantes corregidos en 99126d9. Registro conservado, sin entrega de fábrica; no corresponde `grant` ni se marca COMPLETED (spec 035).
- [x] Integrado en main (`72f04c7`, spec 035): apertura por id solo de archivos regulares, `O_NOFOLLOW`, descriptor validado y lectura acotada a 50 MB incluso si crece el archivo.

### 5.4 Kits más grandes · `core`
- [x] Ampliar shadcn a la colección completa con claro/oscuro (63 componentes; 1d27b82).
  - [x] Tanda 1 · overlays: Dialog, Alert Dialog, Sheet, Drawer, Popover, Tooltip, Hover Card, Dropdown Menu, Context Menu, Command, Sonner.
  - [x] Tandas 2–4 · navegación, datos y formularios (37 componentes: sidebar, table, calendar, date picker, combobox, input OTP, resizable…).
- [x] Nuevos kits propios (2–3) con identidades distintas: Folio, Pulso y Brote (f3911e4, spec 033).
- [x] Kit Arc (uiarc.dev, 377 piezas) en `core/library/arc/`, nueve kits con variables `arc.*`, Claro/Oscuro y eje Acento (be1e356).
  - [x] Tanda 1 · acciones, campos y controles (36 componentes) y unos ajustes de ejemplo.
  - [x] Tanda 2 · Data y Feedback (25 componentes): tarjetas, tabla, árbol, timeline, código, alertas, toast, stepper, medidores…
  - [x] Tanda 3 · Disclosure, overlays y menús (19 componentes, con los Pro Confirm Popover, Share Access y TOC Progress).
  - [x] Tanda 4a · bloques de app: Sign In, Workspace Sidebar, Page Header, Settings, Billing, Team Members, API Keys, Security.
  - [x] Tanda 4b · bloques de marketing: Site Header, Hero, Logo Cloud, Feature Bento, Stats, Pricing, Testimonial, FAQ, CTA, Footer.
  - [x] Tanda 4c · bloques de producto: Kanban, Inbox, Week Calendar, Checkout, Cart Drawer, Notification Center, Command Palette.
  - [x] Tanda 4d (1) · IA: 14 widgets y 8 bloques; Arc se divide en tres kits (arc, arc-blocks, arc-ai) con `requires`.
  - [x] Tanda 4d (2) · IA: 8 widgets y 8 bloques más (Meeting Summary, Voice Orb, Agent Builder, Prompt Studio, Eval Suite, MCP Servers…).
  - [x] Comprobación en el editor real (importar con clic y RPC, temas, jav_screenshot), plantillas Arc y export React compilado.
  - [x] Resto de Arc con subagentes en paralelo: kits arc-forms (57), arc-charts (41), arc-pages (28), arc-site (28), arc-ai-plus (42) y arc-special (56); ids únicos entre kits y dependencias transitivas.
  - [x] revenue-globe, customer-galaxy y choropleth-explorer, estilizados (sin 3D ni trazados). arc-charts queda en 1933 nodos: lo siguiente, en otro kit.
- [x] Unificar Arc en una biblioteca de 398 componentes y nueve ejemplos. Descargar `Arc.jav`, completar proyectos anteriores y deshacer la importación en un paso. Implementación en `f2941758`.
- [x] Abrir los proyectos nuevos con kit en la segunda página vacía, mantener el kit en la primera y cargar solo las miniaturas cercanas a la vista. Implementación en `c547e85e`.
- [x] Más familias de iconos (Material Symbols, Phosphor) con generador, licencias y tope de bundle (f3911e4, spec 033).
- [x] Resueltos (spec 035, 0121c5f): no avisar de iconos borrados en el lote; «Reintentar» en Código tras fallar la precarga; precarga y exportación de `$var` con modos efectivos.

### 5.5 Generación de assets con IA · `server` `editor` · cerrada localmente en c490419
- Trabajo de las specs 034/035 integrado en 0121c5f (verificado el 2026-11-04: typecheck limpio y suite **3.178/3.178**). Icono mediante un único proceso real de Codex `gpt-6-luna`, esfuerzo bajo: 18,781 s, frame 24×24 con dos trazados, destino fijado, placeholder cerrado y deshacer en un paso. Evidencia: `.factory/shots/sprint5-real-close/`.
- [x] Foto de Unsplash real (C) (0121c5f): búsqueda, 12 miniaturas, atribución, copia en adjunto, inserción, notificación de descarga HTTP 200, destino original al cambiar de documento, cierre del placeholder y deshacer en un paso comprobados. `.factory/shots/sprint5-unsplash-final/`.
- [x] SVG/icono por agente integrado real validado (D; spec 035) (0121c5f). Exclusividad del hilo, entrega única y cancelación/entrega tardía cubiertas además por regresiones locales.
- [x] Quitar fondo y vectorizar (0121c5f); inferencia U²-Netp real histórica conservada en `sprint5-background/`, no repetida ni modelo instalado después.
- [x] Placeholder (0121c5f); ciclo real comprobado con icono y con stock.
- **Cambio de alcance autorizado (2026-11-05):** los proveedores (OpenAI, Unsplash, generador local) son credenciales opcionales que pone cada persona; la validación real externa sin claves deja de ser requisito de cierre. OpenAI ya estaba fuera del cierre por decisión del usuario (2026-11-04).
- Comprobación opcional fuera del cierre: generación de imagen local real (A), **no validada** con un servidor real (solo fixtures). Ya no bloquea el sprint; queda como comprobación opcional cuando haya un generador compatible.
- [x] Ajustes › Proveedores de imágenes (spec 035 · C17), hecho en c490419: claves de OpenAI y Unsplash (contraseña) y URL local desde el editor, guardadas en un archivo privado del servidor (0700/0600, atómico), aplicadas sin reiniciar, sin devolver secretos; vacío no borra, «Borrar» explícito; las variables del entorno siguen ganando para desarrollo y pruebas. Sustituye el `assets.env` que no llegó a integrarse.
- Sprint 5 cerrado localmente con el alcance opcional autorizado (c490419): no se afirma ningún proveedor real probado más allá de Unsplash (C) e icono (D). Los registros históricos CANCELLED no equivalen a entrega aprobada.

---

## Sprint 6 · Editor pulido (P3) · cerrado en c8ce940

- [x] Reglas, guías manuales arrastrables y medidas de distancia al pulsar Alt. · c8ce940
- [x] Ajuste a la rejilla de píxeles (⌘') y rejillas de layout (columnas). · c8ce940
- [x] Guías de espaciado inteligente (distribución igual entre hermanos). · c8ce940
- [x] Zoom con Z (clic acerca, Alt+clic aleja, arrastrar zona). · c8ce940
- [x] Notas adhesivas (N) y modo pizarra para planificar con el agente. · c8ce940
- [x] Buscar y filtrar en el panel de Capas. · c8ce940
- [x] Ajustes de la app: tema claro/oscuro del editor, desactivar animaciones, invertir zoom, paso de desplazamiento con flechas. · c8ce940
- [x] Renombrar, duplicar y borrar documentos desde la UI. · c8ce940
- [x] Partir archivos grandes del editor (Canvas, Inspector, PagesPanel, LayersPanel, store; 600–700 líneas cada uno). · c8ce940

**Cierre local (2026-11-05):** integrado en `master`. Typecheck limpio y **3.392/3.392** pruebas, sin fallos, omitidas ni canceladas. QA: 17 estados de capas/documentos, ajustes en claro/oscuro y exportación corregida, 16 estados nuevos de lienzo más 21 regresiones, y 9 de notas/pizarra. Repetición final de 8 escenarios tras corregir hallazgos en `.factory/shots/s6-acceptance/` (`errors: []`, `failures: []`). Revisión de documentos y revisión integrada completadas; corregidas las carreras de borrado, el contexto de arrastre de guías y el filtro entre documentos.

**Decisiones de comportamiento:** las notas se editan como frame + texto y no cuentan como diapositivas; sus colores se cambian en el Inspector. Escala conserva la precisión de centésimas de la spec 014; mover, crear y redimensionar (individual o múltiple) respetan el ajuste a píxeles. Pizarra es local y temporal; salir no cambia por sí solo la preferencia de paneles. Borrar documentos se bloquea conservadoramente mientras un agente normal está ocupado. No se publicaron cambios ni se configuró remoto.

---

## Sprint 7 · Plataforma y colaboración (P3) · cerrado localmente en 708877c

**Cierre local autorizado por el usuario el 2026-11-07.** Implementación: `708877c`, desde la base `1dd0174`.
Los ocho frentes tienen código; el usuario autorizó confirmar e integrar localmente dejando las pruebas externas
como pendientes documentados. Posteriormente pidió cerrar esos cuatro ítems: quedan dispensados, no ejecutados.
Las casillas de implementación no afirman validación en plataformas no disponibles.
Suite final: **3713/3713**, sin omitidas; typecheck y límites de bundle aprobados. Revisión y regresiones corregidas.
IDE: 30/30 ejecuciones repetidas y 6/6 finales en Cursor, Insiders y VS Code estable (dev/VSIX).
CLI autónomo: 9/9 casos con un encargo real de Claude. Artefacto ARM: smoke nativo con llavero simulado y Claude real.
Evidencia y límites: `docs/sprint7-status.md`, `docs/sprint7-integration.md` y documentos por área.
Solo se pudo probar nativamente en esta Mac ARM. Compilar para otro destino o usar Rosetta no sustituye las
pruebas nativas dispensadas. No se configuró remoto ni se publicó o desplegó.

- [x] Historial que sobrevive a reinicios y versiones con nombre. · 708877c
- [x] Compartir por enlace local: snapshot de solo lectura con descarga autocontenida. · 708877c
- [x] Implementar Gemini, OpenRouter y endpoints compatibles OpenAI/Anthropic con claves privadas. · 708877c; contratos locales, validación real dispensada
- [x] CLI headless: `jav -i in.jav -o out.jav -p "…"` y exportación de imagen para CI. · 708877c
- [x] Extensión para VS Code / Cursor: tres hosts Mac, dev/VSIX. · 708877c
- [x] Implementar empaquetado Windows/Linux/macOS Intel, conservando ARM. · 708877c; solo ARM verificado nativamente
- [x] MCP: `jav_redo` y `jav_import_document`, schemas y guardas de permisos. · 708877c
- [x] Virtualizar capas/lienzo y medir documentos grandes; exportaciones 50k y regresiones documentadas. · 708877c

### Validaciones externas cerradas por dispensa del usuario

**Decisión del usuario, 2026-11-07:** estos cuatro ítems dejan de estar pendientes del sprint. Se cierran por dispensa,
sin ejecutarlos ni registrarlos como pruebas aprobadas.

- **Dispensada, no ejecutada:** validar Gemini, OpenRouter y los adaptadores OpenAI/Anthropic con proveedores reales y credenciales disponibles.
- **Dispensada, no ejecutada:** verificar artefactos Windows nativamente: arranque, persistencia, exportación y lanzamiento de agente.
- **Dispensada, no ejecutada:** verificar artefactos Linux nativamente con el mismo flujo.
- **Dispensada, no ejecutada:** verificar macOS Intel nativamente; Rosetta no sustituye esta prueba.

---

Los sprints 8–14 salen de comparar Jav con Figma (Config 2026: Slides, Dev Mode, Sites, Motion, Code Layers), Framer 3.0, Penpot, Paper, Pitch, Magic Patterns, tldraw y Canva (noviembre 2026). Entre paréntesis, quién lo tiene como referencia. Esfuerzo: S días · M 1–2 semanas · L un sprint o más.

## Sprint 8 · Presentaciones completas (P2) · cerrado localmente en c36caac

Cierre de implementación y aceptación local del 2026-11-11. Estado, evidencia y límites:
[docs/sprint8-status.md](docs/sprint8-status.md). No acredita PowerPoint real ni todas las plataformas.

### 8.1 Presentar como PowerPoint · spec 036
- [x] Vista de presentador, notas, siguiente diapositiva y temporizador (c36caac).
- [x] Zoom, paneo y tour entre frames (c36caac).
- [x] Láser, dibujo y foco efímeros (c36caac).

### 8.2 Transiciones · spec 037
- [x] Fundido, deslizar y Smart Animate, con movimiento reducido y navegación interrumpible (c36caac).

### 8.3 Decks con agentes y salida · specs 038–039
- [x] Plantillas de portada, sección, contenido y cierre; deck desde brief con estilos existentes (c36caac).
- [x] Exportación PPTX editable con notas opt-in, fallback con avisos y cancelación por revisión (c36caac).

Validación: **3.897/3.897** pruebas, typecheck, bundle **675.812/675.840 bytes gzip**, navegador real y
Codex gpt-6.1-sol/medium real (cuatro slides, un lote, un undo). Electron empaquetado macOS arm64 pasó
smoke general, público único/sincronizado, fullscreen de audiencia y editor en modo de una ventana y PPTX real.
Se corrigieron raster transparente y cola de captura bloqueada. Informes: `docs/sprint8-acceptance.md`,
`docs/sprint8-live-acceptance.md`, `docs/sprint8-desktop-acceptance.md`.

Seguimiento externo (no ejecutado o no acreditado; no equivale a aprobación ni dispensa):
- [ ] PowerPoint real: bloqueado; no instalado y usuario sin licencia para editar.
- [ ] Segunda pantalla física/proyector: bloqueado; usuario sin pantalla disponible.
- [ ] Safari/Firefox: QA UNRUN; Safari exige Allow remote automation y Firefox falla al arrancar. Ver `docs/sprint8-cross-browser-acceptance.md`.
- [ ] F del editor con audiencia abierta y foco físico nativo: bloqueado; Accesibilidad denegada y no disponible ahora.

Sin push ni publicación. El paquete tiene firma ad hoc local, no notarización de distribución.

---

## Sprint 9 · Prototipado y motion (P2)

### 9.1 Prototipo · `core` `editor` `export` · L · implementado localmente (spec 040, 9b0bfc3)
- [x] Enlaces entre frames (clic, hover, tras tiempo), overlays, «volver» y modo jugar a pantalla completa (Figma, Framer, Penpot). pen.dev no lo tiene.
- [x] Exportación HTML que respeta los enlaces del prototipo.
- [x] MCP para que el agente cree y lea los enlaces.
- Evidencia y límites: [estado 9.1](docs/sprint9-status.md), [aceptación](docs/sprint9-acceptance.md) y [revisión](docs/sprint9-review.md).
  Typecheck, 3909/3909 pruebas, cuatro escenarios aislados y Preview real aprobados dentro del alcance documentado.
  Bundle inicial 633057/675840 bytes gzip. Implementación guardada en 9b0bfc3; no acredita Electron empaquetado ni Safari/Firefox.

### 9.2 Motion · `core` `editor` `export` · L · implementado localmente (spec 041, 9b0bfc3)
- [x] Línea de tiempo con keyframes y easing por propiedad (Figma Motion, Jitter, Rive).
- [x] Exportar a video (MP4/WebM), GIF y Lottie.
- [Estado y límites](docs/sprint9-motion-status.md), [aceptación](docs/sprint9-motion-acceptance.md) y [revisión Astra](docs/sprint9-motion-review.md).
  Typecheck, 3919/3919 pruebas, tres escenarios Motion y cuatro regresiones 9.1 aprobados; cuatro descargas UI
  reproducidas independientemente en Preview. Bundle 635026/675840 bytes gzip. Lottie complejo usa raster con aviso.

### 9.3 Estados interactivos · `core` `editor` · M · cerrado localmente (spec 042, 9b0bfc3)
- [x] Hover, pressed y focus de componentes visibles en el modo jugar (Framer, variantes interactivas de Figma).
- [Estado](docs/sprint9-states-status.md), [aceptación](docs/sprint9-states-acceptance.md) y [revisión Astra](docs/sprint9-states-review.md).
  Typecheck, 3928/3928 pruebas, ocho escenarios aislados y Preview independiente aprobados dentro del alcance documentado.
  Bundle inicial 636774/675840 bytes gzip. HTML conserva la base y avisa que estos estados solo funcionan en Jugar.

---

## Sprint 10 · Web y responsive (P2)

### 10.1 Breakpoints · `core` `editor` `export` · L · cerrado localmente (spec 043, 0bced3b)
- [x] Un frame web con desktop, tablet y móvil; los cambios del principal se heredan y cada breakpoint pisa lo suyo (Figma Sites, Framer, Webflow).
- [x] Estilos de texto y componentes con valores por breakpoint; exportación con media queries y clases Tailwind responsive.
- [Estado](docs/sprint10-responsive-status.md), [aceptación](docs/sprint10-responsive-acceptance.md) y [revisión](docs/sprint10-responsive-review.md).
  3942/3942 pruebas, typecheck, exportaciones React/Tailwind compiladas y QA local aprobados.
  Bundle 637994/675840 bytes gzip. Geometría/pintura de path/polygon/star conserva la base; límites documentados.

### 10.2 Publicar · `server` `export` · M · salida local implementada (spec 044, 0bced3b)
- [x] Publicar como sitio estático local: Código descarga `index.html`; `jav_export_site` crea una carpeta nueva. Recursos incorporados, responsive, copia fija y guardas de exportación.
- [ ] Más adelante: publicar con enlace de Internet (Figma Sites, Framer, Paper).
- [Estado y evidencia](docs/sprint10-site-status.md). Typecheck y 3949 pruebas aprobadas; QA aislada del editor, MCP stdio real y archivo offline a 1440/768/390 px. Revisión corrige notas anidadas y respuestas obsoletas al cambiar selección.

### 10.3 Código en el canvas · `core` `editor` `server` · L · cerrado localmente (spec 045, 0bced3b)
- [x] «Code layers»: React/TSX real en Chrome aislado, superficie interactiva en el canvas, preview temporal y guardado explícito de PNG. Imports React cerrados; sin red ni archivos.
- [x] Nodo de código: script que genera nodos editables en un batch deshacible, con revisión fijada y validación de salida. Ejecución explícita, sin timers que escriban el documento.
- [Estado, evidencia y límites](docs/sprint10-code-status.md). Typecheck y 3973 pruebas; QA de React/inputs/cola/cancelación, MCP stdio con imágenes, regresiones 10.1/10.2 y compilaciones desktop/CLI/VSIX. React exporta la última vista raster guardada; no DOM ni comportamiento ejecutable. Sin nueva certificación nativa de Electron/Safari/Firefox.

### 10.4 Shaders · `core` `editor` `export` · M
- [x] Sombreadores como relleno: doce superficies generadas (malla, aurora, humo, mármol, metal líquido, seda, ondas, curvas de nivel, agua, tinta, semitono, holograma), también para agentes.
- [ ] Sombreadores animados y como efecto sobre una capa y sus hijas.

---

## Sprint 11 · Handoff para desarrolladores (P2)

### 11.1 Modo dev · `editor` · M
- [x] Medidas, specs y CSS/Tailwind al pasar el cursor; estado «listo para dev» por frame (Figma Dev Mode, Penpot Inspect). Complementa 4.2. · cierre local en `0da66a5`.
- [x] Anotaciones atadas a capas que se mueven con el diseño y se ocultan según el zoom (Figma Dev Mode). S · cierre local en `0da66a5`.

### 11.2 Comparar versiones · `core` `editor` · M
- [x] Diferencias entre dos versiones o entre antes y después de un encargo, en visual y en código (Figma compare changes). Clave con varios agentes tocando el documento. · cierre local en `0da66a5`; versiones nombradas antes/después.

### 11.3 Conexión con el repo · `core` `server` `export` · M–L
- [x] Sincronización bidireccional de variables con `globals.css`, Style Dictionary y tokens W3C (Penpot tokens, Tokens Studio). · intercambio explícito por editor/CLI en `0da66a5`, formatos y límites en spec 048.
- [x] Code Connect: mapear componentes de Jav a los del repo para que la exportación React los use (Figma Code Connect). L · cierre local en `0da66a5`.

Evidencia original del Sprint 11: `docs/sprint11-status.md`. Integración con 10/12 y verificación conjunta: `docs/sprints-10-12-integration.md`; sin aceptación nativa adicional.

---

## Sprint 12 · IA y agentes (P2)

Cierre original en `a1ad478`, desde el Sprint 9. [Estado y evidencia](docs/sprint12-status.md) · [Revisión completa](docs/reviews/sprint12/README.md). Sus 3969 pruebas y aceptación Codex fueron ampliadas por la [verificación conjunta de Sprints 10–12](docs/sprints-10-12-integration.md). Solo OpenAI; sin publicación remota.

### 12.1 Comentarios que el agente resuelve · `core` `editor` `server` · M
- [x] Comentarios anclados a capas o puntos del canvas; el agente los lee, los resuelve y responde (Magic Patterns, Figma agent). · `a1ad478`

### 12.2 Del boceto al diseño · `editor` `server` · M
- [x] Dibujar a mano o pegar una captura y que el agente la convierta en capas editables (tldraw «make real», Figma Make). · `a1ad478`

### 12.3 Auditoría · `core` `server` · M
- [x] Revisión automática de contraste, accesibilidad, tokens sin usar e inconsistencias, con arreglos propuestos; apoyada en el Crítico (Stark, lint de Figma). · `a1ad478`

### 12.4 Marca y contenido · `server` `core` · S–M
- [x] Guía de marca (paleta, tipos, estilo) desde un logo o una URL; se guarda como estilo de 2.4 (Framer agent, Pitch Agent). · `a1ad478`
- [x] Contenido realista: textos, datos falsos coherentes y avatares ilustrados editables (Content Reel). S · `a1ad478`
- [x] Localizar un diseño: variantes por idioma y aviso estimado de textos que no caben, con revisión visual del agente (Framer). Baja prioridad. · `a1ad478`
- [x] Redimensionar mágico: un diseño a varios formatos (post, story, banner), escala proporcional editable y advertencias para instancias/layout (Canva Magic Resize, Figma Buzz). · `a1ad478`

---

## Sprint 13 · Colaboración (P3)

Integrado con Sprint 14; contratos conjuntos y evidencia en `docs/sprints-13-14-integration.md`.

- [x] Multijugador humano: varias personas en el mismo documento con cursores y selección (Figma, Penpot, Pitch). L · `e43c57f`
- [x] Ramas de documento: crear, revisar y fusionar (Figma Branching, Abstract). L · `e43c57f`
- [x] Plugins de terceros con API pública y permisos acotados (Figma, Penpot, Framer). L, baja prioridad: superficie de seguridad nueva. · `e43c57f`
- [x] Analíticas de un enlace compartido: vistas y tiempo por frame (Pitch, DocSend). Depende de «Compartir por enlace» (Sprint 7). Baja prioridad. · `e43c57f`

Cierre **local** en `e43c57f`, specs 054–057. Multijugador y enlaces conservan 127.0.0.1: sin LAN/Internet ni hosting. 4128/4128 pruebas, TypeScript, bundle y QA con dos editores Chrome reales aprobados; revisión corregida. Evidencia y límites nativos en [docs/sprint13-status.md](docs/sprint13-status.md).

---

## Sprint 14 · Editor+ (P1–P3)

Cierre local de las cuatro capacidades restantes en `bc0efc5`, rama `t3/sprint-14-editor-capabilities`. Revisión OpenAI y 15 hallazgos corregidos; 4110/4110 pruebas con entorno aislado y ajuste HTTP documentado, typecheck, siete estados UI y exportaciones reales aprobados. Evidencia y límites en `docs/sprint14-status.md`. Integración conjunta y sincronización de ramas documentadas en `docs/sprints-13-14-integration.md`.

- [x] Paleta de comandos ⌘K / Ctrl+K para buscar y ejecutar acciones del editor, con atajos y disponibilidad contextual · hecho localmente en 32f0e28.
  - Implementada y revisada en 32f0e28: `editor/features/commands` (⌘K / Ctrl+K y botón «Buscar acciones» de la barra superior). Catálogo: herramientas, deshacer/rehacer, selección, edición y organización, vectores, máscaras, recorte e imágenes, componentes (con slots, variantes y propiedades cuando aplican), vista, páginas, presentar, paneles, documentos, importar, exportar, assets, ajustes y atajos; disponibilidad y motivos del menú contextual (`buildMenu`), revalidada al ejecutar. Fuera, a propósito: gestos continuos (arrastrar, rueda, mover con flechas), modos con teclas propias (recorte, trazado, texto, presentar) y acciones con parámetros del Inspector (alinear, tamaños, variables). Revisión aplicada: un solo orden visible para flechas, hover, aria y Enter (`visibleResults`); acciones de páginas (nueva, renombrar, duplicar, borrar con confirmación, mover) y «Editar texto» comparten el código del panel y de Enter; navegación de páginas solo entre las visibles. Estados nuevos de `ui-shots`: `commands-order`, `-pages`, `-edit-text`, `-new-document`, `-export`.
  - Validación final: typecheck limpio, **3.222/3.222** pruebas; 13 estados de comandos y 7 del panel Páginas comprobados. Revisión `20261105-final-commands-inline`: corregidos el bloqueo del botón durante recorte/trazado y los nombres accesibles de grupos; regresiones de UI en `.factory/shots/20261105-192629/` (7 estados aprobados; la aserción de nombre accesible tenía un error del harness) y repetición corregida de `commands-open` en `.factory/shots/20261105-192807/`, sin errores ni fallos. Sin push ni publicación.
- [x] Tablas como nodo nativo, con filas y columnas editables (FigJam, Penpot). M · `bc0efc5`
- [x] Gráficos enlazados a datos (CSV/JSON → chart), sobre los kits de charts de Arc (Pitch, Canva). M · `bc0efc5`
- [x] Dibujo libre: lápiz, pincel y texto en trayecto (Figma Draw, Sketch). M, baja prioridad. · `bc0efc5`
- [x] Minimapa y vista general del documento (Miro, tldraw). S, baja prioridad. · `bc0efc5`

---

## Sprint 15 · Registries de shadcn como kits sincronizados (P2)

**Objetivo:** pegar la dirección de un registry de shadcn de terceros, explorar sus componentes e importarlos automáticamente como un kit reutilizable de Jav; mantener el vínculo con el origen y sincronizar sus actualizaciones sin perder personalizaciones. No requiere copiar archivos ni configurar un proyecto React a mano. Cierre local del 20 de noviembre de 2026; no forma parte del cierre del Sprint 6.

**Cierre:** `a798fd7`, `2cbbb48`, `1a9691f`, `ad96ce7` y `f0bac61` (empaquetado nativo). Typecheck, 4346 pruebas, 19 controles E2E UI/MCP, diez capturas y runtime empaquetado fuera del repo aprobados. Compatibilidad parcial explícita para proveedores complejos. Actualización del 23 de noviembre: integrado en master y aceptación Electron macOS arm64 con 21 controles y registry HTTPS real; [evidencia nativa](docs/sprint15-desktop-acceptance.md). Evidencia y límites: [estado del sprint](docs/sprint15-status.md) y [matriz](docs/sprint15-compatibility.md).

**Referencias:** [índice oficial](https://ui.shadcn.com/llms.txt), [registries](https://ui.shadcn.com/docs/registry), [registry.json](https://ui.shadcn.com/docs/registry/registry-json), [registry-item.json](https://ui.shadcn.com/docs/registry/registry-item-json), [namespaces](https://ui.shadcn.com/docs/registry/namespace) y [autenticación](https://ui.shadcn.com/docs/registry/authentication). Contrato de compatibilidad fijado el 2026-11-20; snapshots oficiales y hashes en `tests/fixtures/registries/sources.json`.

**Dependencias:** kits e iconos (5.4), componentes/slots/variantes (5.1–5.2), librerías compartidas y actualización de vínculos (5.3). Un registry distribuye código, estilos y dependencias: descargar su JSON no equivale a convertirlo en capas editables. El sprint incluye esa conversión y su validación visual. La sincronización es del registry hacia Jav; no publica cambios locales al registry.

### 15.1 Conectar y explorar registries · `server` `editor` · M
- [x] Añadir «Librerías › Importar registry de shadcn…»: pegar URL de catálogo o de un elemento, comprobarla, mostrar nombre, autor/origen, categorías, componentes y estado de compatibilidad.
- [x] Registrar varios orígenes y sus namespaces; admitir plantillas de URL con `{name}` y elementos `@namespace/nombre`. Resolver nombres simples conforme al registry oficial, sin confundirlos con elementos del proveedor actual.
- [x] Leer el catálogo publicado cuando exista (incluidas referencias/paginación admitidas por el contrato); si el proveedor solo publica elementos individuales, importar por URL sin afirmar que se descubrió toda su biblioteca.
- [x] Añadir búsqueda, selección de componentes o kit completo, miniaturas, detalles de dependencias y estimación del trabajo antes de importar. Estados de URL inválida, vacío, carga, error, reintento y cancelación.
- [x] Configurar tokens de registries privados desde Ajustes, opcionales, guardados fuera del documento y sin devolverse a agentes, exportaciones ni registros. Explicar qué origen los recibe y permitir reemplazar/borrar; no exigir variables internas al usuario.

### 15.2 Resolver el contenido y sus dependencias · `core` `server` · L
- [x] Validar `registry.json` y `registry-item.json` como entrada no confiable: tipos, archivos, tamaños y campos soportados. Diferenciar UI/bloques/páginas/temas de hooks, utilidades, archivos y código de servidor que no producen un componente visual por sí solos.
- [x] Resolver `registryDependencies` transitivas entre nombres, namespaces y URLs; detectar ciclos, referencias ausentes, duplicados y colisiones. Tratar `dependencies` y `devDependencies` de paquetes como dependencias de compilación, no como componentes de Jav.
- [x] Resolver fuentes y assets, aliases y `files.path`/`target`, `cssVars` claro/oscuro/tema, CSS y configuración Tailwind según compatibilidad. Los destinos de archivos del registry nunca son rutas de escritura autorizadas en el proyecto o equipo del usuario.
- [x] Guardar un manifiesto de origen por elemento: URL canónica, namespace/nombre, hash del contenido y de sus dependencias, revisión cuando el proveedor la ofrezca, fecha y versión del conversor. No depender de que el registry publique versiones semánticas.
- [x] Aplicar permisos de red, límites y protección SSRF a todas las descargas y redirecciones. Credenciales limitadas al origen autorizado; no reenviarlas a dependencias de terceros. No cargar rutas locales ni ejecutar instrucciones de `docs`, scripts de instalación o `envVars` del registry.

### 15.3 Convertir a componentes editables de Jav · `core` `server` · L
- [x] Definir y probar la matriz de compatibilidad React/TSX, Tailwind, primitivas y dependencias habituales; clasificar cada elemento como compatible, parcial o no compatible, con motivo concreto.
- [x] Implementar conversión de estructura, layout, tipografía, rellenos, iconos y assets a nodos nativos; mapear tokens a variables con prefijo del kit, temas claro/oscuro, componentes reutilizables, variantes, propiedades y slots cuando puedan inferirse de forma fiable.
- [x] Compilar y renderizar las muestras necesarias en un entorno desechable aislado del servidor, editor, documentos y secretos del usuario, con límites de CPU/memoria/tiempo y red controlada. No ejecutar código importado dentro del proceso de Jav ni instalar dependencias en el repositorio principal.
- [x] Resolver props y datos de demostración mínimos de forma reproducible. Mostrar qué estados interactivos, animaciones, hooks o integraciones de servidor no se trasladan al canvas; no presentar una captura raster como componente editable ni inventar soporte.
- [x] Presentar original y resultado lado a lado, advertencias y elementos omitidos. Permitir importar los compatibles, revisar los parciales y cancelar sin modificar documentos; conservar el resultado previo si una nueva conversión falla.

### 15.4 Instalar y utilizar como kit · `core` `server` `editor` · M–L
- [x] Guardar el kit convertido en el catálogo de librerías del usuario, reutilizando las unidades, dependencias, hashes y vínculos existentes de 5.3. Evitar un segundo sistema incompatible de librerías.
- [x] Insertar componentes desde Librerías por clic o arrastre, con IDs únicos, referencias resueltas y un lote atómico deshacible por inserción. Reimportar el mismo origen/revisión no duplica kits, variables ni componentes.
- [x] Conservar procedencia, atribución y licencia cuando esté disponible; indicar cuando no esté declarada. Mantener el código original como fuente de conversión separada del documento de diseño.
- [x] Verificar que los componentes importados se editan, duplican, guardan, reabren y exportan como el resto de Jav, sin necesitar el registry en línea para utilizar lo ya importado.

### 15.5 Sincronización automática y conflictos · `core` `server` `editor` · L
- [x] Mantener vínculo registry → kit → documentos consumidores. Configuración por registry: buscar actualizaciones automáticamente, aplicar actualizaciones compatibles automáticamente o solo avisar; botón «Sincronizar ahora» y opción de pausar/fijar una revisión.
- [x] Consultar cambios al abrir la biblioteca y periódicamente mientras Jav esté abierto, con caché/ETag cuando exista, intervalos y reintentos acotados. Sin demonio adicional ni descargas infinitas cuando el proveedor falla.
- [x] Comparar por contenido y dependencias; reconvertir solo lo afectado. Una revisión idéntica no cambia el documento ni crea historial. Validar el kit nuevo antes de sustituir la versión utilizable.
- [x] Hacer fusión de tres versiones (origen importado, origen nuevo y cambios locales): aplicar automáticamente cambios sin conflicto y conservar overrides de instancias. Si hay conflicto, ofrecer conservar local, aceptar origen o mantener ambas copias, con vista previa.
- [x] Detectar eliminaciones, cambios incompatibles, dependencias nuevas y renombres sin asumir identidades por similitud. No borrar componentes usados ni sobrescribir diseños silenciosamente; bloquear la aplicación automática de esos cambios hasta resolverlos.
- [x] Aplicar cada actualización de documento de forma atómica y deshacible, coordinada con agentes y otras ediciones. Informar progreso por documento; un fallo no deja referencias rotas ni obliga a revertir documentos ya actualizados correctamente.
- [x] Permitir volver a una revisión anterior, desconectar el origen conservando el kit local y eliminar una suscripción sin borrar componentes usados. Mostrar última sincronización, revisión instalada, cambios disponibles, conflictos y errores.

### 15.6 Integración con agentes · `server` `editor` · M
- [x] Exponer por MCP catálogo conectado, compatibilidad, procedencia, estado de sincronización y vista previa de cambios; importar/actualizar con permisos explícitos y las mismas guardas que la interfaz.
- [x] Reutilizar `jav_library` y las operaciones de kits cuando corresponda; añadir herramientas nuevas solo para capacidades que no cubran los contratos actuales. Respetar zonas, modo plan, solo lectura y límites de los grupos.
- [x] Documentar cómo un agente encuentra e inserta un componente importado y cómo interpreta advertencias; las claves y el código remoto no se convierten en instrucciones privilegiadas del agente.

### 15.7 Validación y cierre · `tests` `scripts` · L
- [x] Fixtures reproducibles: registry oficial y al menos dos de terceros con arquitecturas distintas; catálogo completo y URL individual, dependencias cruzadas, autenticación simulada, temas y bloques compuestos. Comprobar licencias y disponibilidad antes de elegir los ejemplos reales.
- [x] Pruebas de esquema hostil, SSRF, rutas, scripts, límites, ciclos, cancelación, desconexión, reinicio y secretos; compilación aislada sin acceso al proyecto ni a credenciales del usuario.
- [x] Pruebas de fidelidad visual y editabilidad, variables/variantes/slots, persistencia, exportación y deshacer. Componentes parciales o no compatibles quedan identificados, nunca contabilizados como conversiones completas.
- [x] Pruebas de sincronización: sin cambios, actualización transitiva, edición local, conflicto, eliminación usada, actualización concurrente, rollback y caída del proveedor; comprobar ausencia de duplicados y pérdida de datos.
- [x] E2E en editor: pegar URL → previsualizar → importar kit → insertar y editar → detectar revisión nueva → sincronizar → resolver conflicto → deshacer. Validar el mismo flujo permitido por MCP.
- [x] Cerrar solo con `npm run typecheck`, suite completa y capturas/E2E aprobados, matriz de compatibilidad publicada, límites explicados y commits enlazados. No cerrar con solo descargar JSON o renderizar una demo externa.

---

## Sprint 16 · Equipo de agentes coordinado y presencia en frames (P1)

Cierre local del 19 de noviembre de 2026: núcleo `9f3b37d`, integración y correcciones `81585b7`, aceptación `54c8710`. Las 33 tareas siguientes quedan completadas con esos commits. Typecheck, 4202 pruebas, 14 capturas y aceptación real UI/MCP con Codex aprobados, incluyendo parada activa, reinicio limpio, reanudación, corrección, respuestas del coordinador, deshacer y archivo. Evidencia y límites en `docs/sprint16-status.md`.

**Objetivo (2026-11-06):** pedir un resultado en lenguaje natural y que un orquestador forme el equipo, asigne nombres y trabajos, coordine agentes realmente en paralelo y entregue un resultado integrado. Si la persona pide trabajar en el mismo frame, todos colaboran sobre ese frame; no se crean pantallas o variantes por defecto. Mostrar claramente qué frame está atendiendo cada agente. Priorizar este sprint antes de ampliar integraciones de registries (Sprint 15).

**Punto de partida verificado:** `MultiLaunch` y `parseLaunchSpec` exigen `part` por agente en modo `split`; `launcher` crea contenedores por trabajador con `planContainers`. Ya existen reserva de nombres, presencia por RPC, colores, zonas y checkpoints: reutilizarlos, sin confundir lanzar varios procesos con orquestar. El resaltado actual tiene cursores, contornos de zonas y bordes para algunas lecturas; falta indicar de forma consistente la actividad sobre el frame. Este sprint no se marca como un arreglo cosmético del formulario.

### 16.1 Un solo encargo, configuración automática · `editor` `core` · M
- [x] Sustituir la configuración obligatoria por agente por un flujo simple: objetivo común, destino inferido de la selección y «Iniciar equipo». No exigir nombres, subtareas, roles, modelos individuales ni elegir entre repartir/comparar/variantes para un encargo normal.
- [x] Asignar nombres aleatorios únicos y colores estables automáticamente, reutilizando el banco existente. Conservarlos al reanudar y evitar colisiones con hilos activos; nombre visible e identidad interna no deben confundirse ni afectar permisos.
- [x] Elegir automáticamente número de trabajadores, roles y proveedores disponibles según el encargo y los límites configurados. Cantidad máxima, presupuesto y preferencias de modelo quedan como opciones avanzadas, no como requisitos. Un trabajo pequeño puede resolverse con un agente.
- [x] Inferir «colaborar sobre este frame» cuando hay un destino seleccionado o mencionado. Mostrar el destino de forma clara; preguntar únicamente si hay ambigüedad real o falta información necesaria, nunca pedir al usuario que reparta el trabajo.

### 16.2 Orquestador con responsabilidad sobre el resultado · `core` `server` · L
- [x] Crear un coordinador que lea el objetivo y el documento, produzca un plan estructurado con tareas, dependencias, criterios de terminado y responsables, y lo valide antes de iniciar trabajadores. Rechazar planes que contradigan el destino o los permisos del encargo.
- [x] Lanzar simultáneamente tareas independientes y ordenar solo las dependientes o incompatibles. El coordinador adapta el reparto al progreso real, resuelve bloqueos y reúne los resultados; no se limita a generar varios prompts y abandonarlos.
- [x] Mantener un estado compartido de tareas y decisiones: pendiente, ejecutando, esperando dependencia, bloqueada, revisando, completada o fallida. Ninguna tarea se considera completada solo porque terminó el proceso.
- [x] Hacer revisión e integración finales sobre el documento resultante: coherencia visual, componentes y variables compartidos, objetivo cumplido y ausencia de duplicados. El coordinador entrega un único resumen con resultados y pendientes comprobados.

### 16.3 Colaboración real dentro del mismo frame · `core` `server` · L
- [x] Fijar documento, página y frame objetivo por encargo. Colaborar reutilizando nodos y secciones existentes; no crear un frame por agente ni duplicar la pantalla salvo que el objetivo lo requiera explícitamente.
- [x] Repartir permisos sobre subárboles y operaciones compatibles dentro del frame común. Dos agentes pueden editar zonas distintas simultáneamente; cambios compartidos de layout, tamaño del padre, orden, variables o componentes tienen un responsable o una coordinación explícita.
- [x] Resolver conflictos sobre el mismo nodo/propiedad, eliminaciones, reordenamientos y cambios de ancestros con comprobaciones del estado vigente antes de confirmar. Releer y replantear cuando haya cambios; nunca ganar por «última escritura» ni sobrescribir silenciosamente lo que hizo la persona.
- [x] Hacer cumplir el reparto y sus cambios en el servidor/RPC, además de las herramientas y prompts. Sustituir el supuesto «un trabajador = un contenedor exclusivo» sin desactivar las guardas actuales; no otorgar escritura irrestricta para simular colaboración.
- [x] Si la persona cambia de página, documento o selección mientras trabaja el equipo, mantener el destino original. Si el objetivo desaparece o deja de ser válido, detener/replanificar con un estado claro en vez de crear pantallas sustitutas automáticamente.

### 16.4 Comunicación y replanificación · `core` `server` · L
- [x] Dar a trabajadores y coordinador un canal estructurado para comunicar avances, resultados, decisiones compartidas, solicitudes y bloqueos. No depender de que el usuario copie respuestas entre chats ni de que los procesos compartan memoria implícitamente.
- [x] Incluir en cada tarea el contexto relevante del documento y decisiones vigentes; propagar cambios de contratos entre tareas (p. ej. componente o espaciado común) sin reenviar conversaciones enteras ni exponer razonamiento interno.
- [x] Permitir que un trabajador pida información o ayuda al coordinador y que este reasigne tareas fallidas, ajuste dependencias o reduzca paralelismo. Acotar rondas, mensajes, tiempo y reintentos para evitar bucles y duplicar trabajo.
- [x] Un mensaje nuevo del usuario corrige el objetivo del equipo: el coordinador cancela o actualiza encargos afectados y preserva los resultados válidos. «Detener equipo» detiene también coordinador, revisión y tareas pendientes; ningún hijo inicia equipos recursivos sin autorización.

### 16.5 Presencia visual sobre frames · `server` `editor` · M
- [x] Resaltar el frame objetivo con borde/halo o sombreado suave del color del agente mientras lo atiende, incluso si la operación afecta a un descendiente. Mostrar nombre automático y estado breve; distinguir editar, leer/revisar y esperar cuando haya evidencia para ello.
- [x] Basar la presencia en tareas vigentes y eventos reales del servidor; no simular operaciones durante una espera ni mantener un frame «trabajando» después de terminar, cancelar, fallar o desconectarse. Aplicar caducidad a presencia de clientes externos sin estado de tarea.
- [x] Con varios agentes en el mismo frame, mostrar un indicador combinado y sus participantes; permitir identificar sus áreas sin superponer sombras opacas ni mensajes ilegibles. No depender únicamente del color.
- [x] Mantener selección, tiradores y contenido legibles en Claro/Oscuro, a distintos niveles de zoom y con frames girados o recortados. Respetar reducción de movimiento; sin parpadeo ni captura de eventos del puntero. El efecto es un overlay del editor y no aparece en capturas/exportaciones del diseño.

### 16.6 Seguimiento, recuperación y compatibilidad · `core` `server` `editor` · L
- [x] Mostrar un encargo de equipo con objetivo, destino, plan resumido, participantes automáticos, progreso y bloqueos. Los chats individuales siguen accesibles para inspección, pero no son una carga de gestión para el usuario.
- [x] Mantener «comparar alternativas/variantes» como intención explícita separada de colaborar. Solo ese flujo crea copias para elegir; conservar los grupos e historiales antiguos y sus permisos sin reinterpretarlos como equipos coordinados.
- [x] Integrar autoría y checkpoints: conservar quién cambió cada unidad y permitir deshacer el encargo del equipo sin borrar ediciones posteriores de la persona u otros agentes. Mostrar conflictos de reversión y aplicar la reversión autorizada en un lote atómico.
- [x] Persistir objetivo, tareas, asignaciones y decisiones necesarias para recuperar el encargo. Tras reiniciar, identificar procesos interrumpidos y ofrecer reanudar desde el estado real; no duplicar tareas ni afirmar que un proceso antiguo sigue vivo.
- [x] Contabilizar coordinador, trabajadores y revisión dentro de límites de procesos, uso y presupuesto. Si falta un proveedor o cuota, informar y usar únicamente alternativas permitidas; paralelismo observable, no una promesa de que toda tarea se puede ejecutar a la vez.
- [x] Dar paridad a editor y MCP para lanzar un objetivo coordinado, consultar estado, enviar una corrección y detener, con los mismos permisos y límites. Críticos y modo plan permanecen de solo lectura.

### 16.7 Validación y cierre · `tests` `scripts` · L
- [x] E2E principal: seleccionar un frame existente → describir un objetivo → iniciar sin nombres ni subtareas manuales → comprobar al menos dos trabajadores ejecutando tareas independientes en intervalos solapados → resultado integrado en el mismo frame, sin copias ni contenedores artificiales.
- [x] Probar comunicación necesaria entre tareas, dependencia bloqueada, corrección del usuario, reintento, cancelación y recuperación. El cierre comprueba el resultado en el documento y la revisión del coordinador, no solo estados «idle».
- [x] Probar conflictos entre agentes y ediciones humanas sobre nodos compartidos, propiedades del padre, variables, componentes y borrados. Verificar rechazo fuera del ámbito, ausencia de pérdida de datos y deshacer del equipo con conflictos reales.
- [x] Probar nombres únicos/estables, límite global con coordinador y juez, proveedor no disponible y fallo parcial de lanzamiento; no dejar procesos, permisos o presencia huérfanos.
- [x] Capturas y flujos reales: un agente y varios sobre el mismo frame, lectura/edición/espera, cambio de página, error y parada, claro/oscuro y movimiento reducido; verificar que overlays no se exportan. Comparar la experiencia de referencia solicitada sin afirmar equivalencia solo por CSS.
- [x] Ejecutar typecheck, suite completa, E2E del editor y MCP y una ejecución real coordinada con los proveedores configurados. Fixtures demuestran contratos; no sustituyen la evidencia de que el orquestador divide, comunica, integra y termina. Registrar commits y cerrar únicamente después de esa validación.

---

## Mejoras internas · 2026-11-30

- [x] Recuperación explícita de colas, checkpoints y orquestación, sin replay de resultados inciertos y conservando cambios humanos (`cd097a2`, ajustes de revisión en `b072dee`).
- [x] Evidencia de entrega vinculada a raíces/revisiones reales, recibo del renderer y diagnósticos de turnos sin contenido privado (`b072dee`).
- [x] Criterio contextual y benchmark repetible con casos de edición, contratos de preservación y separación de métricas objetivas/subjetivas (`d0097d7`).
- [x] Previsualización temporal de propuestas de trabajadores, sin confirmar cambios, con permisos de propiedad y render aislado sin red (`b072dee`).
- [x] Rebuild con identidad de fuentes/recursos/artefacto y readiness de la conexión nativa específica (`8052e35`, ajustes de revisión en `b072dee`).
- [x] Fixtures de agentes separados, QA de recuperación/evidencia, parser acotado y smoke MCP protegido contra ejecución de modelos reales (`3980757`).

Verificación local: typecheck, 4735 pruebas, lint sin errores, QA visual de paneles/recuperación, renderer temporal real y smoke MCP. La revisión independiente produjo cinco hallazgos, corregidos con regresiones. Los benchmarks con modelos reales no se usaron para afirmar una mejora estética, y no se certifica pérdida de alimentación ni otras plataformas mediante fixtures.

## Rendimiento y arrastre · 2026-11-30

- [x] Conservar el frame seleccionado al arrastrar sobre su contenido, mantener preview ante cambios ajenos y cancelar gestos obsoletos/captura perdida (`133dc20`).
- [x] Reutilizar cajas de culling cuando solo cambia color de texto, con comparación B/C/C/B y evidencia acotada al workload (`faa36fa`).
- [x] Corregir el borde que seguía al frame con un cuadro de retraso: geometría React confirmada antes de paint y regresión temporal en cada cuadro, incluidos zoom y CPU ralentizada (`a0d1adb`). Typecheck, 4743 pruebas, lint sin errores, bundle y cuatro capturas de regresión pasan.
- [x] Corregir cinco fallos de creación/reordenación: Escape no cancelaba, cambios de página/documento guardaban en el destino equivocado y una reordenación obsoleta revertía la reubicación ajena (`47e3950`). Typecheck, 4745 pruebas, lint sin errores, bundle, tres capturas y harnesses de ciclo (12/12) y contorno (13/13) pasan. Alcance en `docs/qa/canvas-gesture-lifecycle.md`.

Verificación: typecheck, 4743 pruebas aprobadas, lint sin errores (157 advertencias existentes), bundle dentro de topes, QA de arrastre 10/10 y cuatro estados de capturas del canvas. Resultado y próximos candidatos de investigación: `docs/optimize/2026-11-30-drag-performance.md`.

## Selección múltiple · 2026-12-01

- [x] Consolidar todas las ramas y 13 worktrees en `main`: benchmarks p99 (`73ba53d`), conciliación de Sprint 6 con guías numéricas/recorte (`7335071`), correcciones de revisión de agentes (`e4ba98d`) y acceso a marcas de guías junto a la barra (`994aae5`). Historial de PR #1/#2 incorporado en `a45a420`. Inventario, decisiones y validación en `docs/integration/2026-12-01-all-branches.md`.

- [x] Eliminar el bloqueo al enviar prompts con diez frames: captura DOM/CSS compartida, PNG asíncrono, plazo cancelable y protección del borrador/contexto (`befb989`). 4775 pruebas y typecheck aprobados; comparación controlada 2572,7 → 249,2 ms conservando imagen, captura nativa 172,7 ms. Evidencia y límites en `docs/optimize/2026-12-01-prompt-send.md`.

- [x] Investigar con tres agentes y perfilar selección/recuadro en copia privada del documento real; eliminar DFS repetidos, reutilizar expansiones inmutables y compartir la comprobación de ciclos por consulta (`506c68b`). Revisión independiente y 4758 pruebas aprobadas; typecheck, lint sin errores, bundle y regresiones de arrastre/cancelación pasan. Comparación y límites en `docs/optimize/2026-12-01-multi-selection.md`.

## Calidad continua y diagnóstico · 2026-12-02

- [x] CI interactiva separada con Chrome fijo, fixture sintético y límites de selección/recuadro/envío; proveedores falsos y captura obligatoria (`7eba03c`).
- [x] Diagnóstico local por UUID desde preparación/captura/subida hasta ACK y primera respuesta, con tiempos del servidor separados y sin contenido privado (`7eba03c`).
- [x] Corpus de siete skills versión 2, ejemplos ejecutables, contratos de preservación y comparación controlada con 18 muestras reales completas (`7eba03c`). No se declara superioridad estética a partir de estas muestras.
- [x] Arrastre nativo del paquete: 13/13, 48 cuadros con movimiento y contorno sin desviación; actualización de notas de integración antiguas (`7eba03c`).

TypeScript, 4812 pruebas, lint sin errores, bundle y QA visual local aprobados. Revisión independiente completada y hallazgo corregido. Evidencia y límites: `docs/agents/quality-readiness-2026-12-02.md`.

## Captura web en vivo · spec 066 fases 0 y 1 (2026-12-04, 401e622)

Spec `docs/specs/066-captura-web-en-vivo.md`; números en `docs/sprints/performance.md` › «Captura web (spec 066)».

- [x] F0-T1…F0-T5: diez fixtures con regiones y canario, puntuación de píxeles, arnés aislado en 127.0.0.1, `bench/web-capture.ts`, `check-web-capture.ts`, `baseline.v1.json` y paso de `performance.yml` (401e622).
- [x] F1-T1…F1-T9: contratos, lector hostil, árbol compuesto, estilo/texto, `WebTree v2`, `sendRaw` y ayudante, hilo de decodificación, orquestador e integración con reserva a v1 (401e622).
- [x] F1-T10: `--extractor v1,v2,auto` en runner/banco/check, hilo calentado (`snapshotWarmup.ts`), `preferV1` en `auto` por encima de 6000 elementos, una sola validación del árbol v2, `baseline.v2.json` y `budgets.json` v2 calibrados en local (401e622).
- [ ] `budgets.ci.json` sin calibrar: derivado de los locales; falta la primera corrida de v2 en `performance.yml`. Hasta entonces su paso es informativo (`continue-on-error: true`); quitarlo al calibrar.
- [x] Fidelidad: `formulario` puntuaba por debajo de v1 (94,69 frente a 95,28: casillas/radios sin `accent-color`, textarea y `select`) y la región objetivo `pseudo.historial` no mejoraba (97,649 frente a 97,655). Ahora 96,19 frente a 95,28 y 98,137 frente a 97,655 (accent-color, padding y flecha de campos nativos, medio interlineado de los textos; 401e622).
- [ ] Criterios aún sin acreditar en esta tarea: `cli:build`/`desktop:build` con `webSnapshotWorker.mjs` y una importación empaquetada en v2, y los estados de `ui-shots` de 025 con v2.

## Captura web en vivo · spec 066 fase 2 · F2-T14 (2026-12-04, sin commit)

- [x] `scripts/check-live-capture.ts`: captura en vivo en el mismo proceso (`headlessForTests` como parámetro), fantasma, captura, bloqueo del hilo, scroll/foco, peticiones, C6, canario y cookie con «Recordar sesiones»; fixture `liveOnly` `sesion-imagen.html` (imagen solo con la cookie de la página), `liveOnly` en `runner.ts`/`check-web-capture.ts`, paso informativo en `performance.yml`. Números en `docs/sprints/performance.md` › «Captura en vivo (spec 066 · fase 2)».
- [x] Cookie persistente perdida al cerrar: `headedSource.ts` envía `Browser.close` y espera la salida (≤ 2 s, `BROWSER_CLOSE_MS`) antes del `kill` de respaldo en `close`/`release`/`clearData`/`dispose` y al quedarse sin pestañas. `check-live-capture.ts` cierra justo después de la primera visita (sin la espera de 35 s) y la cookie sobrevive; `Cookies` cifrado (sin commit).
- [x] `liveResources.ts` contaba dos veces los bytes (`Content-Length` + cada `dataReceived`): ahora el mayor entre lo declarado y lo recibido. `imagen-3mib` entra por `getResponseBody` (sin commit).
- [x] `tabla` con «Página entera»: el commit cede un turno del bucle (`setTimeout`) entre `webImportOp` y el lote; bloqueo del hilo 12,6 → 7,4 ms p50 con la misma carga (sin commit). Números en `docs/sprints/performance.md`.
- [x] `bench/web-capture.ts` y `record-snapshots.ts` excluyen los fixtures `liveOnly`; `webCommit.capturePageLabel(null)` = sin página nueva (sin commit).
- [ ] **Carril y página nueva sin cablear en la captura en vivo:** `liveExtract.ts` no extrae con los topes del carril y `IMPORT_LANE_ENABLED` sigue en `false` hasta la firma de F3-T4 (`docs/optimize/AAAA-MM-DD-web-import-lane.md`). Hoy `captureRpc` pide `lane: true`, pero `webCommit` lo ignora con el carril apagado: ni topes de 10 000 nodos ni página «Captura · host». Al encenderlo: cablear el carril en `liveExtract`, repetir la revisión de rendimiento (lote + delta ≤ 400 ms, persistencia, memoria del historial y el bloqueo del hilo de D15 con `applyOps` del carril) y la revisión de código de `webCommit` (página nueva, `capturePageLabel`).
- [ ] C6 en `check-live-capture.ts`: en una de cuatro corridas completas del 2026-12-04 el servidor de Jav simulado (4890) recibió 1 petición sin atribuir (los dos `fetch` de la página fallaron con `TypeError` y el registro solo tenía `liveNet:block:jav`); no se repitió en las tres siguientes ni en dos corridas de solo C6 (4890 y 4897). El informe guarda ahora método, Host y user-agent de cada petición (`c6.hits`) para atribuirla si vuelve.
- [ ] `--headed` manual en macOS y Linux (occlusion, foco, cookies cifradas) sin correr; calibrar los umbrales del paso de CI y quitar `--informational-budgets`.

## Captura web · spec 066 fase 3 · F3-T8 medida del escalado (2026-12-04, sin commit)

Números en `docs/sprints/performance.md` › «Escalado de la captura (spec 066 · fase 3)».

- [x] `--simplify on,off` en `runner.ts`, `bench/web-capture.ts` y `check-web-capture.ts` (sin aplanar = servidor aislado e hilo del decodificador con `scripts/web-capture/noSimplifyHooks.ts`, sin superficie en el producto), `--componentize on` con paridad de lo que se pinta (`componentParity.ts`) y fixture de banco `bench/envoltorios.html` (marcado de framework con envoltorios de un solo hijo, 12 tarjetas y 24 filas) (sin commit).
- [x] Aplanar no cambia ninguna puntuación de píxeles (11 fixtures, Δ 0,000 con y sin aplanar; pérdida máx. 0,5) y reduce el árbol web un 42,8 % en `envoltorios` (311 → 178 nodos); en el documento no cambia nada (162 → 162: la conversión ya funde las cajas sin pintura). En `estado-vivo` y `tabla` el árbol baja 1,4 % y 0 %: no tienen envoltorios (la spec ya lo preveía); el ≥ 30 % se cumple solo en la página con envoltorios reales.
- [x] Componentizar no cambia lo que se pinta: 0 discrepancias en los 11 fixtures; en `tabla` 62 nodos difieren < 1 px (firma redondeada a 1 px, máx. 0,66 px en la grabación). `envoltorios`: 1 componente + 11 instancias (162 → 129 nodos); `tabla@2000`: 14 componentes + 550 instancias (1415 → 659).
- [ ] **«`tabla` con 600 filas → 1 + 599» no se cumple:** con el carril apagado el árbol se corta en 1500 nodos (no caben 600 filas) y las filas de `tabla` no comparten firma (estado y textos de anchura distinta): 14 componentes + 550 instancias. Tampoco se agrupan las 24 filas de `envoltorios` (el texto en línea tiene anchura propia). Revisar la firma (texto en línea sin su ancho) antes de dar el criterio por cumplido.
- [ ] **Criterio de 10 000 nodos pendiente:** `IMPORT_LANE_ENABLED = false` (F3-T4 sin veredicto aprobado). Sin carril no hay captura de 10 000 nodos ni página nueva, así que la comprobación de tareas largas > 50 ms (`PerformanceObserver` `longtask`) en el editor del arnés no se ha medido.
- [ ] Presupuestos v2 sin cambios: nodos y puntuaciones medidos idénticos a `baseline.v2.json`. Con carga 5–13, cada corrida del check deja un tiempo distinto fuera de presupuesto (`dialogo` · `editorImport` 1992,9 > 1900 ms y `estado-vivo` 1964,8 > 1850 ms en la primera; `tabla` 3510,1 > 2450 ms en la segunda): no se relajan; repetir `check-web-capture.ts --extractor v2` con la máquina en reposo.

## Captura web · spec 066 fase 4 · endurecimientos de la revisión de 4A (2026-12-04, sin commit)

- [x] `captureNet.ts`: el comentario de `window.open` dice la verdad (sin anuncio → `public`, falla cerrado) y una prueba lo fija; límite de DNS rebinding documentado en C9 de `jav-security` (defensa: 421 por Host y Origin exacto).
- [x] `localFolder.ts`: rechazo de archivos con `nlink` > 1 (enlaces duros), prueba de la guarda `dev`/`ino` entre `lstat` y `fstat`, subcarpetas sensibles de la personal (`SENSITIVE_HOME_DIRS`) y sus descendientes, y 404 documentado y probado para otras mayúsculas en macOS.
- [x] `tests/architecture.test.ts`: `desktop/` solo importa `desktop/`, `src/core` y `src/server`; `src/` no importa `desktop/`.
- [ ] F4-T3: resolver la clase del documento que hace `window.open` y pasarla a `captureNet` (hoy `public`).

## Captura web · spec 066 fase 4 · F4-T8 acreditación con Electron real (2026-12-05, sin commit)

Resultados y números en `docs/sprints/sprint-07-distribution.md` › «Vista de captura integrada · acreditación nativa».

- [x] `scripts/check-desktop-capture.ts` + `scripts/desktop-capture/probe.ts`: sonda con los módulos reales y la app real (`electron .`) aisladas (documentos, `userData`, `JAV_PRIVATE_DIR`, llavero simulado, puertos 4910–4919); 99/102 comprobaciones; `viewRect` → `setBounds` p50 2,5 ms (presupuesto 33 ms) (sin commit).
- [x] DevTools de la vista en blanco: `captureNet` cancelaba su interfaz (`devtools://devtools/…`, misma sesión). Permitida solo esa interfaz (`isDevtoolsFrontend`), con prueba en `tests/desktop/captureNet.test.ts` (sin commit).
- [x] **Escala en pantallas Retina** (resuelto en c530959c y 994d8c68 con `deviceScale`; pruebas en `liveExtract.test.ts`). Hallazgo original: con `devicePixelRatio` 2, `DOMSnapshot.captureSnapshot` da `layout.bounds` en px de dispositivo y el árbol sale al doble («Página entera» 3538 para un documento de 1769; «Elemento» h2 406×22 → 267,2×36; «Lo visible» recorta en CSS un árbol al doble). Normalizar la geometría del snapshot con el `dpr` de `readLayoutMetrics` en `extractV2`/`core/web/snapshot/*` (no son archivos de la fase 4) y comprobar el Chrome con ventana de la fase 2 en Retina.
- [ ] D13 asume que abrir DevTools suelta el depurador: en Electron 44 no lo suelta (la captura sigue funcionando con DevTools abiertas). La reconexión tras un `detach` real funciona (5 ms). Decidir si la UI debe avisar igualmente con DevTools abiertas (hoy no se entera).
- [ ] Sin acreditar aquí: «Abrir carpeta…» de punta a punta en la app (diálogo nativo; `jav-local` sí, en la sonda), captura de una página `jav-local` en la app, y el artefacto empaquetado firmado (`desktop:build`; la acreditación usa `electron .`).

## Captura web · spec 066 · navegador integrado (2026-12-05, rama `feat/066-navegador-integrado`)

- [x] Barra «Busca o escribe una dirección»: dirección o búsqueda (`addressIntent`), buscador en Ajustes (DuckDuckGo por defecto; Google, Bing, Brave Search), URL construida en el servidor (`capture:search`).
- [x] Historial privado solo en memoria (búsquedas y páginas, `origen + ruta`; nunca en disco, decisión tras la revisión cruzada): sugerencias bajo la barra (combobox, ↑/↓, Mayús+Supr), panel «Historial» con quitar y «Borrar historial» en dos clics; «Cerrar sesión y borrar datos» lo vacía.
- [ ] Historial persistente entre sesiones: descartado por ahora (carreras entre servidores con la misma carpeta privada sin candado del sistema); retomarlo solo con exclusión ligada al proceso.
- [x] «Elegir elemento»: resaltado con tamaño (overlay de Chromium), Esc en la página cancela (`pickEscape`), el elegido queda resaltado (se quita antes de capturar) y «Elemento padre» sube un nivel (`capture:parent`).
- [x] Estados de carga y fallo de carga de la vista (`loading`/`loadError`: «Sin conexión a internet…», «No se pudo cargar la página…»).
- [ ] Modo navegador (Chrome con ventana): sin barra de dirección/búsqueda propia (su omnibox es el de Chrome); el historial sí registra sus visitas.
- [ ] Exportar como PNG o HTML desde la barra (opcional): no hecho; la captura entra como capas (elemento, lo visible o página entera) por el camino de siempre.
- [x] Acreditación nativa (`check-desktop-capture.ts`) con el build de la rama: 99/102; las 3 fallas son la escala en Retina ya abierta (no de esta rama). DevTools anunciadas y CDP bloqueado aunque Electron 44 no suelte el depurador. Resultados en `docs/sprints/sprint-07-distribution.md`.
- [ ] `check-desktop-capture.ts` sin comprobaciones propias de búsqueda, historial, «Elemento padre», Esc en la página y estados de carga (cubiertas en `npm test` con puente simulado).

## Captura web · spec 066 · panel lateral del navegador (2026-12-06, rama `feat/navegador-panel`)

- [x] Icono «Navegador web» (globo) en la barra de herramientas del lienzo: abre/cierra el navegador.
- [x] Controles de la vista integrada arriba del panel lateral (dirección e historial; elegir, ruta, opciones y «Capturar»); la barra flotante queda para Chrome con ventana.
- [x] «Webs recientes» como portada sin página (vista nativa oculta).
- [x] Ruta de jerarquía del elegido (`capture:picked.path`, `capture:parent {levels}`), en lugar de «Elemento padre».
- [x] Rol y nombre accesible en el recuadro de Chromium al elegir (`showAccessibilityInfo`).
- [ ] Acreditación con Electron real de la ruta (`PATH_FN`/`ANCESTOR_FN` en una página real) y de la portada de recientes: pendiente; cubiertas con CDP simulado y `ui-shots` (`capture-breadcrumb`, `capture-recents`).

## Editor, chat y agentes · mejoras de la noche (2026-12-30, sin commit)

- [x] Barreras de error por zona: un trozo diferido ausente o un fallo de render ya no deja el editor en negro.
- [x] «Volver al contenido» cuando la cámara queda lejos de todo.
- [x] Borradores en vivo de `jav_batch_design`, esfuerzo adaptado a ediciones y lecturas ligeras (`docs/sprints/agents-chat.md`).
- [x] Compositor y panel del chat rediseñados; el Crítico solo actúa si se pide; hasta 6 agentes repartidos o en variantes, también escribiéndolo.
- [x] Modo «Experimenta», menciones `@capa`, renombrar conversaciones, chat ampliado, pedir a partir de notas.
- [x] Selección al estilo de Figma, frame a pantalla completa y vivo en el lienzo, cuentagotas, aritmética en campos, pegar para reemplazar.
- [x] Frames web vivos en el lienzo (escritorio). Prueba: `scripts/check-desktop-capture.ts --web-frame`.
- [x] Pestañas de documentos en la cabecera, colores de nota y rótulos de frames sin solaparse.
- [x] Rellenos de textura (grano, puntos, rejilla, líneas, damero, rayos, anillos) en el lienzo, el inspector y las exportaciones.
- [ ] `check-desktop-capture.ts`: el p50 de `viewRect` → tamaño visible (66 ms) supera los 33 ms desde que la vista abre con «Ajustar»; medir la emulación y ajustar código o umbral.
- [ ] Frame web: seguir el zoom durante el gesto (hoy se ajusta al terminar) y recordar el scroll al reabrir.
- [x] Buscar capas en el lienzo (⌘F), girar 90°, volver a la instancia, alinear texto por teclado, reabrir pestaña (⇧⌘T), copiar color sin selección e inercia de la Mano.

## Ideas sin priorizar

(Vacía: las ideas anteriores pasaron a los sprints 9, 10, 11 y 12.)

## Importación desde el navegador · tarjeta editable

- [x] M1 · Elegir el botón, subir a la tarjeta, importarla con sus fuentes en un único paso de deshacer, editar y descargar el sitio de la revisión confirmada. Acreditación nativa: `scripts/check-desktop-capture.ts --selected-card`. Implementación: `aabbe9d6`.
- [x] M2 · Distinguir navegación, estabilización y carga parcial; detener, reintentar y recuperar el resultado de la toma sin duplicarla. Prueba nativa: `scripts/check-desktop-capture.ts --navigation`. Implementación: `f60c496d`.
- [x] M3 · Fijar un elemento, recorrer su ruta en ambos sentidos y capturar su vector exacto con ratón o teclado. El zoom de la vista preserva el ancho de captura y una ruta caducada se rechaza antes de insertar. Prueba nativa en Electron: `scripts/check-desktop-capture.ts --inspector`. Implementación: `01a573ef`.
- [x] M4 · Importar una página desde cualquier posición del documento, body o panel principal; decidir sobre capturas parciales, conservar los cambios de scroll de la persona y deshacer una sola inserción. Acreditación en Electron: `scripts/check-desktop-capture.ts --full-page`. Implementación: `c66ba6b0`.
- [x] M5 · Importar pinturas, texto, vectores y recursos editables, conservar fuentes variables y reabrir sin conexión el sitio editado. Pruebas en Electron: `scripts/check-desktop-capture.ts --fidelity` y `--fidelity-page`. Implementación: `24271202`.
- [x] M6 · Calificación de Browser Import por etapa y región. En macOS arm64, 19/19 recorridos y 5888 pruebas con Chrome pasaron sobre `05af79bd`. Reproducir con `node --import tsx scripts/check-browser-import.ts`. [Alcance nativo](docs/sprints/sprint-07-distribution.md#calificación-integrada-del-navegador-m6).
- [x] Cerrar procesos y perfiles al interrumpir el verificador de captura web. Probado en macOS arm64 con SIGINT y SIGTERM en las cuatro etapas. Implementación en `3639b937`.
- [x] Cerrar los procesos y perfiles del verificador de Electron ante SIGINT o SIGTERM, incluido el arranque temprano y la reapertura sin conexión. Implementación en `3b0d6fe9`.
- [x] Capturar tarjetas de dashboard con sus métricas y vectores editables, y proyectar el panel principal cuando cabe en la carcasa. Implementación en `7016d58e`.

## Producto 14 · cierre

Integración verificada en `829f8479d7afbc5736a79c599918c5c222c143da`; estados y límites completos en [el registro final](docs/plans/2026-12-29-product-14-progress.md).

- [x] U1 · Paquete React. Entregado. Commit `66599899`; PR 29.
- [x] U2 · Descubrimiento de componentes. Entregado. Commit `ad54bd2b`; PR 23.
- [x] U3 · Entrega guiada. Entregado. Commit `2ca1c353`; PR 30.
- [x] U4 · Auditoría accionable. Entregado. Commit `4b5c920f`; PR 21.
- [x] U5 · Resumen de cambios de agentes. Entregado con alcance reducido. Commit `7ef5ae27`; PR 28.
- [x] U6 · Anchos × temas. Entregado con alcance reducido. Commit `61746310`; PR 31.
- [x] U7 · Flujo de prototipo y capacidades. Entregado. Commit `8c97efdd`; PR 24.
- [x] U8 · Escenarios locales. Entregado con alcance reducido. Commit `e1087463`; PR 25.
- [x] U9 · Texto enriquecido. Entregado con alcance reducido. Commit `31b02e2d`; PR 38.
- [x] U10 · Recibo de importación y reparación. Entregado. Commit `c07956e6`; PR 32.
- [x] U11 · Requisitos del frame. Entregado. Commit `6cd102ca`; PR 34.
- [x] U12 · Semántica accesible. Entregado. Commit `f2fff363`; PR 36.
- [x] U13 · Validación CLI de solo lectura. Entregado. Commit `814a072f`; PR 20.
- [x] U14 · Presets de entrega. Entregado con alcance reducido. Commit `a0adc8e4`; PR 37.
- [x] U15 · B1: encuadre del prototipo. Entregado. Commit `d0882f5e`; PR 19.
- [x] U16 · B2: atribución del actor. Entregado. Commit `a67755a8`; PR 22.
