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

interface ToolSpec {
  tier: ToolTier;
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
  jav_list_registries: { tier: "read", chat: "none" },
  jav_registry: { tier: "web", grouped: false },
  jav_team_launch: { tier: "spawn" },
  jav_team_status: { tier: "spawn" },
  jav_team_correct: { tier: "spawn" },
  jav_team_stop: { tier: "spawn" },
  jav_team_resume: { tier: "spawn" },
  jav_team_revert: { tier: "spawn" },
  jav_team_archive: { tier: "spawn" },
  jav_team_message: { tier: "read", chat: "team" },
  jav_run_code: { tier: "design", grouped: false },
  jav_code_session: { tier: "design", grouped: false },
  jav_list_comments: { tier: "read" },
  jav_create_comment: { tier: "design" },
  jav_reply_comment: { tier: "design" },
  jav_set_comment_resolved: { tier: "design" },
  jav_audit_design: { tier: "read" },
  jav_get_brand_style: { tier: "read" },
  jav_save_brand_style: { tier: "design", grouped: false },
  jav_resize_design: { tier: "design" },
  jav_prepare_localization: { tier: "design" },
  jav_get_text_fit: { tier: "read" },
  jav_get_motion: { tier: "read" },
  jav_set_motion: { tier: "design" },
  jav_export_motion: { tier: "export" },
  jav_get_prototype_links: { tier: "read" },
  jav_set_prototype_links: { tier: "design" },
  jav_get_state: { tier: "read" },
  jav_get_guidelines: { tier: "read" },
  jav_get_nodes: { tier: "read" },
  jav_search_nodes: { tier: "read" },
  jav_get_variables: { tier: "read" },
  jav_screenshot: { tier: "read" },
  jav_list_documents: { tier: "read" },
  jav_list_kits: { tier: "read" },
  jav_list_fonts: { tier: "read" },
  jav_list_styles: { tier: "read" },
  jav_get_style: { tier: "read" },
  // Spec 032 · D11/S10: solo nombres, ids, recuentos y estado de vínculos (nada que no den ya
  // `jav_list_documents` + `jav_get_state`).
  jav_list_libraries: { tier: "read" },
  // Spec 033 · D12: solo nombres de iconos del catálogo (no lee ni escribe nada del usuario).
  jav_list_icons: { tier: "read" },

  jav_batch_design: { tier: "design" },
  jav_create_deck: { tier: "design" },
  jav_set_variables: { tier: "design" },
  jav_find_space: { tier: "design" },
  // Añade componentes y variables globales de golpe.
  jav_import_kit: { tier: "design", grouped: false },
  // Spec 018: escribe un juego entero de variables `style.*` compartidas y, con `overwrite`, pisa las existentes; en
  // paralelo solo se pueden añadir variables nuevas (D4), con `jav_set_variables`.
  jav_apply_style: { tier: "design", grouped: false },
  // Spec 023 · D5: escribe (un `insert` por el mismo `batch`).
  jav_import_svg: { tier: "design" },
  // El historial es compartido: desharía o reharía el trabajo de otro agente o de la persona.
  jav_undo: { tier: "design", grouped: false },
  jav_redo: { tier: "design", grouped: false },
  // Spec 032 · S10: vincular, actualizar o quitar sustituye una página oculta entera y variables poseídas, fuera de
  // cualquier zona (el RPC lo rechaza también con zona). `jav_copy_nodes` va por `batch` (zona y «variables solo nuevas»).
  jav_library: { tier: "design", grouped: false },
  jav_copy_nodes: { tier: "design" },
  // Spec 034 · D12: sin red (el editor procesa en local) y escriben por `batch`; también en grupo, con zona.
  jav_remove_background: { tier: "design" },
  jav_vectorize: { tier: "design" },

  jav_create_document: { tier: "documents", grouped: false },
  jav_open_document: { tier: "documents", grouped: false },
  // Sprint 7 · R7: crea un documento nuevo y lo abre, como crear y abrir.
  jav_import_document: { tier: "documents", grouped: false },

  jav_export_html: { tier: "export" },
  jav_export_site: { tier: "export", grouped: false },
  jav_export_react: { tier: "export" },
  jav_export_image: { tier: "export" },
  jav_export_presentation: { tier: "export" },

  // Un agente en paralelo nunca sale a la red; segunda capa además de que `groupSettings` le quita `assets`.
  jav_generate_image: { tier: "assets", grouped: false },
  jav_stock_photo: { tier: "assets", grouped: false },

  // Spec 021 · D9 y 019 · V9: un agente lanzado por Jav no puede lanzar más ni elegir variantes.
  jav_spawn_agents: { tier: "spawn" },
  jav_agents_status: { tier: "spawn" },
  jav_stop_agents: { tier: "spawn" },
  jav_pick_variant: { tier: "spawn" },

  // Spec 025 · D9: sería una salida a Internet para procesos que leen contenido hostil y pueden leer el disco (la
  // URL misma es un canal de exfiltración). El RPC rechaza además `chat: true` y las firmas de hilos del chat.
  jav_import_web: { tier: "web" },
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
