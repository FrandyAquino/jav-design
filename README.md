<p align="center">
  <img src="src/editor/public/brand/jav-design-256.png" alt="Jav Design" width="160" height="160" />
</p>

# Jav Design

Canvas de diseño local donde tú y tus agentes (Claude Code, Codex, Cursor…) diseñan juntos. Los agentes trabajan vía MCP y tú ves cada cambio en vivo, con el nombre del agente resaltado sobre lo que tocó.

## Arrancar

```bash
cd ~/jav-design
npm start          # compila y abre el editor en http://localhost:4573
# o, para desarrollar el propio editor:
npm run dev        # http://localhost:5173 (si Vite usa otro puerto: JAV_DEV_PORT=<puerto> npm run dev)
```

### Proveedores de imágenes

Son opcionales: sin ninguno, el editor funciona entero (iconos por agente, quitar fondo y vectorizar no los necesitan). Para usar tus propias claves, abre el engranaje de la barra superior › **Proveedores de imágenes…** (también desde «Insertar imagen» o el aviso de «Generar imagen» y «Fotos de Unsplash»):

- **OpenAI**: tu clave de API, para «Generar imagen» con OpenAI (cada imagen se cobra en tu cuenta).
- **Unsplash**: la Access Key de tu app de unsplash.com/developers, para «Fotos de Unsplash».
- **Generador local**: la URL de un servidor de este equipo con API compatible con WebUI (p. ej. `http://127.0.0.1:1234` con sd-server). No es una clave.

Los cambios se aplican sin reiniciar. Las claves se guardan solo en este equipo, en `~/.jav-design/private/assets.json` (carpeta 0700, archivo 0600; otra carpeta con `JAV_PRIVATE_DIR`), y nunca vuelven al editor, a los documentos ni a los agentes. Un campo vacío no borra nada: usa «Borrar».

Para desarrollo y pruebas siguen valiendo las variables del entorno del servidor `JAV_OPENAI_API_KEY`, `UNSPLASH_ACCESS_KEY` y `JAV_IMAGE_LOCAL_URL` (más `JAV_OPENAI_IMAGE_MODEL` y `JAV_IMAGE_LOCAL_STEPS`); si traen valor, ganan a lo guardado y el diálogo lo indica.

## App de escritorio (macOS)

```bash
npm run desktop:build      # genera release/mac-arm64/Jav Design.app
npm run desktop            # la abre en modo desarrollo (usa documents/ del repo)
```

Arrastra `Jav Design.app` a Aplicaciones. Al abrirla arranca su propio servidor y muestra el editor en su ventana. Tus documentos viven en `~/Documents/Jav Design` (la primera vez se copian los de `documents/`).

Si hay dos instancias, revisa **Ajustes generales → Conexiones MCP**. El perfil administrado apunta a una sola instancia. La configuración manual conserva el puerto 4573 por defecto y puede mostrar otros documentos. `npm run desktop` en desarrollo puede reutilizar un servidor abierto.

- Doble clic en un `.jav` (o Archivo › Abrir, ⌘O) lo importa como documento nuevo, validándolo.
- Archivo › Nuevo documento (⌘N), Exportar selección a React (⇧⌘E) y Exportar como HTML con diálogos nativos.
- El MCP usa stdio y se comunica con el servidor local por loopback. El chat integrado inyecta el puerto de su instancia.
- Registro del servidor: `~/Library/Application Support/Jav Design/server.log`.
- La app está firmada solo localmente (ad-hoc): sirve en este Mac; para distribuirla a otros hace falta firmarla y notarizarla con una cuenta de Apple Developer.
- Seguridad: ventana con `contextIsolation` + `sandbox`, navegación limitada al editor, fuses de Electron endurecidos (solo carga desde el asar con integridad, sin `NODE_OPTIONS` ni `--inspect`), y no acepta flags de depuración remota. `RunAsNode` sigue activo porque el MCP de los agentes se ejecuta con el propio binario.

## Chat con agentes

La pestaña **Agente** del editor es un chat: escribes lo que quieres y Jav Design lanza Claude Code (`claude -p`) o Codex (`codex exec`) con el MCP de Jav ya conectado. Ves cada paso (guías, diseño, capturas) en el chat y cada cambio en el canvas.

