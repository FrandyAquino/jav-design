export const OPS_REFERENCE = `Formato de jav_batch_design: un arreglo "ops" (máx. 40) que se aplica de forma atómica.
- {"op":"insert","parent":"<id>|null","index":0,"node":{...},"as":"alias"}  → crea un nodo (con children anidados si es frame)
- {"op":"update","id":"<id>","props":{...}}   → cambia props; valor null borra la prop. "instancia/hijo" crea un override.
- {"op":"replace","id":"<id>","node":{...}}   → sustituye el nodo completo
- {"op":"delete","id":"<id>"}
- {"op":"move","id":"<id>","parent":"<id>|null","index":0}
- {"op":"duplicate","id":"<id>","parent":"<id>","props":{...},"as":"alias"}
Alias: "as":"card" en una op permite usar "@card" como id en ops posteriores del mismo lote. Dentro de node también vale "as".

Tipos de nodo: frame, rect, ellipse, text, image, icon, instance.
Props comunes: name, x, y (solo en raíz o en frames con layout "none"), width/height (número | "fill" | "hug"),
visible, opacity, fill (color, gradiente CSS o $variable), stroke {color,width}, radius (n | [tl,tr,br,bl]),
shadow {x,y,blur,spread,color}, clip.
Frame: layout ("none"|"horizontal"|"vertical"), gap, padding (n | [v,h] | [t,r,b,l]), align (start|center|end|stretch),
justify (start|center|end|between), wrap, children.
Text: text, fontSize, fontWeight, fontFamily, color, lineHeight (multiplicador), letterSpacing, textAlign.
Image: src (URL o data URI), fit (cover|contain). Icon: icon (nombre Lucide en kebab-case, p. ej. "arrow-right"), color.
Componentes: frame con "reusable": true. Instancia: {"type":"instance","ref":"<idComponente>","overrides":{"<idHijo>":{...}}}.
Variables: cualquier valor "$nombre" (p. ej. "$jav.violet", "$jav.space.md") se resuelve contra las variables del documento.`;

