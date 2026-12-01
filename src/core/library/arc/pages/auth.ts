import type { JavNode } from "../../../model/types.ts";
import { col, icon, line, medium, SHADOW_RAISED, small, t } from "../parts.ts";
import { mark } from "../blocks/shell.ts";
import { actions, checkbox, BRAND_SOFT, blockCard, box, codeSlots, ghost, glass, heading, iconBox, input, kbd, meter, mono, muted, orRule, paint, primary, providerButton, secondary, select, spacer, use } from "./kit.ts";

/**
 * Bloques de acceso y bienvenida de Arc: Login Centered, Login Immersive, Login Split, Signup Form, Magic Link,
 * OTP Input, Two-Factor Setup, Onboarding Survey, Onboarding Illustration y Multi-Step Form. Estado de reposo.
 */

const providers = (id: string): JavNode =>
  line(id, "$arc.space.2", [providerButton(`${id}-google`, "G", "$arc.series-1", "Google"), providerButton(`${id}-github`, "G", "$arc.foreground", "GitHub")], { width: "fill" });

const footer = (id: string, text: string, linkText: string): JavNode =>
  line(id, 4, [small(`${id}-text`, text, { fontSize: "$arc.text.size.sm" }), medium(`${id}-link`, linkText)], { width: "fill", justify: "center" });

const intro = (id: string, title: string, text: string, center = false, size = "$arc.text.size.xl"): JavNode =>
  col(id, "$arc.space.2", [heading(`${id}-title`, title, size), muted(`${id}-text`, text, { width: "fill", ...(center ? { textAlign: "center" } : {}) })], { width: "fill", ...(center ? { align: "center" } : {}) });

// Login Centered: tarjeta sobre anillos concéntricos; la passkey va primero.
const ring = (id: string, size: number, cx: number, cy: number, color: string): JavNode => ({ id, type: "ellipse", name: "Anillo", x: cx - size / 2, y: cy - size / 2, width: size, height: size, stroke: { color, width: 1 } });