- **Roles**: *Diseñador UI* (jerarquía, tipografía, color, detalle), *Diseñador UX* (flujos, estados, copy, accesibilidad) y *Crítico* (revisa con capturas y no edita). Cada rol tiene su propia skill (`jav_get_guidelines`: `ui-craft`, `ux`, `critique`) y su propia sesión.
- **Crítica automática** (0–3 rondas): al terminar un diseñador, el Crítico revisa su trabajo con capturas y entrega hallazgos con severidad (alta/media/baja) y un veredicto. Si pide cambios, el diseñador los corrige; se repite hasta que lo apruebe o se acaben las rondas.
- **Ajustes** (botón de ajustes junto al modelo en el chat): modelo (Claude Fable/Opus/Sonnet/Haiku 5.x, Codex Astra/Sol/Luna), esfuerzo, **planificar primero** (un plan de solo lectura que apruebas antes de que toque nada), permisos (solo mirar · editar este documento · editar y crear documentos, más exportar e imágenes remotas) y presupuesto por turno (Claude). Los permisos se aplican quitando herramientas al agente, no con instrucciones.
- Lo que tengas seleccionado se manda como contexto (quítalo con la ✕ del chip o desde el botón +).
- Cada conversación recuerda las anteriores (reanuda la sesión del agente). El historial se guarda en `documents/.agents.json`.
- Elige agente y modelo abajo del cuadro de texto; ■ detiene al agente.
- Los agentes del chat solo tienen las herramientas `jav_*`. Claude corre sin herramientas integradas ni tu configuración global (`--tools ""`, `--setting-sources project`). Codex corre en sandbox de solo lectura, sin tu config, sin web ni navegador. El Crítico además solo recibe herramientas de lectura (estado, nodos, variables, capturas, guías).
- Lo que exportan los agentes del chat va a `~/.jav-design/exports/`, y no pueden usar imágenes remotas. Codex puede leer archivos de tu disco con su shell, así que con documentos de origen dudoso usa Claude.
- Necesita `claude` o `codex` instalado y con sesión iniciada en la máquina.

## Conectar un agente externo

### Implementar el frame seleccionado

1. Abre Jav Design y entra en **Ajustes generales → Conexiones MCP**. En el escritorio macOS pulsa **Conectar** en Codex CLI o Claude Code. Revisa el alcance de usuario en el diálogo nativo. Una entrada anterior con el mismo nombre se conserva.
2. En T3 elige **Un proyecto** e indica su ID, o elige **Todos los proyectos** para que las sesiones del entorno hereden la conexión. Pulsa **Preparar solicitud** y entrégasela al host de T3. El editor web también ofrece instrucciones asistidas para las CLI.
3. Pulsa **Comprobar sesión** cuando esté disponible. Desde una sesión nueva envía la prueba de lectura que aparece en Ajustes y pulsa **Actualizar**. Tras cambiar de instancia abre otra sesión.
4. Selecciona un único frame. En el cliente con acceso al proyecto pide «Implementa el frame seleccionado en Jav, reutiliza los componentes de este proyecto y comprueba el resultado en los anchos definidos».

El perfil administrado ofrece `jav_get_state` y `jav_get_design_context`. El agente externo escribe con los permisos de su proyecto. Jav pide autorización para extraer recursos o capturas a resolución completa. La comparación requiere un navegador o arnés autorizado en el proyecto. Consulta [el flujo y el contrato de la CLI](docs/agents/design-handoff.md).

### Configuración manual con herramientas de diseño

Esta variante incluye herramientas de edición. Para Claude Code desde una copia de desarrollo en el directorio personal usa

```bash
claude mcp add jav-design -s user -- ~/jav-design/node_modules/.bin/tsx ~/jav-design/src/server/mcp.ts
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.jav-design]
command = "/Users/frandyaquino/jav-design/node_modules/.bin/tsx"
args = ["/Users/frandyaquino/jav-design/src/server/mcp.ts"]
```

El MCP manual iniciado desde fuentes puede arrancar su servidor. Para capturar abre el editor de la misma instancia. `JAV_AGENT_NAME` cambia el nombre con que aparece el agente.

## Herramientas MCP

| Herramienta | Para qué |
|---|---|
| `jav_get_state` | Documento activo, selección del usuario, pantallas y componentes |
| `jav_get_design_context` | Frame, tokens, componentes, recursos, imagen y código permitido de una revisión |
| `jav_get_guidelines` | Guías: `workflow`, `jav-style`, `layout`, `components`, `kits`, `ui-craft`, `ux`, `critique`, `landing`, `mobile`, `ops` |
| `jav_batch_design` | Insertar, actualizar, reemplazar, borrar, mover y duplicar nodos en un lote atómico |
| `jav_get_nodes` / `jav_search_nodes` | Leer el árbol o buscar por nombre/texto |
| `jav_get_variables` / `jav_set_variables` | Tokens de diseño (`$jav.violet`, `$jav.space.md`…) |
| `jav_screenshot` | PNG de un nodo para verificar visualmente |
| `jav_find_space` | Posición libre para una pantalla nueva |
| `jav_export_react` | Componente React + Tailwind v4 (.tsx) y tema `@theme` del documento |
| `jav_export_html` | HTML autocontenido de un nodo o del documento |

