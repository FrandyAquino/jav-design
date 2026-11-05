import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatThread, ProviderInfo } from "../../../../src/core/agents/chat.ts";
import { defaultSettings } from "../../../../src/core/agents/settings.ts";
import type { AssetProvidersStatus } from "../../../../src/core/assets/assets.ts";
import type { JavDocument } from "../../../../src/core/model/types.ts";
import {
  ASSETS_DISABLED_REASON,
  EMPTY_PROMPT_REASON,
  ICON_READ_ONLY_REASON,
  ICON_WORKING_REASON,
  IMAGE_BUSY_REASON,
  LIBRARY_REASON,
  LOCAL_CONFIG_REASON,
  MODEL_REASON,
  NO_AGENT_REASON,
  NO_PROVIDER_REASON,
  OPENAI_CONFIG_REASON,
  OPENAI_NOTE,
  PROCESS_BUSY_REASON,
  STOCK_NO_KEY,
  TARGET_REASON,
  clampColors,
  generateBlocker,
  hasMoreStock,
  iconAgent,
  iconBlocker,
  iconNote,
  imageDialogView,
  imageNote,
  insertMenuOptions,
  isProcessableSrc,
  processReasons,
  promptCounter,
  providerReason,
  sizeTip,
  stockEmptyText,
  stockPhotoLabel,
  stockView,
} from "../../../../src/editor/features/assets/assetsModel.ts";
import { OFFLINE_REASON, type AssetSlot, type StockState } from "../../../../src/editor/state/assets.ts";

const ps = (available: boolean, extra: Record<string, string> = {}) => ({ available, label: "x", ...extra });
const status = (patch: Partial<AssetProvidersStatus> = {}): AssetProvidersStatus => ({
  enabled: true,
  local: ps(true, { origin: "http://127.0.0.1:1234" }),
  openai: ps(true),
  unsplash: ps(true),
  backgroundModel: ps(true),
  ...patch,
});
const none = new Set<AssetSlot>();

test("menú «Insertar imagen»: bloqueado sin conexión o con JAV_ASSETS=0; pistas sin configurar o en curso", () => {
  const ok = insertMenuOptions({ status: status(), connected: true, busy: none, agentsInstalled: true });
  assert.deepEqual(ok, { image: { blocked: null, hint: null }, stock: { blocked: null, hint: null }, icon: { blocked: null, hint: null } });
  const off = insertMenuOptions({ status: status({ enabled: false }), connected: true, busy: none, agentsInstalled: true });
  assert.equal(off.image.blocked, "La generación de assets está desactivada (JAV_ASSETS=0)");
  assert.equal(off.icon.blocked, ASSETS_DISABLED_REASON);
  assert.equal(insertMenuOptions({ status: null, connected: false, busy: none, agentsInstalled: true }).stock.blocked, OFFLINE_REASON);
  const empty = insertMenuOptions({ status: status({ local: ps(false), openai: ps(false), unsplash: ps(false) }), connected: true, busy: new Set(["icon"]), agentsInstalled: false });
  assert.equal(empty.image.blocked, null, "sin proveedor se abre el estado vacío que explica cómo configurarlo");
  assert.equal(empty.image.hint, NO_PROVIDER_REASON);
  assert.equal(empty.stock.hint, "Añade tu Access Key de Unsplash en Ajustes › Proveedores de imágenes");
  assert.equal(empty.icon.hint, "Ya se está dibujando un icono");
  assert.equal(insertMenuOptions({ status: status(), connected: true, busy: none, agentsInstalled: false }).icon.hint, NO_AGENT_REASON);
});

test("proveedores: motivo exacto de cada uno no disponible", () => {
  assert.equal(providerReason(status(), "local"), null);
  assert.equal(providerReason(status({ local: ps(false) }), "local"), LOCAL_CONFIG_REASON);
  assert.equal(LOCAL_CONFIG_REASON, "Añade la URL de tu generador local en Ajustes › Proveedores de imágenes (p. ej. http://127.0.0.1:1234)");
  assert.equal(providerReason(status({ local: ps(false, { origin: "http://127.0.0.1:1234" }) }), "local"), "El servidor local no responde en http://127.0.0.1:1234");
  assert.equal(providerReason(status({ local: ps(false, { reason: "JAV_IMAGE_LOCAL_URL debe ser una dirección de este equipo" }) }), "local"), "JAV_IMAGE_LOCAL_URL debe ser una dirección de este equipo");
  assert.equal(providerReason(status({ openai: ps(false) }), "openai"), OPENAI_CONFIG_REASON);
  assert.equal(OPENAI_CONFIG_REASON, "Añade tu clave de OpenAI en Ajustes › Proveedores de imágenes");
  assert.equal(providerReason(status({ enabled: false }), "local"), ASSETS_DISABLED_REASON);
  assert.equal(providerReason(null, "openai"), null);
});

