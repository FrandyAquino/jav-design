import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, small, t } from "../parts.ts";
import { badge, blockCard, chip, dot, ghost, head, iconBtn, input, kbd, listRow, mono, primary, secondary, select, spacer, type Tone, use } from "./kit.ts";

/**
 * Bloques de desarrollo de Arc: Webhooks, Webhook Tester, Env Variables y Domain Verify.
 */

const CODE_BOX: Partial<JavNode> = { width: "fill", padding: "$arc.space.4", radius: "$arc.radius.control", fill: "$arc.surface-muted", stroke: { color: "$arc.border", width: 1 } };

/** Línea de JSON coloreada: clave y valor. */
const jsonLine = (id: string, indent: number, key: string, value: string, kind: "string" | "number" | "plain" = "string"): JavNode =>
  line(id, 0, [
    mono(`${id}-k`, `${"  ".repeat(indent)}${key ? `"${key}": ` : ""}`, { color: "$arc.code.property" }),
    mono(`${id}-v`, value, { color: kind === "string" ? "$arc.code.string" : kind === "number" ? "$arc.code.number" : "$arc.foreground" }),
  ]);

const statCell = (id: string, label: string, value: string, note: string, first = false): JavNode =>
  col(id, 4, [small(`${id}-label`, label), t(`${id}-value`, value, { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.xl", fontWeight: "$arc.text.weight.medium", letterSpacing: -0.44 }), small(`${id}-note`, note)], { name: label, width: "fill", padding: [0, "$arc.space.5"], ...(first ? {} : { stroke: { color: "$arc.border", width: 1, sides: ["left"] } }) });

// Webhooks: historial de entregas, inspector de carga y reintentos.
const delivery = (id: string, tone: Tone, code: string, event: string, when: string, ms: string, active = false): JavNode =>
  line(id, "$arc.space.3", [badge(`${id}-status`, tone, code), mono(`${id}-event`, event, { width: "fill" }), small(`${id}-ms`, ms), small(`${id}-when`, when, { width: 84, textAlign: "right" })], { name: event, width: "fill", height: 44, padding: [0, 12], radius: 14, ...(active ? { fill: "$arc.surface-muted" } : {}) });

const webhooks = blockCard("arc-block-webhooks", "Webhooks", 960, [
  head("arc-block-webhooks-head", "Webhooks", "Enviamos un POST firmado a tu endpoint con cada evento.", secondary("arc-block-webhooks-add", "Añadir endpoint")),
  line("arc-block-webhooks-endpoint", "$arc.space.3", [dot("arc-block-webhooks-endpoint-dot", "$arc.success"), mono("arc-block-webhooks-endpoint-url", "https://api.lumen.studio/hooks/arc", { width: "fill" }), badge("arc-block-webhooks-endpoint-events", "neutral", "6 eventos"), iconBtn("arc-block-webhooks-endpoint-more", "ellipsis")], { width: "fill", height: 48, padding: [0, 8, 0, 16], radius: "$arc.radius.control", stroke: { color: "$arc.border", width: 1 } }),
  line("arc-block-webhooks-stats", 0, [
    statCell("arc-block-webhooks-rate", "Tasa de éxito", "99,2 %", "Últimas 24 h", true),
    statCell("arc-block-webhooks-latency", "Latencia media", "184 ms", "p95 · 412 ms"),
    statCell("arc-block-webhooks-failed", "Fallidas", "3", "2 reintentos programados"),
  ], { width: "fill" }),
  line("arc-block-webhooks-body", "$arc.space.5", [
    col("arc-block-webhooks-list", 2, [
      line("arc-block-webhooks-list-title", 0, [small("arc-block-webhooks-list-title-text", "Entregas recientes", { fontWeight: "$arc.text.weight.medium" })], { width: "fill", padding: [0, 12, 6, 12] }),
      delivery("arc-block-webhooks-d1", "danger", "500", "invoice.paid", "hace 2 min", "3,1 s", true),
      delivery("arc-block-webhooks-d2", "success", "200", "customer.created", "hace 5 min", "142 ms"),
      delivery("arc-block-webhooks-d3", "success", "200", "invoice.paid", "hace 12 min", "188 ms"),
      delivery("arc-block-webhooks-d4", "warning", "429", "subscription.updated", "hace 31 min", "96 ms"),
      delivery("arc-block-webhooks-d5", "success", "200", "customer.updated", "hace 1 h", "171 ms"),
    ], { width: "fill" }),
    col("arc-block-webhooks-inspector", "$arc.space.3", [
      line("arc-block-webhooks-inspector-head", "$arc.space.2", [medium("arc-block-webhooks-inspector-title", "invoice.paid", { width: "fill" }), badge("arc-block-webhooks-inspector-code", "danger", "500 · 3,1 s")], { width: "fill" }),
      col("arc-block-webhooks-payload", 4, [
        mono("arc-block-webhooks-payload-0", "{"),
        jsonLine("arc-block-webhooks-payload-1", 1, "id", "\"evt_9f2a7c\","),
        jsonLine("arc-block-webhooks-payload-2", 1, "type", "\"invoice.paid\","),
        jsonLine("arc-block-webhooks-payload-3", 1, "amount", "7200,", "number"),
        jsonLine("arc-block-webhooks-payload-4", 1, "currency", "\"eur\""),
        mono("arc-block-webhooks-payload-5", "}"),
      ], CODE_BOX),
      small("arc-block-webhooks-inspector-error", "Tu servidor respondió 500 Internal Server Error. Reintentaremos en 4 min.", { color: "$arc.danger", width: "fill" }),
      line("arc-block-webhooks-inspector-actions", "$arc.space.2", [primary("arc-block-webhooks-retry", "Reintentar ahora"), ghost("arc-block-webhooks-copy", "Copiar cURL")], { width: "fill" }),
    ], { width: 380, padding: "$arc.space.4", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", align: "start" }),
]);

// Webhook Tester: eventos de prueba firmados y su recorrido hasta el 200.
const stage = (id: string, glyph: string, text: string, time: string, done = true): JavNode =>
  line(id, "$arc.space.2", [icon(`${id}-icon`, glyph, 16, done ? "$arc.success" : "$arc.text-muted"), t(`${id}-text`, text, { color: done ? "$arc.foreground" : "$arc.text-muted" }), small(`${id}-time`, time)], { name: text });

const webhookTester = blockCard("arc-block-webhook-tester", "WebhookTester", 960, [
  head("arc-block-webhook-tester-head", "Probar webhook", "Envía un evento de prueba firmado a tu endpoint y mira qué responde."),
  line("arc-block-webhook-tester-body", "$arc.space.5", [
    col("arc-block-webhook-tester-request", "$arc.space.4", [
      select("arc-block-webhook-tester-event", "invoice.paid", "Evento"),
      col("arc-block-webhook-tester-payload-field", "$arc.space.2", [
        line("arc-block-webhook-tester-payload-head", 0, [medium("arc-block-webhook-tester-payload-label", "Carga JSON", { width: "fill" }), small("arc-block-webhook-tester-payload-valid", "JSON válido", { color: "$arc.success" })], { width: "fill" }),
        col("arc-block-webhook-tester-payload", 4, [
          mono("arc-block-webhook-tester-p0", "{"),
          jsonLine("arc-block-webhook-tester-p1", 1, "type", "\"invoice.paid\","),
          jsonLine("arc-block-webhook-tester-p2", 1, "invoice", "\"in_1Qx82L\","),
          jsonLine("arc-block-webhook-tester-p3", 1, "amount", "7200,", "number"),
          jsonLine("arc-block-webhook-tester-p4", 1, "test", "true", "number"),
          mono("arc-block-webhook-tester-p5", "}"),
        ], CODE_BOX),
      ], { width: "fill" }),
      line("arc-block-webhook-tester-send-row", "$arc.space.3", [primary("arc-block-webhook-tester-send", "Enviar evento de prueba"), line("arc-block-webhook-tester-shortcut", 4, [kbd("arc-block-webhook-tester-cmd", "⌘"), kbd("arc-block-webhook-tester-enter", "↵")])], { width: "fill" }),
    ], { width: "fill" }),
    col("arc-block-webhook-tester-response", "$arc.space.4", [
      line("arc-block-webhook-tester-stages", "$arc.space.4", [stage("arc-block-webhook-tester-s1", "circle-check", "Firmado", "2 ms"), stage("arc-block-webhook-tester-s2", "circle-check", "Enviado", "18 ms"), stage("arc-block-webhook-tester-s3", "circle-check", "200 OK", "184 ms")], { width: "fill" }),
      use("arc-block-webhook-tester-tabs", "arc-tabs", { "arc-tabs-overview-label": { text: "Cuerpo" }, "arc-tabs-activity-label": { text: "Cabeceras" }, "arc-tabs-settings-label": { text: "Petición" } }),
      col("arc-block-webhook-tester-body-code", 4, [mono("arc-block-webhook-tester-b0", "{"), jsonLine("arc-block-webhook-tester-b1", 1, "received", "true,", "number"), jsonLine("arc-block-webhook-tester-b2", 1, "handler", "\"billing\""), mono("arc-block-webhook-tester-b3", "}")], CODE_BOX),
      col("arc-block-webhook-tester-recent", 0, [
        small("arc-block-webhook-tester-recent-title", "Recientes", { fontWeight: "$arc.text.weight.medium" }),
        listRow("arc-block-webhook-tester-r1", "invoice.paid", [badge("arc-block-webhook-tester-r1-code", "success", "200"), mono("arc-block-webhook-tester-r1-event", "invoice.paid", { width: "fill" }), small("arc-block-webhook-tester-r1-when", "ahora")], true, { padding: [8, 0] }),
        listRow("arc-block-webhook-tester-r2", "customer.deleted", [badge("arc-block-webhook-tester-r2-code", "danger", "404"), mono("arc-block-webhook-tester-r2-event", "customer.deleted", { width: "fill" }), ghost("arc-block-webhook-tester-r2-retry", "Reintentar")], false, { padding: [4, 0] }),
      ], { width: "fill" }),
    ], { width: 420, padding: "$arc.space.4", radius: "$arc.radius.panel", stroke: { color: "$arc.border", width: 1 } }),
  ], { width: "fill", align: "start" }),
]);

// Env Variables: valores enmascarados, ámbitos por entorno, importación de .env y aviso de redespliegue.
const scope = (id: string, letter: string, on: boolean): JavNode =>
  line(id, 0, [small(`${id}-text`, letter, { fontWeight: "$arc.text.weight.medium", color: on ? "$arc.accent-strong" : "$arc.text-muted" })], { width: 24, height: 24, justify: "center", radius: 8, ...(on ? { fill: "$arc.accent-subtle" } : { stroke: { color: "$arc.border", width: 1 } }) });

const envRow = (id: string, key: string, value: string, scopes: boolean[], sensitive = false, first = false): JavNode =>
  listRow(id, key, [
    mono(`${id}-key`, key, { width: 220 }),
    line(`${id}-value-box`, "$arc.space.2", [icon(`${id}-lock`, sensitive ? "lock" : "eye-off", 14), mono(`${id}-value`, value, { color: "$arc.text-secondary", width: "fill" })], { width: "fill" }),
    line(`${id}-scopes`, 4, ["P", "V", "D"].map((l, i) => scope(`${id}-scope-${i}`, l, scopes[i]))),
    iconBtn(`${id}-more`, "ellipsis"),
  ], first);

const envVariables = blockCard("arc-block-env-variables", "EnvVariables", 960, [
  head("arc-block-env-variables-head", "Variables de entorno", "Se cifran en reposo. Los valores sensibles no se pueden volver a leer.", secondary("arc-block-env-variables-import", "Importar .env"), primary("arc-block-env-variables-add", "Añadir variable")),
  line("arc-block-env-variables-redeploy", "$arc.space.3", [icon("arc-block-env-variables-redeploy-icon", "refresh-cw", 16, "$arc.warning"), t("arc-block-env-variables-redeploy-text", "Cambiaste 2 variables de Producción. Redespliega para aplicarlas.", { width: "fill" }), use("arc-block-env-variables-redeploy-btn", "arc-button-sm", { "arc-button-sm-label": { text: "Redesplegar" } })], { width: "fill", padding: [8, 8, 8, 16], radius: "$arc.radius.control", fill: "$arc.warning-subtle", stroke: { color: "$arc.warning-border", width: 1 } }),
  line("arc-block-env-variables-toolbar", "$arc.space.2", [chip("arc-block-env-variables-f-all", "Todos", true, "5"), chip("arc-block-env-variables-f-prod", "Producción", false, "4"), chip("arc-block-env-variables-f-preview", "Preview", false, "3"), chip("arc-block-env-variables-f-dev", "Desarrollo", false, "3"), spacer("arc-block-env-variables-toolbar-gap"), small("arc-block-env-variables-legend", "P · V · D = Producción, Preview, Desarrollo")], { width: "fill" }),
  col("arc-block-env-variables-list", 0, [
    envRow("arc-block-env-variables-r1", "DATABASE_URL", "••••••••••••••••", [true, true, false], true, true),
    envRow("arc-block-env-variables-r2", "STRIPE_SECRET_KEY", "Solo escritura", [true, false, false], true),
    envRow("arc-block-env-variables-r3", "NEXT_PUBLIC_APP_URL", "https://app.lumen.studio", [true, true, true]),
    envRow("arc-block-env-variables-r4", "RESEND_API_KEY", "••••••••••••", [true, true, true], true),
    envRow("arc-block-env-variables-r5", "FEATURE_FLAGS", "beta,new-billing", [false, true, true]),
  ], { width: "fill" }),
  line("arc-block-env-variables-diff", "$arc.space.2", [icon("arc-block-env-variables-diff-icon", "git-compare", 16), small("arc-block-env-variables-diff-text", "Preview y Producción difieren en 2 variables (huella a1f3 ≠ 7c90).", { fontSize: "$arc.text.size.sm", width: "fill" }), ghost("arc-block-env-variables-diff-open", "Ver diferencias")], { width: "fill" }),
]);

// Domain Verify: registros DNS a copiar y un comprobador que marca cada uno.
const dnsRow = (id: string, type: string, name: string, value: string, tone: Tone, status: string, fix?: string, first = false): JavNode =>
  col(id, 6, [
    line(`${id}-main`, "$arc.space.3", [mono(`${id}-type`, type, { width: 56, fontWeight: "$arc.text.weight.medium" }), mono(`${id}-name`, name, { width: 72 }), mono(`${id}-value`, value, { width: "fill", color: "$arc.text-secondary" }), iconBtn(`${id}-copy`, "copy", 28), badge(`${id}-status`, tone, status)], { width: "fill" }),
    ...(fix ? [line(`${id}-fix`, 0, [small(`${id}-fix-text`, fix, { color: tone === "danger" ? "$arc.danger" : "$arc.warning", width: "fill" })], { width: "fill", padding: [0, 0, 0, 68] })] : []),
  ], { name: `${type} ${name}`, width: "fill", padding: ["$arc.space.3", 0], ...(first ? {} : { stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }) });

const domainVerify = blockCard("arc-block-domain-verify", "DomainVerify", 680, [
  head("arc-block-domain-verify-head", "Dominio propio", "Apunta tu dominio a Arc y emitimos el certificado SSL por ti."),
  line("arc-block-domain-verify-add", "$arc.space.2", [input("arc-block-domain-verify-domain", "app.lumen.studio"), secondary("arc-block-domain-verify-save", "Cambiar")], { width: "fill" }),
  col("arc-block-domain-verify-records", 0, [
    line("arc-block-domain-verify-cols", "$arc.space.3", [small("arc-block-domain-verify-col-type", "Tipo", { width: 56 }), small("arc-block-domain-verify-col-name", "Nombre", { width: 72 }), small("arc-block-domain-verify-col-value", "Valor", { width: "fill" })], { width: "fill", padding: [0, 0, 6, 0] }),
    dnsRow("arc-block-domain-verify-a", "A", "@", "76.76.21.21", "success", "Válido", undefined, true),
    dnsRow("arc-block-domain-verify-cname", "CNAME", "app", "cname.arc-dns.com", "warning", "Mal configurado", "Apunta a cname.arcdns.com: falta el guion de arc-dns."),
    dnsRow("arc-block-domain-verify-txt", "TXT", "_arc", "arc-verify=9f2a7c41", "danger", "No encontrado", "Aún no aparece en los resolvers. Puede tardar hasta 1 h."),
  ], { width: "fill" }),
  line("arc-block-domain-verify-foot", "$arc.space.3", [
    line("arc-block-domain-verify-check", "$arc.space.2", [icon("arc-block-domain-verify-check-icon", "loader-circle", 16, "$arc.accent"), small("arc-block-domain-verify-check-text", "Comprobando en 8 resolvers · siguiente intento en 0:24", { fontSize: "$arc.text.size.sm" })], { width: "fill" }),
    line("arc-block-domain-verify-ssl", 6, [icon("arc-block-domain-verify-ssl-icon", "shield", 16), small("arc-block-domain-verify-ssl-text", "SSL pendiente", { fontSize: "$arc.text.size.sm" })]),
  ], { width: "fill", padding: ["$arc.space.4", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
]);

export const ARC_DEVELOPER_PAGES = { webhooks, webhookTester, envVariables, domainVerify };