const GUIDELINES: Record<string, string> = {
  workflow: `# Flujo de trabajo Jav

1. Orientarte: jav_get_state (documento activo, selección, pantallas, componentes, cantidad de variables).
2. Reutilizar: jav_get_variables y jav_get_nodes sobre los componentes (reusable) antes de crear nada nuevo.
   Si faltan componentes base, jav_import_kit("shadcn") trae Button, Input, Card, Tabs, Alert… (tema "kits").
3. Ubicar: jav_find_space para colocar pantallas nuevas sin solapar las existentes.
4. Construir por secciones: un jav_batch_design por bloque lógico (header, hero, lista...). Usa alias "as" y "@alias".
5. Verificar: jav_screenshot del frame tras cada sección. Corrige lo que se vea mal antes de seguir.
6. Cerrar: revisa la pantalla completa con jav_screenshot y resume lo que hiciste.
7. Código (si lo piden): jav_export_react con dir absoluto → componente .tsx + tema Tailwind v4.

Reglas:
- Usa auto-layout (layout horizontal/vertical) en vez de posiciones absolutas dentro de pantallas.
- Usa "fill" para que los hijos ocupen el ancho del padre y "hug" para que se ajusten al contenido.
- Usa las variables $jav.* para color, radio y espaciado; crea variables nuevas con jav_set_variables si faltan.
- Instancia componentes existentes y personaliza con overrides o con update a "instancia/hijo".
- Pon "name" descriptivo a cada frame; el usuario lo ve en el panel de capas.
- Si una op falla, el lote entero se descarta: lee el error, corrige y reintenta.`,

  layout: `# Layout en Jav

- Pantallas: frame raíz con tamaño fijo (escritorio 1440×900 o 1280×800, móvil 390×844), layout "vertical", clip true.
- Secciones: frames hijos con width "fill" y height "hug".
- Filas: layout "horizontal", align "center", justify "between" para separar extremos.
- Espaciado: gap para separación entre hijos, padding para el aire interior. Escala sugerida: 4, 8, 12, 16, 24, 32, 48, 64.
- Grids de tarjetas: frame horizontal con wrap true y gap, o filas horizontales con hijos width "fill".
- Texto largo: width "fill" (o un número) para que haga salto de línea; "hug" lo deja en una sola línea.
- x/y solo cuentan en la raíz o dentro de frames con layout "none" (composiciones libres, ilustraciones).`,

  components: `# Componentes en Jav

- Un componente es un frame con "reusable": true. Puede vivir en un frame "kit" separado de las pantallas.
- Instancia: {"type":"instance","ref":"jav-button"}. Hereda todo el árbol del componente.
- Las props de la instancia (x, y, width, height, fill, padding...) sobrescriben las de la raíz del componente.
- Los hijos internos se personalizan con overrides por id del hijo: {"overrides":{"btn-label":{"text":"Guardar"}}}
  o con {"op":"update","id":"cta/btn-label","props":{"text":"Guardar"}}.
- Cambiar el componente actualiza todas sus instancias.`,

  "jav-style": `# Estilo Jav

Personalidad: cálida, clara y segura. Mucho aire, esquinas suaves y un único color fuerte.
- Marca: $jav.violet (#5B4BFF). Acento cálido: $jav.coral. Positivo: $jav.mint.
- Fondo de pantalla $jav.paper, superficies $jav.surface con borde $jav.line de 1 px.
- Texto principal $jav.ink, secundario $jav.muted.
- Tipografía Inter: títulos 28–40 px peso 700 con letterSpacing negativo (-0.5 a -1); cuerpo 14–16 px; etiquetas 12–13 px peso 600.
- Radios: $jav.radius.sm (8) en botones, $jav.radius.md (14) en tarjetas, $jav.radius.lg (22) en contenedores grandes.
- Iconos Lucide de 16–20 px, del mismo color que el texto que acompañan.
- Usa el violeta en una sola acción principal por pantalla.`,

  kits: `# Kits de componentes

- jav_list_kits lista los kits; jav_import_kit los trae al documento activo (variables + componentes + demo opcional).
- shadcn: variables con los nombres de shadcn/ui ($primary, $muted-foreground, $border, $radius.md…).
  Componentes: sh-button (+ -secondary, -outline, -ghost, -destructive), sh-badge (+ variantes), sh-input, sh-field,
  sh-select, sh-textarea, sh-checkbox(-off), sh-switch(-off), sh-avatar, sh-progress, sh-separator, sh-tabs, sh-alert, sh-card.
  Los textos internos se cambian con overrides: {"sh-button-label":{"text":"Guardar"}}.
- Construye pantallas con instancias del kit; así jav_export_react genera <ShadcnButtonDefault label="…" /> en vez de divs sueltos.
- Para un diseño con estilo shadcn usa sus variables ($background, $foreground, $card…) en lugar de las $jav.*.`,

  landing: `# Landing pages

Estructura recomendada (frame 1440 de ancho, height "hug", layout vertical):
nav → hero (título 56–72 px, subtítulo, 1–2 CTAs, visual) → prueba social → 3 beneficios → demo/visual → precios → FAQ → CTA final → footer.
Contenido centrado en un ancho máximo de ~1120 px con padding lateral. Secciones con padding vertical 96–128.`,

  mobile: `# Pantallas móviles

Frame 390×844, layout vertical, clip true. Barra de estado 44–54 px, contenido con padding horizontal 20,
navegación inferior de 64–84 px con 4–5 iconos. Áreas táctiles de al menos 44×44. Texto base 15–17 px.`,
};

export const GUIDELINE_TOPICS = Object.keys(GUIDELINES);

export function guidelines(topic: string): string {
  if (topic === "ops") return OPS_REFERENCE;
  const text = GUIDELINES[topic];
  if (!text) throw new Error(`tema desconocido "${topic}"; disponibles: ops, ${GUIDELINE_TOPICS.join(", ")}`);
  return text;
}
