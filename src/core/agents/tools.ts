/**
 * Catálogo de herramientas `jav_*` del MCP: el único sitio que dice qué permiso abre cada una y si la recibe un
 * agente en paralelo. `toolsFor` (permisos de un turno del chat) y `mcp.ts` (qué registra el MCP) salen de aquí,
 * y una prueba exige que el MCP registre exactamente estas. Un permiso que no está concedido es una herramienta
 * que el agente no recibe, no una instrucción en el prompt; el RPC repite los controles por su cuenta.
 */

/**
 * Qué abre una herramienta:
 * - `read`: solo mira. La reciben siempre, también el Crítico y los turnos de plan.
 * - `design`: escribe en el documento activo.
 * - `documents`: crea, abre o importa documentos (cambia el documento activo de todos).
 * - `export`: escribe a disco, aunque sea dentro del sandbox de exportaciones.
 * - `assets`: sale a la red con destinos fijos del servidor (spec 034 · D12, S1, S14); solo con `permissions.assets`.
 * - `spawn`, `web`: solo agentes externos. El MCP del chat ni las registra y `toolsFor` no las concede nunca.
 */
export type ToolTier = "read" | "design" | "documents" | "export" | "assets" | "spawn" | "web";

/**
 * Metadatos MCP (`annotations` del protocolo). Son pistas para el cliente, nunca permisos: quién recibe qué sigue
 * saliendo de `tier`, `grouped` y `chat`. `readOnlyHint` no se declara: sale del nivel (`read` ⇔ solo lectura).
 * - `destructive`: puede borrar o sustituir lo que ya había (borrar en un lote, deshacer, pisar variables, detener).
 *   Sin él, la herramienta solo añade.
 * - `idempotent`: repetirla con los mismos argumentos no cambia nada más.
 * - `openWorld`: sale a la red (proveedores de imágenes, webs, registries).
 */
interface ToolAnnotationSpec {
  title: string;
  destructive?: true;
  idempotent?: true;
  openWorld?: true;
}

interface ToolSpec {
  tier: ToolTier;
  annotations: ToolAnnotationSpec;
  /** `false`: un agente en paralelo no la recibe (spec 021 · D5), aunque su permiso la incluya. */
  grouped?: false;
  /**
   * Alcance en los turnos del chat (el MCP la registra igual para agentes externos):
   * - `team`: solo la reciben los participantes de un equipo coordinado.
   * - `none`: ningún turno del chat la recibe (sin su pareja de escritura no le sirve de nada).
   */
  chat?: "team" | "none";
}