const loginCentered: JavNode = {
  id: "arc-block-login-centered",
  type: "frame",
  name: "Arc/Block/LoginCentered",
  reusable: true,
  width: 960,
  height: 720,
  layout: "none",
  clip: true,
  fill: "$arc.background",
  children: [
    ring("arc-block-login-centered-ring-1", 1100, 480, 360, "$arc.border-subtle"),
    ring("arc-block-login-centered-ring-2", 820, 480, 360, "$arc.border-subtle"),
    ring("arc-block-login-centered-ring-3", 560, 480, 360, "$arc.border"),
    col("arc-block-login-centered-card", "$arc.space.5", [
      col("arc-block-login-centered-head", "$arc.space.3", [mark("arc-block-login-centered-mark", "A", 40), intro("arc-block-login-centered-intro", "Bienvenido de nuevo", "Entra en tu cuenta de Arc.", true)], { width: "fill", align: "center" }),
      primary("arc-block-login-centered-passkey", "Entrar con passkey", { width: "fill" }),
      orRule("arc-block-login-centered-or"),
      providers("arc-block-login-centered-providers"),
      secondary("arc-block-login-centered-email", "Recibir un código por correo", { width: "fill" }),
      footer("arc-block-login-centered-footer", "¿No tienes cuenta?", "Regístrate"),
    ], { x: 290, y: 140, width: 380, padding: "$arc.space.8", radius: "$arc.radius.surface", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
    small("arc-block-login-centered-legal", "Inicio de sesión único · Privacidad", { x: 380, y: 670, width: 200, textAlign: "center" }),
  ],
};

// Login Immersive: tarjeta de cristal con enlace mágico sobre una foto de atardecer (degradado).
const DUSK = paint({ type: "linear", angle: 180, stops: ["$arc.series-2", "$arc.gradient-from", "$arc.series-3"] });

const loginImmersive = col(
  "arc-block-login-immersive",
  0,
  [
    col("arc-block-login-immersive-card", "$arc.space.5", [
      iconBox("arc-block-login-immersive-icon", "mail", 44, "$arc.accent-tint", "$arc.accent-strong"),
      intro("arc-block-login-immersive-intro", "Entra sin contraseña", "Te enviamos un enlace mágico. Caduca en 15 minutos."),
      input("arc-block-login-immersive-email", "lucia@lumen.studio", { label: "Correo" }),
      primary("arc-block-login-immersive-send", "Enviar enlace", { width: "fill" }),
      line("arc-block-login-immersive-note", "$arc.space.2", [icon("arc-block-login-immersive-note-icon", "lock", 14), small("arc-block-login-immersive-note-text", "Solo funciona en este dispositivo.")], { width: "fill", justify: "center" }),
    ], { width: 400, padding: "$arc.space.8", radius: "$arc.radius.surface", fill: glass("$arc.surface", 0.78), backdropBlur: 24, stroke: { color: "$arc.border", width: 1 }, shadow: SHADOW_RAISED }),
    line("arc-block-login-immersive-credit", 6, [icon("arc-block-login-immersive-credit-icon", "camera", 14, "$arc.gradient-foreground"), small("arc-block-login-immersive-credit-text", "Cabo de Gata al anochecer", { color: "$arc.gradient-foreground" })]),
  ],
  { name: "Arc/Block/LoginImmersive", reusable: true, width: 1200, height: 720, align: "center", justify: "center", gap: "$arc.space.6", fill: DUSK },
);

// Login Split: formulario a la izquierda (correo primero) y foto a la derecha.
const loginSplit = line(
  "arc-block-login-split",
  0,
  [
    col("arc-block-login-split-form-side", "$arc.space.8", [
      line("arc-block-login-split-brand", 10, [mark("arc-block-login-split-mark", "A"), medium("arc-block-login-split-brand-name", "Atlas", { fontSize: "$arc.text.size.base" })]),
      col("arc-block-login-split-form", "$arc.space.5", [
        intro("arc-block-login-split-intro", "Entra en Atlas", "Escribe tu correo y te pedimos la contraseña después.", false, "$arc.text.size.2xl"),
        providers("arc-block-login-split-providers"),
        orRule("arc-block-login-split-or", "o con tu correo"),
        input("arc-block-login-split-email", "nombre@empresa.com", { label: "Correo de trabajo", placeholder: true }),
        primary("arc-block-login-split-continue", "Continuar", { width: "fill" }),
        footer("arc-block-login-split-footer", "¿Nuevo en Atlas?", "Crea una cuenta"),
      ], { width: 360 }),
      small("arc-block-login-split-legal", "Al continuar aceptas los Términos y la Política de privacidad."),
    ], { width: "fill", height: "fill", padding: [48, 64], justify: "between" }),
    col("arc-block-login-split-photo-side", 0, [
      col("arc-block-login-split-photo", "$arc.space.3", [
        spacer("arc-block-login-split-photo-gap"),
        t("arc-block-login-split-quote", "«Atlas nos devolvió las mañanas: el equipo ve el estado de todo sin reuniones.»", { fontFamily: "$arc.font.display", fontSize: "$arc.text.size.xl", letterSpacing: -0.66, color: "$arc.gradient-foreground", width: "fill" }),
        small("arc-block-login-split-quote-who", "Marta Ibáñez · Operaciones en Norte", { fontSize: "$arc.text.size.sm", color: "$arc.gradient-foreground" }),
      ], { width: "fill", height: "fill", justify: "end", padding: "$arc.space.10", radius: "$arc.radius.surface", fill: paint({ type: "linear", angle: 160, stops: ["$arc.gradient-to", "$arc.gradient-from", "$arc.series-2"] }) }),
    ], { width: 560, height: "fill", padding: 16 }),
  ],
  { name: "Arc/Block/LoginSplit", reusable: true, width: 1200, height: 720, align: "start", fill: "$arc.background" },
);

// Signup Form: validación por campo y fuerza de contraseña.
const strength = (id: string): JavNode =>
  line(id, "$arc.space.2", [
    ...[0, 1, 2, 3].map((i) => box(`${id}-seg-${i}`, "Segmento", "fill", 4, i < 3 ? "$arc.success" : "$arc.track", { radius: 999 })),
    small(`${id}-label`, "Fuerte", { color: "$arc.success", fontWeight: "$arc.text.weight.medium" }),
  ], { width: "fill" });

const signupForm = blockCard("arc-block-signup-form", "SignupForm", 420, [
  intro("arc-block-signup-form-intro", "Crea tu cuenta", "Empieza con tu correo de trabajo. Podrás invitar a tu equipo después."),
  providers("arc-block-signup-form-providers"),
  orRule("arc-block-signup-form-or"),
  input("arc-block-signup-form-name", "Lucía Campos", { label: "Nombre completo" }),
  input("arc-block-signup-form-email", "lucia@lumen.studio", { label: "Correo de trabajo" }),
  col("arc-block-signup-form-password-field", "$arc.space.2", [use("arc-block-signup-form-password", "arc-password", { "arc-password-label": { text: "Contraseña" } }, { width: "fill" }), strength("arc-block-signup-form-strength")], { width: "fill" }),
  checkbox("arc-block-signup-form-updates", false, "Quiero recibir novedades del producto"),
  primary("arc-block-signup-form-submit", "Crear cuenta", { width: "fill" }),
  small("arc-block-signup-form-legal", "Al crear la cuenta aceptas los Términos y la Política de privacidad.", { width: "fill", textAlign: "center" }),
  footer("arc-block-signup-form-footer", "¿Ya tienes cuenta?", "Entra"),
], { padding: "$arc.space.8" });

// Magic Link: sin contraseña, con corrección de erratas en el correo.
const magicLink = blockCard("arc-block-magic-link", "MagicLink", 400, [
  intro("arc-block-magic-link-intro", "Entra con un enlace", "Te enviamos un enlace de un solo uso a tu correo."),
  col("arc-block-magic-link-providers", "$arc.space.2", [providerButton("arc-block-magic-link-google", "G", "$arc.series-1", "Continuar con Google"), providerButton("arc-block-magic-link-github", "G", "$arc.foreground", "Continuar con GitHub")], { width: "fill" }),
  orRule("arc-block-magic-link-or"),
  col("arc-block-magic-link-field", "$arc.space.2", [
    input("arc-block-magic-link-email", "lucia@gmial.com", { label: "Correo" }),
    line("arc-block-magic-link-typo", 6, [icon("arc-block-magic-link-typo-icon", "sparkles", 14, "$arc.accent"), small("arc-block-magic-link-typo-text", "¿Quisiste decir"), medium("arc-block-magic-link-typo-fix", "lucia@gmail.com", { fontSize: "$arc.text.size.xs", letterSpacing: 0, textDecoration: "underline" }), small("arc-block-magic-link-typo-q", "?")], { width: "fill" }),
  ], { width: "fill" }),
  primary("arc-block-magic-link-send", "Enviar enlace mágico", { width: "fill" }),
  small("arc-block-magic-link-note", "Sin contraseñas que recordar. El enlace caduca en 15 minutos.", { width: "fill", textAlign: "center" }),
], { padding: "$arc.space.8" });

// OTP Input: seis cifras con pegado y teclado.
const otpInput = blockCard("arc-block-otp-input", "OtpInput", 440, [
  col("arc-block-otp-input-head", "$arc.space.3", [iconBox("arc-block-otp-input-icon", "mail-check", 44), intro("arc-block-otp-input-intro", "Revisa tu correo", "Enviamos un código de seis cifras a lucia@lumen.studio.", true)], { width: "fill", align: "center" }),
  codeSlots("arc-block-otp-input-code", "482"),
  primary("arc-block-otp-input-verify", "Verificar", { width: "fill" }),
  line("arc-block-otp-input-resend", 4, [small("arc-block-otp-input-resend-text", "¿No te ha llegado?", { fontSize: "$arc.text.size.sm" }), medium("arc-block-otp-input-resend-link", "Reenviar en 0:42", { color: "$arc.text-muted" })], { width: "fill", justify: "center" }),
], { padding: "$arc.space.8", align: "center" });

// Two-Factor Setup: misma tarjeta fija en los tres pasos.
const twoFactorSetup = blockCard("arc-block-two-factor-setup", "TwoFactorSetup", 460, [
  line("arc-block-two-factor-setup-steps", "$arc.space.2", [
    ...[0, 1, 2].map((i) => box(`arc-block-two-factor-setup-step-${i}`, "Paso", i === 0 ? 24 : 8, 8, i === 0 ? "$arc.accent" : "$arc.border-strong", { radius: 999 })),
    spacer("arc-block-two-factor-setup-steps-gap"),
    small("arc-block-two-factor-setup-steps-text", "Paso 1 de 3"),
  ], { width: "fill" }),
  intro("arc-block-two-factor-setup-intro", "Escanea el código", "Ábrelo con tu app de autenticación: 1Password, Authy o Google Authenticator."),
  line("arc-block-two-factor-setup-qr-row", "$arc.space.5", [
    line("arc-block-two-factor-setup-qr", 0, [icon("arc-block-two-factor-setup-qr-icon", "qr-code", 120, "$arc.foreground")], { width: 152, height: 152, justify: "center", radius: "$arc.radius.panel", fill: "$arc.surface", stroke: { color: "$arc.border", width: 1 } }),
    col("arc-block-two-factor-setup-manual", "$arc.space.2", [
      medium("arc-block-two-factor-setup-manual-title", "¿No puedes escanearlo?"),
      small("arc-block-two-factor-setup-manual-text", "Introduce esta clave a mano en la app.", { width: "fill" }),
      line("arc-block-two-factor-setup-key", 0, [mono("arc-block-two-factor-setup-key-text", "JBSW Y3DP EHPK 3PXP")], { width: "fill", padding: [8, 10], radius: 10, fill: "$arc.surface-muted" }),
      use("arc-block-two-factor-setup-copy", "arc-copy-button", { "arc-copy-button-label": { text: "Copiar clave" } }),
    ], { width: "fill" }),
  ], { width: "fill" }),
  col("arc-block-two-factor-setup-code", "$arc.space.2", [medium("arc-block-two-factor-setup-code-label", "Código de la app"), codeSlots("arc-block-two-factor-setup-slots", "1937", 44)], { width: "fill" }),
  actions("arc-block-two-factor-setup-actions", [ghost("arc-block-two-factor-setup-cancel", "Cancelar"), primary("arc-block-two-factor-setup-next", "Continuar")]),
], { padding: "$arc.space.8" });

// Onboarding Survey: una pregunta por paso con tarjetas grandes y atajos 1–4.
const option = (id: string, n: string, glyph: string, title: string, text: string, selected = false): JavNode =>
  col(id, "$arc.space.3", [
    line(`${id}-top`, 0, [iconBox(`${id}-icon`, glyph, 36, selected ? "$arc.accent-subtle" : "$arc.surface-muted", selected ? "$arc.accent-strong" : "$arc.foreground"), spacer(`${id}-gap`), kbd(`${id}-key`, n)], { width: "fill" }),
    col(`${id}-copy`, 2, [medium(`${id}-title`, title), small(`${id}-text`, text, { width: "fill" })], { width: "fill" }),
  ], { name: title, width: "fill", padding: "$arc.space.4", radius: "$arc.radius.panel", fill: selected ? "$arc.accent-tint" : "$arc.surface", stroke: selected ? { color: "$arc.accent", width: 2 } : { color: "$arc.border", width: 1 } });

const onboardingSurvey = blockCard("arc-block-onboarding-survey", "OnboardingSurvey", 600, [
  line("arc-block-onboarding-survey-progress", "$arc.space.3", [small("arc-block-onboarding-survey-progress-text", "Pregunta 2 de 4"), meter("arc-block-onboarding-survey-progress-bar", 160, 0.5)], { width: "fill", justify: "between" }),
  intro("arc-block-onboarding-survey-intro", "¿Para qué usarás Arc?", "Ajustamos tu espacio según lo que elijas. Puedes cambiarlo después.", false, "$arc.text.size.2xl"),
  line("arc-block-onboarding-survey-row-1", "$arc.space.3", [
    option("arc-block-onboarding-survey-design", "1", "pen-tool", "Diseño de producto", "Interfaces, prototipos y sistemas."),
    option("arc-block-onboarding-survey-code", "2", "code", "Desarrollo", "Componentes listos para producción.", true),
  ], { width: "fill" }),
  line("arc-block-onboarding-survey-row-2", "$arc.space.3", [
    option("arc-block-onboarding-survey-marketing", "3", "megaphone", "Marketing", "Landings y campañas."),
    option("arc-block-onboarding-survey-other", "4", "sparkles", "Otra cosa", "Cuéntanos en el siguiente paso."),
  ], { width: "fill" }),
  actions("arc-block-onboarding-survey-actions", [ghost("arc-block-onboarding-survey-back", "Atrás"), primary("arc-block-onboarding-survey-next", "Continuar")], line("arc-block-onboarding-survey-hint", 6, [kbd("arc-block-onboarding-survey-hint-key", "Intro"), small("arc-block-onboarding-survey-hint-text", "para continuar")])),
], { padding: "$arc.space.8", gap: "$arc.space.6" });

// Onboarding Illustration: tarjeta compacta con ilustración de líneas por pasos.
const onboardingIllustration = blockCard("arc-block-onboarding-illustration", "OnboardingIllustration", 400, [
  line("arc-block-onboarding-illustration-art", "$arc.space.5", [
    iconBox("arc-block-onboarding-illustration-folder", "folder-open", 88, "$arc.surface", "$arc.foreground"),
    icon("arc-block-onboarding-illustration-arrow", "arrow-right", 18),
    col("arc-block-onboarding-illustration-files", "$arc.space.2", [iconBox("arc-block-onboarding-illustration-file-1", "file-text", 36, "$arc.surface"), iconBox("arc-block-onboarding-illustration-file-2", "users", 36, "$arc.surface"), iconBox("arc-block-onboarding-illustration-file-3", "award", 36, "$arc.surface")]),
  ], { width: "fill", height: 200, justify: "center", radius: "$arc.radius.panel", fill: BRAND_SOFT, stroke: { color: "$arc.border", width: 1 } }),
  intro("arc-block-onboarding-illustration-intro", "Reúne tus archivos", "Crea una carpeta para el proyecto y arrastra lo que ya tengas. Lo ordenamos por ti."),
  line("arc-block-onboarding-illustration-foot", "$arc.space.2", [
    line("arc-block-onboarding-illustration-dots", 6, [0, 1, 2, 3].map((i) => box(`arc-block-onboarding-illustration-dot-${i}`, "Paso", i === 0 ? 18 : 6, 6, i === 0 ? "$arc.foreground" : "$arc.border-strong", { radius: 999 }))),
    spacer("arc-block-onboarding-illustration-gap"),
    ghost("arc-block-onboarding-illustration-skip", "Saltar"),
    primary("arc-block-onboarding-illustration-next", "Siguiente"),
  ], { width: "fill" }),
]);

// Multi-Step Form: una decisión por paso y el progreso guardado.
const multiStepForm = blockCard("arc-block-multi-step-form", "MultiStepForm", 680, [
  use("arc-block-multi-step-form-stepper", "arc-stepper", {
    "arc-step-1-title": { text: "Cuenta" }, "arc-step-1-description": { text: "Hecho" },
    "arc-step-2-title": { text: "Empresa" }, "arc-step-2-description": { text: "En curso" },
    "arc-step-3-title": { text: "Equipo" }, "arc-step-3-description": { text: "Invitaciones" },
    "arc-step-4-title": { text: "Confirmar" }, "arc-step-4-description": { text: "Revisar y crear" },
  }, { width: "fill" }),
  col("arc-block-multi-step-form-body", "$arc.space.4", [
    intro("arc-block-multi-step-form-intro", "Cuéntanos sobre tu empresa", "Lo usamos para sugerirte plantillas y el plan adecuado."),
    line("arc-block-multi-step-form-row", "$arc.space.4", [input("arc-block-multi-step-form-company", "Lumen Studio", { label: "Nombre de la empresa" }), select("arc-block-multi-step-form-size", "11–50 personas", "Tamaño")], { width: "fill", align: "start" }),
    select("arc-block-multi-step-form-sector", "Software y SaaS", "Sector"),
  ], { width: "fill", padding: ["$arc.space.5", 0, 0, 0], stroke: { color: "$arc.border-subtle", width: 1, sides: ["top"] } }),
  actions("arc-block-multi-step-form-actions", [secondary("arc-block-multi-step-form-back", "Atrás"), primary("arc-block-multi-step-form-next", "Continuar")], line("arc-block-multi-step-form-saved", 6, [icon("arc-block-multi-step-form-saved-icon", "cloud-check", 16, "$arc.success"), small("arc-block-multi-step-form-saved-text", "Progreso guardado", { fontSize: "$arc.text.size.sm" })])),
], { padding: "$arc.space.8", gap: "$arc.space.6" });

export const ARC_AUTH_BLOCKS = { loginCentered, loginImmersive, loginSplit, signupForm, magicLink, otpInput, twoFactorSetup, onboardingSurvey, onboardingIllustration, multiStepForm };

