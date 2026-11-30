/** Encargos fijos del benchmark de diseño (`bench-design.ts`) y del juez por pares (`bench-judge.ts`). */

export interface Brief {
  id: string;
  title: string;
  frames: { id: string; width: number; height: number }[];
  prompt: string;
}

export const scope = (ids: string[]) =>
  `Trabaja solo dentro de ${ids.length > 1 ? "los frames" : "el frame"} ${ids.map((i) => `\`${i}\``).join(", ")} (ya ${ids.length > 1 ? "existen y están vacíos" : "existe y está vacío"}). No crees otros frames raíz ni toques el resto de la página.`;

export const BRIEFS: Brief[] = [
  { id: "pricing", title: "Tarjeta de precios (escritorio)", frames: [{ id: "b-pricing", width: 1280, height: 800 }],
    prompt: "Diseña una tarjeta de precios para el plan Pro en escritorio: nombre del plan, precio mensual, 4 ventajas y un botón principal." },
  { id: "login", title: "Login móvil 390×844", frames: [{ id: "b-login", width: 390, height: 844 }],
    prompt: "Diseña una pantalla de inicio de sesión móvil: marca, título, email, contraseña con «mostrar», botón Entrar, enlace «¿Olvidaste tu contraseña?» y alternativa con Google." },
  { id: "dashboard", title: "Cabecera de dashboard con 4 KPIs (1440)", frames: [{ id: "b-dashboard", width: 1440, height: 360 }],
    prompt: "Diseña la cabecera de un dashboard de 1440 px: título, selector de rango de fechas, acción principal y 4 KPIs (ingresos, usuarios activos, conversión, cancelaciones) con su variación frente al periodo anterior." },
  { id: "settings", title: "Formulario de ajustes", frames: [{ id: "b-settings", width: 1280, height: 900 }],
    prompt: "Diseña un formulario de ajustes de perfil: nombre, email, zona horaria (desplegable), idioma, 3 interruptores de notificaciones, Guardar/Cancelar y un error de validación visible en el email." },
  { id: "hero", title: "Hero de landing", frames: [{ id: "b-hero", width: 1440, height: 900 }],
    prompt: "Diseña el hero de una landing para una app de facturación para autónomos: titular, subtítulo, 2 CTAs, prueba social y una maqueta del producto construida con formas." },
  { id: "deck", title: "Mini deck de 3 diapositivas", frames: [1, 2, 3].map((n) => ({ id: `b-deck-${n}`, width: 1280, height: 720 })),
    prompt: "Diseña un mini deck de 3 diapositivas: portada, problema con 3 puntos y cierre con llamada a la acción. Mismo estilo en las tres." },
];

/** Segundo conjunto (`--set extended|all`): otros patrones, para no optimizar solo contra los 6 de siempre. */
export const EXTENDED_BRIEFS: Brief[] = [
  { id: "onboarding", title: "Onboarding móvil", frames: [{ id: "b-onboarding", width: 390, height: 844 }],
    prompt: "Diseña la primera pantalla del onboarding de una app de hábitos en móvil: ilustración construida con formas, título, texto breve, indicador de 3 pasos y botones Siguiente y Saltar." },
  { id: "plans", title: "Tabla de 3 planes", frames: [{ id: "b-plans", width: 1440, height: 900 }],
    prompt: "Diseña una sección de precios con 3 planes (Básico, Pro recomendado y Empresa), selector mensual/anual con el ahorro anual y una comparación de 5 funciones." },
  { id: "empty", title: "Estado vacío con barra lateral", frames: [{ id: "b-empty", width: 1280, height: 800 }],
    prompt: "Diseña el estado vacío de la lista de proyectos de una app de gestión con barra lateral: ilustración con formas, título, explicación de una línea, acción principal «Crear proyecto» y una secundaria." },
  { id: "checkout", title: "Checkout", frames: [{ id: "b-checkout", width: 1280, height: 900 }],
    prompt: "Diseña un checkout de escritorio: datos de envío, método de pago con tarjeta, resumen del pedido con 3 productos, subtotal, envío, total y botón Pagar." },
  { id: "article", title: "Artículo de blog", frames: [{ id: "b-article", width: 1280, height: 1100 }],
    prompt: "Diseña la página de un artículo de blog: cabecera del sitio, título, autor con avatar y fecha, imagen de portada hecha con formas, 3 párrafos, una cita destacada y artículos relacionados." },
  { id: "finance", title: "App de finanzas en modo oscuro", frames: [{ id: "b-finance", width: 390, height: 844 }],
    prompt: "Diseña la pantalla principal de una app de finanzas móvil en modo oscuro: saldo total, 3 accesos rápidos, lista de 5 movimientos recientes con importe y tab bar inferior." },
];
export const ALL_BRIEFS = [...BRIEFS, ...EXTENDED_BRIEFS];