/** En el orden en que `toolsFor` las devuelve (por nivel y, dentro de cada uno, como aquí). */
export const TOOLS = {
  // Sin `jav_registry` (solo externos) un turno del chat no puede hacer nada con el listado.
  jav_list_registries: { tier: "read", chat: "none", annotations: { title: "Listar registries" } },
  jav_registry: { tier: "web", grouped: false, annotations: { title: "Registries shadcn", destructive: true, openWorld: true } },
  jav_team_launch: { tier: "spawn", annotations: { title: "Lanzar equipo" } },
  jav_team_status: { tier: "spawn", annotations: { title: "Estado del equipo" } },
  jav_team_correct: { tier: "spawn", annotations: { title: "Corregir equipo", destructive: true } },
  jav_team_stop: { tier: "spawn", annotations: { title: "Detener equipo", destructive: true, idempotent: true } },
  jav_team_resume: { tier: "spawn", annotations: { title: "Reanudar equipo" } },
  jav_team_revert: { tier: "spawn", annotations: { title: "Revertir equipo", destructive: true } },
  jav_team_archive: { tier: "spawn", annotations: { title: "Archivar equipo", idempotent: true } },
  jav_preview_design: { tier: "read", chat: "team", annotations: { title: "Previsualizar propuesta" } },
  jav_team_message: { tier: "read", chat: "team", annotations: { title: "Mensaje al equipo" } },
  jav_run_code: { tier: "design", grouped: false, annotations: { title: "Ejecutar código", destructive: true } },
  jav_code_session: { tier: "design", grouped: false, annotations: { title: "Sesión de código", destructive: true } },
  jav_list_comments: { tier: "read", annotations: { title: "Listar comentarios" } },
  jav_create_comment: { tier: "design", annotations: { title: "Crear comentario" } },
  jav_reply_comment: { tier: "design", annotations: { title: "Responder comentario" } },
  jav_set_comment_resolved: { tier: "design", annotations: { title: "Resolver comentario", idempotent: true } },
  jav_audit_design: { tier: "read", annotations: { title: "Auditar diseño" } },
  jav_get_brand_style: { tier: "read", annotations: { title: "Leer guía de marca" } },
  jav_save_brand_style: { tier: "design", grouped: false, annotations: { title: "Guardar guía de marca", destructive: true, idempotent: true } },
  jav_resize_design: { tier: "design", annotations: { title: "Adaptar formatos" } },
  jav_prepare_localization: { tier: "design", annotations: { title: "Preparar idiomas" } },
  jav_get_text_fit: { tier: "read", annotations: { title: "Comprobar textos" } },
  jav_get_motion: { tier: "read", annotations: { title: "Leer motion" } },
  jav_set_motion: { tier: "design", annotations: { title: "Guardar motion", destructive: true, idempotent: true } },
  jav_export_motion: { tier: "export", annotations: { title: "Exportar motion" } },
  jav_get_prototype_links: { tier: "read", annotations: { title: "Leer prototipo" } },
  jav_set_prototype_links: { tier: "design", annotations: { title: "Guardar prototipo", destructive: true, idempotent: true } },
  jav_get_state: { tier: "read", annotations: { title: "Estado del documento" } },
  jav_get_design_context: { tier: "read", annotations: { title: "Leer contexto del frame" } },
  jav_get_guidelines: { tier: "read", annotations: { title: "Guías" } },
  jav_get_reference: { tier: "read", annotations: { title: "Consultar referencia de diseño" } },
  jav_get_nodes: { tier: "read", annotations: { title: "Leer nodos" } },
  jav_search_nodes: { tier: "read", annotations: { title: "Buscar nodos" } },
  jav_get_variables: { tier: "read", annotations: { title: "Leer variables" } },
  jav_screenshot: { tier: "read", annotations: { title: "Captura" } },
  jav_list_documents: { tier: "read", annotations: { title: "Listar documentos" } },
  jav_list_kits: { tier: "read", annotations: { title: "Listar kits" } },
  jav_list_fonts: { tier: "read", annotations: { title: "Listar fuentes" } },
  jav_list_styles: { tier: "read", annotations: { title: "Listar estilos" } },
  jav_get_style: { tier: "read", annotations: { title: "Leer estilo" } },
  // Spec 032 · D11/S10: solo nombres, ids, recuentos y estado de vínculos (nada que no den ya
  // `jav_list_documents` + `jav_get_state`).
  jav_list_libraries: { tier: "read", annotations: { title: "Listar librerías" } },
  // Spec 033 · D12: solo nombres de iconos del catálogo (no lee ni escribe nada del usuario).
  jav_list_icons: { tier: "read", annotations: { title: "Listar iconos" } },

  jav_batch_design: { tier: "design", annotations: { title: "Editar diseño", destructive: true } },
  jav_create_deck: { tier: "design", annotations: { title: "Crear presentación" } },
  jav_set_variables: { tier: "design", annotations: { title: "Editar variables", destructive: true } },
  jav_find_space: { tier: "design", annotations: { title: "Buscar espacio", idempotent: true } },
  // Añade componentes y variables globales de golpe.
  jav_import_kit: { tier: "design", grouped: false, annotations: { title: "Importar kit" } },
  // Spec 018: escribe un juego entero de variables `style.*` compartidas y, con `overwrite`, pisa las existentes; en
  // paralelo solo se pueden añadir variables nuevas (D4), con `jav_set_variables`.
  jav_apply_style: { tier: "design", grouped: false, annotations: { title: "Aplicar estilo", destructive: true } },
  // Spec 023 · D5: escribe (un `insert` por el mismo `batch`).
  jav_import_svg: { tier: "design", annotations: { title: "Importar SVG" } },
  // El historial es compartido: desharía o reharía el trabajo de otro agente o de la persona.
  jav_undo: { tier: "design", grouped: false, annotations: { title: "Deshacer", destructive: true } },
  jav_redo: { tier: "design", grouped: false, annotations: { title: "Rehacer", destructive: true } },
  // Spec 032 · S10: vincular, actualizar o quitar sustituye una página oculta entera y variables poseídas, fuera de
  // cualquier zona (el RPC lo rechaza también con zona). `jav_copy_nodes` va por `batch` (zona y «variables solo nuevas»).
  jav_library: { tier: "design", grouped: false, annotations: { title: "Librerías", destructive: true } },
  jav_copy_nodes: { tier: "design", annotations: { title: "Copiar nodos" } },
  // Spec 034 · D12: sin red (el editor procesa en local) y escriben por `batch`; también en grupo, con zona.
  jav_remove_background: { tier: "design", annotations: { title: "Quitar fondo", destructive: true } },
  jav_vectorize: { tier: "design", annotations: { title: "Vectorizar", destructive: true } },

  jav_create_document: { tier: "documents", grouped: false, annotations: { title: "Crear documento" } },
  jav_open_document: { tier: "documents", grouped: false, annotations: { title: "Abrir documento", idempotent: true } },
  // Sprint 7 · R7: crea un documento nuevo y lo abre, como crear y abrir.
  jav_import_document: { tier: "documents", grouped: false, annotations: { title: "Importar documento" } },

  jav_export_html: { tier: "export", annotations: { title: "Exportar código" } },
  jav_export_site: { tier: "export", grouped: false, annotations: { title: "Exportar sitio" } },
  jav_export_react: { tier: "export", annotations: { title: "Exportar React" } },
  jav_export_image: { tier: "export", annotations: { title: "Exportar imagen" } },
  jav_export_presentation: { tier: "export", annotations: { title: "Exportar presentación" } },

  // Un agente en paralelo nunca sale a la red; segunda capa además de que `groupSettings` le quita `assets`.
  jav_generate_image: { tier: "assets", grouped: false, annotations: { title: "Generar imagen", openWorld: true } },
  jav_stock_photo: { tier: "assets", grouped: false, annotations: { title: "Foto de stock", openWorld: true } },

  // Spec 021 · D9 y 019 · V9: un agente lanzado por Jav no puede lanzar más ni elegir variantes.
  jav_spawn_agents: { tier: "spawn", annotations: { title: "Lanzar agentes" } },
  jav_agents_status: { tier: "spawn", annotations: { title: "Estado de agentes" } },
  jav_recover_agents: { tier: "spawn", annotations: { title: "Recuperar trabajo de agentes" } },
  jav_stop_agents: { tier: "spawn", annotations: { title: "Detener agentes", destructive: true, idempotent: true } },
  jav_pick_variant: { tier: "spawn", annotations: { title: "Elegir variante", destructive: true } },

  // Spec 025 · D9: sería una salida a Internet para procesos que leen contenido hostil y pueden leer el disco (la
  // URL misma es un canal de exfiltración). El RPC rechaza además `chat: true` y las firmas de hilos del chat.
  jav_import_web: { tier: "web", annotations: { title: "Importar web", openWorld: true } },
} as const satisfies Record<string, ToolSpec>;