test("formato, nota, contador y vista del diálogo de generar", () => {
  assert.equal(sizeTip("landscape", "local"), "1216 × 832 px");
  assert.equal(sizeTip("landscape", "openai"), "1536 × 1024 px");
  assert.equal(sizeTip("portrait", null), "832 × 1216 px");
  assert.equal(imageNote("local", status()), "Se genera en tu equipo con el servidor de modelos de http://127.0.0.1:1234.");
  assert.equal(imageNote("openai", status()), OPENAI_NOTE);
  assert.equal(imageNote(null, status()), null);
  assert.equal(promptCounter(899), null);
  assert.equal(promptCounter(900), "900/1000");
  assert.equal(promptCounter(812), null);
  assert.equal(imageDialogView(null, true), "loading");
  assert.equal(imageDialogView(status({ local: ps(false), openai: ps(false) }), false), "empty");
  assert.equal(imageDialogView(status({ enabled: false }), false), "empty");
  assert.equal(imageDialogView(status(), false), "form");
});

test("generateBlocker: copy y orden de los motivos", () => {
  const base = { prompt: "gato", provider: "local" as const, status: status(), busy: none, connected: true };
  assert.equal(generateBlocker(base), null);
  assert.equal(generateBlocker({ ...base, connected: false }), OFFLINE_REASON);
  assert.equal(generateBlocker({ ...base, prompt: "   " }), EMPTY_PROMPT_REASON);
  assert.equal(EMPTY_PROMPT_REASON, "Escribe una descripción");
  assert.equal(generateBlocker({ ...base, provider: null }), "Configura un proveedor para generar imágenes");
  assert.equal(generateBlocker({ ...base, busy: new Set(["image"]) }), IMAGE_BUSY_REASON);
  assert.equal(IMAGE_BUSY_REASON, "Ya se está generando una imagen");
  assert.equal(generateBlocker({ ...base, status: status({ enabled: false }) }), ASSETS_DISABLED_REASON);
});

const stock = (patch: Partial<StockState>): StockState => ({
  query: "",
  orientation: "all",
  phase: "idle",
  searched: "",
  results: [],
  page: 0,
  pages: 0,
  total: 0,
  loadingMore: false,
  error: null,
  ...patch,
});
const photo = { photoId: "a", description: "", photographer: "Ana", username: null, profileUrl: "", width: 1, height: 1, color: null, thumb: null };

test("Unsplash: estados del diálogo, «Más resultados» y nombres accesibles", () => {
  assert.equal(stockView(stock({}), status()), "initial");
  assert.equal(stockView(stock({}), status({ unsplash: ps(false) })), "nokey");
  assert.equal(stockView(stock({ phase: "nokey" }), null), "nokey");
  assert.equal(stockView(stock({ phase: "loading" }), status()), "loading");
  assert.equal(stockView(stock({ phase: "loading", loadingMore: true, results: [photo] }), status()), "results");
  assert.equal(stockView(stock({ phase: "done" }), status()), "empty");
  assert.equal(stockView(stock({ phase: "done", results: [photo] }), status()), "results");
  assert.equal(stockView(stock({ phase: "error" }), status()), "error");
  assert.equal(stockView(stock({ phase: "error", results: [photo] }), status()), "results");
  assert.equal(stockView(stock({ phase: "rate" }), status()), "rate");
  assert.equal(hasMoreStock(stock({ phase: "done", page: 1, pages: 2 })), true);
  assert.equal(hasMoreStock(stock({ phase: "done", page: 2, pages: 2 })), false);
  assert.equal(hasMoreStock(stock({ phase: "loading", page: 1, pages: 2 })), false);
  assert.equal(stockEmptyText("gato azul"), "No hay fotos para «gato azul». Prueba con otras palabras.");
  assert.equal(stockPhotoLabel("Ana", "Taza de café"), "Insertar foto de Ana: Taza de café");
  assert.equal(stockPhotoLabel("Ana", ""), "Insertar foto de Ana");
  assert.equal(STOCK_NO_KEY, "Para buscar fotos, añade la Access Key de tu app de unsplash.com/developers en Ajustes › Proveedores de imágenes. Se aplica sin reiniciar Jav.");
});

const PROVIDERS: ProviderInfo[] = [
  { id: "claude", label: "Claude Code", agentName: "Claude", available: true, models: [] },
  { id: "codex", label: "Codex", agentName: "Codex", available: true, models: [] },
];
const thread = (patch: Partial<ChatThread>): ChatThread =>
  ({ id: "t1", provider: "claude", model: "claude-sonnet-5-5", title: "t", agentName: "Nova", status: "idle", items: [], sessions: {}, createdAt: "", updatedAt: "", settings: { ...defaultSettings("claude"), model: "claude-sonnet-5-5" }, ...patch }) as ChatThread;