Las exportaciones a disco solo reemplazan archivos que generó Jav Design (si no, pide `overwrite: true`) y nunca escriben en carpetas ocultas (`~/.ssh`, `~/.config`…).
| `jav_list_kits` / `jav_import_kit` | Kits de componentes (`shadcn`, `jav`) listos para instanciar |
| `jav_list_documents` / `jav_open_document` / `jav_create_document` | Gestión de documentos `.jav` |
| `jav_undo` | Deshacer el último cambio |

## Editor

- Herramientas: **V** seleccionar · **F** frame · **R** rectángulo · **O** elipse · **T** texto · **H**/Espacio mover lienzo.
- Clic selecciona el nivel superior; doble clic entra un nivel; ⌘ clic va directo a lo más profundo; Esc sube un nivel. Arrastrar en vacío hace selección múltiple.
- Al mover aparecen guías e imanes con bordes y centros de los hermanos (mantén ⌘ para desactivarlos). Dentro de un auto-layout, arrastrar reordena.
- ⌘C / ⌘X / ⌘V (también entre documentos), ⌘D duplicar, ⌘G agrupar, ⇧⌘G desagrupar, ⇧A auto layout, ⌘⌥K convertir en componente, ⇧1 ajustar a pantalla, flechas para mover (⇧ = 10 px), ⌘Z / ⇧⌘Z.
- **Agentes en vivo:** cada agente (del chat o de tu terminal) tiene un cursor con su nombre y lo que hace ("Mirando", "Capturando", "Diseñando · Hero") que se mueve hasta los nodos que toca; lo que edita se resalta con su color. Con **Seguir al agente** (ojo en la barra inferior) la cámara va a donde trabaja, sin quitarte el control si estás usando el canvas.
- Pega o arrastra imágenes (hasta 3 MB) directamente al lienzo.
- Capas: arrastra filas para reordenar o meter dentro de un frame.
- Los paneles laterales se redimensionan arrastrando su borde (doble clic restablece; también con flechas del teclado). Cada uno recuerda su ancho.
- Panel derecho: **Diseño** (propiedades, auto-layout, relleno, borde, efectos, componente), **Variables** y **Agente** (chat con agentes y feed de actividad).
- Exportar: React + Tailwind (.tsx), tema Tailwind (.css) o HTML, desde la barra superior.
- Documento nuevo con plantilla Jav Kit, shadcn/ui o en blanco; o importa un kit en el documento actual desde el panel Diseño (sin selección).

## Exportar a React

El `.tsx` usa Tailwind CSS v4 y `lucide-react`. En tu proyecto:

```css
@import "tailwindcss";
@import "./jav-starter.theme.css"; /* el tema exportado del documento */
```

Los componentes Jav que la pantalla usa se generan como funciones con props para sus textos (`<JavButton label="Guardar" />`). Las instancias con otros cambios (iconos, colores, padding) se expanden en línea.

## Fábrica de diseño: auto-mejora

`/jav-factory improve [n] [área]` (en Claude Code, dentro del repo) audita la app, elige las `n` mejoras de más impacto y las hace con el equipo de agentes (spec → construcción en paralelo → crítico, revisor de código y seguridad → QA) **en una rama propia**. Para lanzarlo sin abrir Claude Code, o programarlo:

```bash
FACTORY_BUDGET_USD=15 scripts/factory-improve.sh 3        # worktree + rama factory/improve-…, nunca toca main
```

Programarlo cada noche con launchd: crea `~/Library/LaunchAgents/studio.jav.factory.plist` con `ProgramArguments` = la ruta del script y `StartCalendarInterval` (p. ej. `Hour` 3), y cárgalo con `launchctl load`. Cada ejecución deja un informe en `.factory/runs/` y una rama para que la revises y la fusiones.

## Formato `.jav`

JSON legible en `documents/`. Nodos: `frame`, `rect`, `ellipse`, `text`, `image`, `icon` (Lucide), `instance`. Tamaños en px, `"fill"` o `"hug"`; auto-layout con `layout`, `gap`, `padding`, `align`, `justify`. Componentes con `reusable: true` e instancias con `ref` + `overrides`.