export type ToolName = keyof typeof TOOLS;

export const TOOL_NAMES = Object.keys(TOOLS) as ToolName[];

const tierOf = (name: ToolName): ToolTier => TOOLS[name].tier;
const byTier = (tier: ToolTier): string[] => TOOL_NAMES.filter((n) => tierOf(n) === tier);

/** Solo existe en el MCP de un agente externo (sin `JAV_ALLOWED_TOOLS`). */
export const isExternalOnly = (name: ToolName): boolean => tierOf(name) === "spawn" || tierOf(name) === "web";

/** Un agente en paralelo no la recibe. */
export const isGroupDenied = (name: string): boolean => Object.hasOwn(TOOLS, name) && (TOOLS[name as ToolName] as ToolSpec).grouped === false;

const chatScope = (name: ToolName) => (TOOLS[name] as ToolSpec).chat;

/** Lectura de cualquier turno del chat (Crítico, plan y Solo lectura incluidos); sin las de equipo ni las inútiles. */
export const READ_TOOLS = byTier("read").filter((n) => chatScope(n as ToolName) === undefined);
/** Solo para participantes de un equipo coordinado (spec 062). */
export const TEAM_TOOLS = TOOL_NAMES.filter((n) => chatScope(n) === "team");
export const DESIGN_TOOLS = byTier("design");
export const DOCUMENT_TOOLS = byTier("documents");
export const EXPORT_TOOLS = byTier("export");
export const ASSET_NET_TOOLS = byTier("assets");
export const SPAWN_TOOLS = byTier("spawn");
export const WEB_TOOLS = byTier("web");

/** Forma de `ToolAnnotations` del SDK de MCP, sin importarlo desde `core`. */
export interface McpToolAnnotations {
  title: string;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

/** Anotaciones completas de una herramienta: todas las pistas explícitas (el protocolo supone `destructive` si faltan). */
export function toolAnnotations(name: ToolName): McpToolAnnotations {
  const spec = TOOLS[name] as ToolSpec;
  const readOnly = spec.tier === "read";
  return {
    title: spec.annotations.title,
    readOnlyHint: readOnly,
    destructiveHint: !readOnly && spec.annotations.destructive === true,
    idempotentHint: readOnly || spec.annotations.idempotent === true,
    openWorldHint: spec.annotations.openWorld === true,
  };
}