test("icono: a quién se encarga, nota y motivos", () => {
  const t1 = thread({});
  const a = iconAgent({ threads: { t1 }, activeThread: "t1", providers: PROVIDERS, preferred: "claude" });
  assert.equal(iconNote(a), "Lo dibuja Nova (Sonnet 5.5) en esta conversación y llega como vectores editables.");
  assert.equal(a.blocked, null);
  const running = iconAgent({ threads: { t1: thread({ status: "running" }) }, activeThread: "t1", providers: PROVIDERS, preferred: "claude" });
  assert.equal(running.blocked, ICON_WORKING_REASON);
  assert.equal(ICON_WORKING_REASON, "El agente está trabajando; espera a que termine o abre otra conversación");
  const ro = thread({ settings: { ...defaultSettings("claude"), permissions: { level: "read", export: false, remoteImages: false } } });
  assert.equal(iconAgent({ threads: { t1: ro }, activeThread: "t1", providers: PROVIDERS, preferred: "claude" }).blocked, ICON_READ_ONLY_REASON);
  // Sin conversación, o la abierta es de un grupo: una nueva con el preferido instalado.
  const grouped = thread({ group: { mode: "split" } as never });
  const fresh = iconAgent({ threads: { t1: grouped }, activeThread: "t1", providers: PROVIDERS, preferred: "claude" });
  assert.equal(fresh.mode, "new");
  assert.match(iconNote(fresh) ?? "", /^Lo dibujará un agente nuevo \(Claude · .+\) y llega como vectores editables\.$/);
  const codexOnly = iconAgent({ threads: {}, activeThread: null, providers: [{ ...PROVIDERS[0]!, available: false }, PROVIDERS[1]!], preferred: "claude" });
  assert.equal(codexOnly.mode === "new" && codexOnly.provider, "codex");
  const nobody = iconAgent({ threads: {}, activeThread: null, providers: PROVIDERS.map((p) => ({ ...p, available: false })), preferred: "claude" });
  assert.equal(nobody.blocked, NO_AGENT_REASON);
  assert.equal(iconNote(nobody), null);
  const base = { prompt: "cohete", agent: a, busy: none, connected: true, status: status() };
  assert.equal(iconBlocker(base), null);
  assert.equal(iconBlocker({ ...base, prompt: "" }), EMPTY_PROMPT_REASON);
  assert.equal(iconBlocker({ ...base, agent: nobody }), NO_AGENT_REASON);
  assert.equal(iconBlocker({ ...base, busy: new Set(["icon"]) }), "Ya se está dibujando un icono");
});

const DOC = {
  format: "jav",
  version: 2,
  pages: [
    {
      id: "p1",
      name: "Página",
      children: [
        { id: "att", type: "image", name: "a", x: 0, y: 0, width: 1, height: 1, src: "attachment:abc" },
        { id: "remote", type: "image", name: "r", x: 0, y: 0, width: 1, height: 1, src: "https://ejemplo.com/a.png" },
        { id: "svg", type: "image", name: "s", x: 0, y: 0, width: 1, height: 1, src: "data:image/svg+xml;base64,AAAA" },
        { id: "rect", type: "rect", name: "q", x: 0, y: 0, width: 1, height: 1 },
      ],
    },
    { id: "lib", name: "Librería", library: "lib-x", children: [{ id: "libimg", type: "image", name: "l", x: 0, y: 0, width: 1, height: 1, src: "attachment:x" }] },
  ],
} as unknown as JavDocument;

test("quitar fondo y vectorizar: motivos por imagen, modelo y trabajos", () => {
  const input = { doc: DOC, nodeId: "att", status: status(), busy: none, connected: true };
  assert.deepEqual(processReasons(input), { removeBackground: null, vectorize: null });
  assert.deepEqual(processReasons({ ...input, status: status({ backgroundModel: ps(false) }) }), { removeBackground: MODEL_REASON, vectorize: null });
  assert.equal(MODEL_REASON, "Instala el modelo con npm run models:bg y recarga");
  assert.equal(processReasons({ ...input, nodeId: "remote" }).vectorize, TARGET_REASON);
  assert.equal(TARGET_REASON, "Solo se procesan imágenes guardadas en Jav");
  assert.equal(processReasons({ ...input, nodeId: "svg" }).removeBackground, TARGET_REASON);
  assert.equal(processReasons({ ...input, nodeId: "rect" }).vectorize, TARGET_REASON);
  assert.equal(processReasons({ ...input, busy: new Set(["process"]) }).removeBackground, PROCESS_BUSY_REASON);
  assert.equal(PROCESS_BUSY_REASON, "Ya se está procesando una imagen");
  assert.equal(processReasons({ ...input, connected: false }).vectorize, OFFLINE_REASON);
  assert.equal(processReasons({ ...input, status: status({ enabled: false }) }).vectorize, ASSETS_DISABLED_REASON);
  assert.equal(processReasons({ ...input, nodeId: "libimg" }).vectorize, LIBRARY_REASON);
  assert.equal(LIBRARY_REASON, "Esta imagen es de una librería: cámbiala en su documento");
  assert.equal(isProcessableSrc("data:image/png;base64,AAAA"), true);
  assert.equal(isProcessableSrc("data:image/svg+xml,<svg/>"), false);
  assert.equal(isProcessableSrc(undefined), false);
  assert.equal(clampColors(1), 2);
  assert.equal(clampColors("40"), 16);
  assert.equal(clampColors("6.4"), 6);
  assert.equal(clampColors(null), null);
});
