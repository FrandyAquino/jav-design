# Jav Design

Canvas de diseño local donde tú y tus agentes (Claude Code, Codex, Cursor…) diseñan juntos. Los agentes trabajan vía MCP y tú ves cada cambio en vivo, con el nombre del agente resaltado sobre lo que tocó.

## Arrancar

```bash
cd ~/jav-design
npm start          # compila y abre el editor en http://localhost:4573
# o, para desarrollar el propio editor:
npm run dev        # http://localhost:5173
```

## Conectar un agente

Claude Code (ya registrado en este equipo):

```bash
claude mcp add jav-design -s user -- ~/jav-design/node_modules/.bin/tsx ~/jav-design/src/server/mcp.ts
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.jav-design]
command = "/Users/frandyaquino/jav-design/node_modules/.bin/tsx"
args = ["/Users/frandyaquino/jav-design/src/server/mcp.ts"]
```

El MCP arranca el servidor de Jav Design si no está corriendo. Para las capturas (`jav_screenshot`) el editor tiene que estar abierto en el navegador. `JAV_AGENT_NAME` cambia el nombre con que aparece el agente en el editor.

## Herramientas MCP

| Herramienta | Para qué |
|---|---|
| `jav_get_state` | Documento activo, selección del usuario, pantallas y componentes |
| `jav_get_guidelines` | Guías: `workflow`, `jav-style`, `layout`, `components`, `landing`, `mobile`, `ops` |
| `jav_batch_design` | Insertar, actualizar, reemplazar, borrar, mover y duplicar nodos en un lote atómico |
| `jav_get_nodes` / `jav_search_nodes` | Leer el árbol o buscar por nombre/texto |
| `jav_get_variables` / `jav_set_variables` | Tokens de diseño (`$jav.violet`, `$jav.space.md`…) |
| `jav_screenshot` | PNG de un nodo para verificar visualmente |
| `jav_find_space` | Posición libre para una pantalla nueva |
| `jav_export_html` | HTML autocontenido de un nodo o del documento |
| `jav_list_documents` / `jav_open_document` / `jav_create_document` | Gestión de documentos `.jav` |
| `jav_undo` | Deshacer el último cambio |

## Editor

- Herramientas: **V** seleccionar · **F** frame · **R** rectángulo · **O** elipse · **T** texto · **H**/Espacio mover lienzo.
- Clic selecciona el nivel superior; doble clic entra un nivel; ⌘ clic va directo a lo más profundo; Esc sube un nivel.
- ⌘Z / ⇧⌘Z, ⌘D duplicar, ⌘⌥K convertir en componente, ⇧1 ajustar a pantalla, flechas para mover (⇧ = 10 px).
- Panel derecho: **Diseño** (propiedades, auto-layout, relleno, borde, efectos, componente), **Variables** y **Agente** (feed de actividad).
- Exportar HTML de la selección o del documento desde la barra superior.

## Formato `.jav`

JSON legible en `documents/`. Nodos: `frame`, `rect`, `ellipse`, `text`, `image`, `icon` (Lucide), `instance`. Tamaños en px, `"fill"` o `"hug"`; auto-layout con `layout`, `gap`, `padding`, `align`, `justify`. Componentes con `reusable: true` e instancias con `ref` + `overrides`.
