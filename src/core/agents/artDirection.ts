/**
 * Dirección de arte por encargo: rompe el «siempre sale lo mismo». Un modelo sin punto de partida vuelve a su media
 * (mismo hero, mismas tarjetas, mismo acento). Aquí el servidor sortea un punto de partida concreto y distinto cada vez
 * y el prompt del turno lo entrega como dato.
 *
 * Dos intensidades:
 * - `base`: creación normal. Una dirección sobria y con carácter; cede ante marca, sistema o indicaciones del encargo.
 * - `experiment`: modo Experimento. Un mundo ajeno a la interfaz, una composición que rompe la plantilla y un gesto
 *   firma; el encargo explícito, el contenido y la legibilidad siguen mandando.
 *
 * Puro: el azar y lo usado hace poco entran como parámetros. Todas las familias son nombres exactos de Google Fonts
 * (lo comprueba la prueba espejo).
 */

export interface TypePair {
  display: string;
  text: string;
  /** Cómo usarla: peso, caja, escala. */
  use: string;
}

export interface World {
  id: string;
  /** De dónde sale el lenguaje visual. */
  name: string;
  look: string;
  palette: string;
  types: readonly TypePair[];
  /** Detalle propio de ese mundo, dibujable con capas de Jav. */
  detail: string;
}

export interface Seed {
  kind: "base" | "experiment";
  world: World;
  type: TypePair;
  composition: { id: string; text: string };
  /** Solo en experimento: una regla autoimpuesta que obliga a salir del camino habitual. */
  constraint?: { id: string; text: string };
}

const t = (display: string, text: string, use: string): TypePair => ({ display, text, use });

/** Direcciones de un producto real: distintas entre sí, todas usables sin sorprender a quien pidió algo normal. */
export const BASE_WORLDS: readonly World[] = [
  {
    id: "papeleria", name: "papelería de estudio", look: "papel cálido, tinta casi negra, filetes finos y aire generoso; nada flota",
    palette: "#F4EFE6 papel, #1D1A16 tinta, #6F675B secundario, #D9CFBE filete, #B4431F acento teja",
    types: [t("Newsreader", "Instrument Sans", "títulos 400–500 grandes con tracking −2 %, texto 15–16"), t("Fraunces", "Geist", "títulos 500 en caja baja, cifras en Geist 500")],
    detail: "numeración de secciones pequeña en el margen y filetes que alinean columnas",
  },
  {
    id: "instrumento", name: "instrumento de precisión", look: "superficie gris fría, retícula visible, lecturas numéricas protagonistas",
    palette: "#E9ECEC base, #0F1717 tinta, #5C6A6A secundario, #C4CCCB líneas, #E8501E señal",
    types: [t("Archivo", "IBM Plex Mono", "Archivo 600 ancho normal; datos en Plex Mono 400"), t("Barlow Semi Condensed", "Barlow", "titulares 600 condensados, texto 400")],
    detail: "marcas de escala (ticks) en bordes de paneles y cifras tabulares grandes",
  },
  {
    id: "botica", name: "botica clara", look: "blanco verdoso, etiquetas ordenadas, contrastes suaves y mucha limpieza sin frialdad",
    palette: "#F3F7F1 base, #12291D tinta, #587063 secundario, #CFDDD0 líneas, #1F7A4D acento, #F2C14E apunte",
    types: [t("Bricolage Grotesque", "Figtree", "títulos 600 ópticos grandes, texto 400"), t("Young Serif", "Hanken Grotesk", "título serif 400, interfaz en grotesca")],
    detail: "etiquetas tipo frasco: nombre, dosis y número en una cartela con doble filete",
  },
  {
    id: "noche", name: "sala de noche", look: "oscuro cálido (no negro puro), una sola fuente de luz y texto crema",
    palette: "#17130F fondo, #221C16 superficie, #F3E9DA texto, #A39582 secundario, #3A3027 líneas, #FFB454 luz",
    types: [t("DM Serif Display", "Manrope", "un único titular serif 400 enorme; el resto Manrope 400–600"), t("Unbounded", "Outfit", "display 500 corto, texto Outfit 400")],
    detail: "una zona iluminada con degradado radial muy contenido que señala lo importante",
  },
  {
    id: "tipografica", name: "tipografía suiza actual", look: "blanco, negro y un color pleno; la escala tipográfica hace toda la jerarquía",
    palette: "#FFFFFF base, #0A0A0A tinta, #737373 secundario, #E2E2E2 líneas, #0047FF pleno",
    types: [t("Inter Tight", "Inter Tight", "titular 600 de 88–140 con tracking −4 %, texto 16"), t("Schibsted Grotesk", "Schibsted Grotesk", "700 para titular, 400 para texto, sin tamaños intermedios")],
    detail: "un bloque de color pleno a sangre que ocupa una celda entera de la retícula",
  },
  {
    id: "campo", name: "cuaderno de campo", look: "verdes y ocres desaturados, fichas, anotaciones precisas",
    palette: "#EFEDE1 base, #24301F tinta, #6C7359 secundario, #CDCBB4 líneas, #55702F musgo, #C98A1B ocre",
    types: [t("Bitter", "Work Sans", "Bitter 600 en títulos, Work Sans 400–500 en interfaz"), t("Zilla Slab", "Karla", "slab 600, datos en Karla")],
    detail: "coordenadas, fechas y medidas como datos secundarios junto a cada pieza",
  },
  {
    id: "porcelana", name: "porcelana y cobalto", look: "blanco azulado, cobalto intenso, formas redondeadas contenidas",
    palette: "#F6F8FC base, #0B1B45 tinta, #5B6890 secundario, #D5DDF0 líneas, #1C3FD1 cobalto, #FF7A59 toque",
    types: [t("Gabarito", "Albert Sans", "títulos 600 compactos, texto 400"), t("Onest", "Onest", "700 grande y 400; sin tercer peso")],
    detail: "trazos cobalto finos dibujando una forma del propio producto",
  },
  {
    id: "terraza", name: "terraza mediterránea", look: "cal, arcilla y azul agua en bloques planos, sombras duras y cortas",
    palette: "#FBF6EC cal, #2B1B12 tinta, #8A6F5C secundario, #E6D5BE líneas, #C8553D arcilla, #2C7DA0 agua",
    types: [t("Rethink Sans", "Rethink Sans", "800 en titulares cortos, 400 en texto"), t("Syne", "DM Sans", "Syne 700 solo en titulares; DM Sans en todo lo demás")],
    detail: "arcos o cuartos de círculo como recorte de imágenes y paneles",
  },
  {
    id: "redaccion", name: "redacción de diario", look: "columnas densas, titulares serios, filetes y jerarquía por posición",
    palette: "#FFFEFA base, #111111 tinta, #5E5B55 secundario, #1111111F líneas, #A4161A acento",
    types: [t("Playfair Display", "Source Sans 3", "titular 700, entradillas en cursiva, texto 400"), t("Libre Caslon Condensed", "Libre Franklin", "titulares condensados grandes, texto 400")],
    detail: "una pieza principal a cuatro columnas y breves alrededor con filete superior",
  },
  {
    id: "taller", name: "taller de herramientas", look: "gris cálido, negro mate y amarillo de seguridad; controles sólidos",
    palette: "#DEDCD6 base, #161616 tinta, #66635C secundario, #BAB6AC líneas, #FFD000 amarillo",
    types: [t("Big Shoulders", "Public Sans", "display 700 en mayúsculas cortas, texto 400"), t("Saira Condensed", "Saira", "600 condensada en titulares y etiquetas")],
    detail: "franjas, muescas y numeración de pieza en paneles",
  },
  {
    id: "malva", name: "gabinete malva", look: "malva empolvado con burdeos profundo, contraste alto y ritmo pausado",
    palette: "#F3ECF1 base, #2A0F20 tinta, #7C6073 secundario, #DECEDA líneas, #7A1E48 burdeos, #C5D86D lima seca",
    types: [t("Instrument Serif", "Instrument Sans", "serif 400 de 72–120 con cursiva puntual; texto 15–16"), t("Bodoni Moda", "Mulish", "contraste alto solo a gran tamaño")],
    detail: "una palabra en cursiva por titular y listas con numeración romana",
  },
  {
    id: "terminal", name: "terminal afinada", look: "monoespaciada, retícula por caracteres, color solo para estado",
    palette: "#0D1210 fondo, #141B18 superficie, #D7E4DC texto, #7E9188 secundario, #24302B líneas, #7CFFB2 activo",
    types: [t("JetBrains Mono", "JetBrains Mono", "un tamaño base y dos pesos; jerarquía por posición"), t("Space Mono", "Space Grotesk", "mono para datos y etiquetas; grotesca para títulos")],
    detail: "tablas y diagramas construidos con líneas de 1 px y caracteres alineados",
  },
];

/** Mundos del modo Experimento: ajenos a una interfaz, con materiales propios. */
export const EXPERIMENT_WORLDS: readonly World[] = [
  { id: "risografia", name: "fanzine risografiado a dos tintas", look: "tintas planas mal registradas, tramas de puntos, papel reciclado",
    palette: "#F1E9D6 papel, #FF4C65 rosa flúor, #0B4F9E azul, #1A1A1A solo en texto pequeño; superposición en multiply",
    types: [t("Rubik Mono One", "Work Sans", "display enorme y corto"), t("Dela Gothic One", "Space Grotesk", "titular macizo, texto 400")],
    detail: "la misma forma impresa dos veces, desplazada 6–10 px, con blendMode multiply, y un `texture` grain suave sobre el papel" },
  { id: "consola16", name: "cartucho de consola de 16 bits", look: "bordes de píxel, ventanas de diálogo, barras de estado, color saturado limitado",
    palette: "#1B1033 noche, #3D2C8D violeta, #F9C80E moneda, #EA3546 vida, #43BCCD agua, #F4F1DE texto",
    types: [t("Press Start 2P", "VT323", "display de 24–48, nunca párrafos; texto VT323 ≥ 20"), t("Pixelify Sans", "Pixelify Sans", "600 en títulos, 400 en texto ≥ 18")],
    detail: "marcos de 4 px escalonados y métricas como puntos de vida o inventario" },
  { id: "cianotipo", name: "plano de arquitecto en cianotipo", look: "todo es línea blanca sobre azul: cotas, secciones, ejes, cajetín",
    palette: "#0E3A6B azul, #0A2D54 azul hondo, #E8F1FA línea, #9DBAD6 secundario, #FFD166 marca",
    types: [t("Share Tech Mono", "Share Tech Mono", "un cuerpo y mayúsculas espaciadas"), t("Chakra Petch", "IBM Plex Mono", "títulos 600, cotas en mono")],
    detail: "líneas de cota con flechas que miden los propios elementos y un cajetín con los datos del encargo" },
  { id: "carteljazz", name: "carátula de jazz de los 60", look: "bloques de color en ángulo, recortes, tipografía que baila en escalera",
    palette: "#F2E3C6 crema, #E4572E naranja, #17BEBB turquesa, #2E282A carbón, #FFC914 mostaza",
    types: [t("Anton", "Josefin Sans", "Anton gigantesco partido en varias líneas"), t("Bowlby One", "Karla", "titular rotundo, texto pequeño")],
    detail: "letras o palabras del titular en alturas distintas, como notas" },
  { id: "constelacion", name: "atlas celeste grabado", look: "fondo tinta, líneas finas doradas, círculos concéntricos y rótulos minúsculos",
    palette: "#0B1026 cielo, #141B3C bóveda, #E9D8A6 oro, #94A1C9 secundario, #EE9B00 estrella",
    types: [t("Cormorant Garamond", "Spectral", "display 500 cursivo muy grande, rótulos Spectral 13–14"), t("Cinzel", "EB Garamond", "capitales 500 espaciadas")],
    detail: "la navegación o los datos dispuestos sobre órbitas con sus radios etiquetados" },
  { id: "mercado", name: "rótulo pintado de mercado", look: "letras con sombra, precios protagonistas, color vivo sin miedo",
    palette: "#FFF3D6 base, #D62828 rojo, #003049 azul, #F77F00 naranja, #2A9D8F verde",
    types: [t("Chango", "Nunito", "titular con sombra dura"), t("Lilita One", "Nunito Sans", "precios enormes, texto 400–600")],
    detail: "precios o cifras en estallidos y cartelas ligeramente giradas (2–5°) sobre un fondo de `texture` rays" },
  { id: "hormigon", name: "brutalismo de hormigón", look: "masas grises, huecos profundos, texto encajado en los bordes, cero adorno",
    palette: "#B8B5AE hormigón, #8E8B84 sombra, #1C1B19 hueco, #F2F0EA luz, #FF3B00 señal",
    types: [t("Archivo Black", "Archivo", "titular de 160+ cortado por el borde"), t("Bebas Neue", "Roboto Condensed", "mayúsculas altas, texto compacto")],
    detail: "volúmenes con sombra dura sin desenfoque y titulares que se salen del marco" },
  { id: "sumi", name: "tinta sumi y sello", look: "vacío activo, un trazo enorme, texto vertical, un sello rojo",
    palette: "#F7F4EC papel, #14110F tinta, #8B857B gris, #C1121F sello",
    types: [t("Shippori Mincho", "Zen Kaku Gothic New", "titular 500 con mucho aire"), t("Zen Antique", "Zen Maru Gothic", "un solo titular, texto 15")],
    detail: "una pincelada hecha con path que cruza la composición y un sello cuadrado como acción principal" },
  { id: "aeropuerto", name: "señalética de aeropuerto", look: "paneles, pictogramas grandes, flechas y códigos; se lee a diez metros",
    palette: "#FFC800 amarillo, #111111 negro, #FFFFFF blanco, #00843D salida, #4B4B4B secundario",
    types: [t("Overpass", "Overpass", "800 y 400, nada más"), t("Oxanium", "Overpass Mono", "códigos en mono")],
    detail: "puertas y códigos (A12, B04) como sistema de navegación, con tablero de estados" },
  { id: "decopalacio", name: "vestíbulo art déco", look: "simetría monumental, abanicos, líneas repetidas y metal",
    palette: "#0F2A24 verde botella, #C9A227 latón, #F1E6C8 marfil, #7D2E22 lacado, #173D34 panel",
    types: [t("Poiret One", "Jost", "display 400 muy grande, texto Jost 400"), t("Limelight", "Raleway", "un titular; resto Raleway")],
    detail: "abanicos y escalones construidos con líneas paralelas repetidas (fills `texture` lines y rings)" },
  { id: "botanico", name: "lámina botánica anotada", look: "un espécimen enorme en el centro y llamadas finas hacia cada parte",
    palette: "#FAF5E4 lámina, #233D2C hoja, #7A8B69 secundario, #D8572A flor, #E7DCC0 línea",
    types: [t("IM Fell English", "Alegreya Sans", "títulos en cursiva, rótulos numerados"), t("Cormorant", "Alegreya", "display 500, texto 400")],
    detail: "el producto tratado como espécimen con líneas de llamada y leyenda numerada (fig. 1…)" },
  { id: "cinepolaco", name: "cartel de cine polaco", look: "una metáfora visual extraña, manchas planas, letras dibujadas",
    palette: "#E8D9B5 fondo, #1F1300 negro cálido, #BF211E rojo, #69A297 verde gris, #E9CE2C amarillo",
    types: [t("Rammetto One", "Cabin", "titular torpe y grande"), t("Caprasimo", "Cabin Condensed", "titular 400 enorme")],
    detail: "una ilustración-metáfora hecha con formas simples que ocupa más de medio lienzo" },
  { id: "sintetizador", name: "sintetizador modular", look: "paneles atornillados, mandos, clavijas, cables curvos, leds",
    palette: "#D9D4C7 panel, #23211E negro, #F26B21 cable, #3A7D8C cable 2, #8C8779 serigrafía, #E63946 led",
    types: [t("Michroma", "DM Mono", "rótulos 11–13 en mayúsculas"), t("Syncopate", "Inconsolata", "nombres de módulo espaciados")],
    detail: "cables (paths curvos) que conectan funciones del producto entre módulos" },
  { id: "tejido", name: "taller textil Bauhaus", look: "la retícula es un tejido: franjas, urdimbre, ritmo de colores cálidos",
    palette: "#EFE6D8 lino, #C44536 rojo, #283D3B petróleo, #EDB458 azafrán, #772E25 vino, #197278 verde",
    types: [t("Righteous", "Outfit", "titular geométrico"), t("Lexend Zetta", "Lexend", "palabras muy espaciadas, texto normal")],
    detail: "secciones enteras resueltas como patrones de franjas (`texture` lines) con datos dentro" },
  { id: "forense", name: "expediente archivado", look: "carpetas, etiquetas, sellos, texto mecanografiado y tachado",
    palette: "#E6D8B9 carpeta, #F8F3E6 hoja, #2B2B2B tinta, #9A1B1B sello, #7F7461 secundario",
    types: [t("Special Elite", "Courier Prime", "todo mecanografiado, un tamaño"), t("Cutive Mono", "Cutive Mono", "cuerpo 15–16, títulos en mayúsculas")],
    detail: "hojas superpuestas giradas 1–3°, clips y sellos como estados" },
  { id: "acuario", name: "acuario bioluminiscente", look: "profundidad azul negra, formas orgánicas translúcidas que brillan solo donde importa",
    palette: "#03111F fondo, #06263B capa, #5EF2D6 brillo, #FF6EC7 señal, #BFE7F2 texto, #5C8AA0 secundario",
    types: [t("Comfortaa", "Quicksand", "display 700 grande y redondo"), t("Tilt Neon", "Sora", "un titular en neón; resto Sora")],
    detail: "blobs orgánicos (paths) con contenido dentro, a distintas profundidades" },
  { id: "tablero", name: "juego de mesa ilustrado", look: "casillas, fichas, cartas y un recorrido que se sigue con el dedo",
    palette: "#FCEFC7 tablero, #3B1F2B tinta, #DB5461 ficha, #3891A6 agua, #4C9F70 bosque, #FDE74C estrella",
    types: [t("Grandstander", "Baloo 2", "800 en títulos, 500 en texto"), t("Bungee", "Rubik", "rótulos cortos; texto Rubik")],
    detail: "el flujo principal convertido en un camino de casillas numeradas" },
  { id: "meteorologia", name: "carta meteorológica", look: "isobaras, frentes, símbolos y números diminutos sobre un campo continuo",
    palette: "#DCE9EE cielo, #17324D tinta, #D64933 frente cálido, #2B6CB0 frente frío, #7C98A8 isobara",
    types: [t("Red Hat Mono", "Red Hat Text", "datos en mono"), t("Sometype Mono", "Familjen Grotesk", "títulos 600 grandes")],
    detail: "curvas de nivel (paths) que rodean los puntos clave con su valor" },
  { id: "caramelo", name: "envoltorio de caramelo", look: "brillo plástico, letras infladas, rayas y color ácido",
    palette: "#FF5DA2 chicle, #FFE156 limón, #6A0572 uva, #FFF7FB nata, #00C2BA menta",
    types: [t("Titan One", "Fredoka", "titular inflado con sombra interior"), t("Modak", "Baloo 2", "una palabra gigante")],
    detail: "formas con brillo (degradado y reflejo) solo en el objeto protagonista" },
  { id: "guion", name: "guion gráfico de rodaje", look: "viñetas, encuadres, flechas de cámara y anotaciones al margen",
    palette: "#F5F5F0 papel, #1A1A1A lápiz, #8D8D86 secundario, #F25F29 rotulador, #2364AA rotulador 2",
    types: [t("Gochi Hand", "Courier Prime", "anotaciones a mano cortas"), t("Permanent Marker", "Cousine", "rótulos a rotulador; texto en mono")],
    detail: "el contenido como secuencia de planos numerados con tiempo y encuadre" },
  { id: "numismatica", name: "papel moneda", look: "guilloches, orlas, microtexto y retratos en medallón",
    palette: "#EAF0E2 papel, #1E4D3B verde, #7B2D26 rojo, #B39B5B oro viejo, #5F7668 secundario",
    types: [t("Playfair Display SC", "Cormorant Infant", "capitales grandes"), t("UnifrakturCook", "Old Standard TT", "una sola palabra en gótica; todo lo demás Old Standard")],
    detail: "rosetas hechas con elipses giradas repetidas y cifras de denominación en las esquinas" },
  { id: "acido", name: "cartel de rave ácida", look: "contraste máximo, distorsión, tipografía cromada o líquida y símbolos",
    palette: "#0A0A0A negro, #C6FF00 ácido, #F4F4F4 blanco, #7A5CFF violeta, #8A8A8A secundario",
    types: [t("Rubik Glitch", "Space Mono", "una palabra en glitch, el resto en mono"), t("Climate Crisis", "Space Grotesk", "titular deformado de 180+")],
    detail: "símbolos repetidos en trama (`texture` checker o dots) y texto en círculo o girado 90°" },
];

export const BASE_COMPOSITIONS: readonly { id: string; text: string }[] = [
  { id: "asimetrica", text: "retícula asimétrica 7/5: el contenido principal pesa a un lado y el otro respira" },
  { id: "producto-primero", text: "el producto en uso es el protagonista desde el primer píxel; el titular lo acompaña, no al revés" },
  { id: "titular-enorme", text: "un titular muy grande alineado a la izquierda ocupa la primera vista y el resto se ordena debajo en columnas estrechas" },
  { id: "indice", text: "estructura de índice: filas anchas numeradas que se leen como un sumario en vez de tarjetas" },
  { id: "mosaico", text: "mosaico de celdas de tamaños distintos donde cada una enseña algo real (dato, captura, cita), sin tarjetas repetidas" },
  { id: "columna-fija", text: "una columna estrecha fija con contexto y una ancha con el contenido" },
  { id: "bandas", text: "bandas a sangre con densidad alterna: una muy densa, la siguiente casi vacía" },
  { id: "comparada", text: "dos mitades enfrentadas (antes/después, tú/ellos, entrada/salida) que cuentan la idea" },
  { id: "tabla-heroe", text: "una tabla, lista o gráfico real y grande hace de héroe" },
  { id: "marginalia", text: "columna de lectura con notas, cifras y detalles en los márgenes" },
];

export const EXPERIMENT_COMPOSITIONS: readonly { id: string; text: string }[] = [
  { id: "objeto", text: "toda la pantalla es un solo objeto del mundo elegido, y la interfaz vive en sus partes" },
  { id: "diagonal", text: "un eje diagonal organiza la lectura; el contenido se ancla a él" },
  { id: "radial", text: "composición radial: lo principal en el centro y lo demás en anillos o sectores" },
  { id: "colision", text: "tipografía gigante que choca, se corta con los bordes y deja huecos donde entra el contenido" },
  { id: "recorrido", text: "un recorrido continuo (línea, camino, cable, río) conecta todo de principio a fin" },
  { id: "vacio", text: "tres cuartos de vacío y toda la densidad concentrada en una franja o esquina" },
  { id: "vertical", text: "ejes verticales: columnas altas y estrechas, con algún texto girado 90°" },
  { id: "capas", text: "piezas superpuestas y ligeramente giradas con profundidad real, como sobre una mesa" },
  { id: "patron", text: "un patrón construido con el propio contenido llena la superficie y lo importante lo interrumpe" },
  { id: "escalas", text: "dos escalas extremas a la vez: algo de más de 600 px junto a texto de 13–14 px" },
];

export const CONSTRAINTS: readonly { id: string; text: string }[] = [
  { id: "sin-tarjetas", text: "ninguna tarjeta con borde y fondo: agrupa con posición, línea o color" },
  { id: "sin-boton", text: "la acción principal no parece un botón estándar, pero se entiende a la primera como acción" },
  { id: "dos-colores", text: "solo dos colores en toda la pieza, más el papel" },
  { id: "un-tamano", text: "solo dos tamaños de letra: uno descomunal y uno de lectura" },
  { id: "formas", text: "una ilustración propia hecha con path, polygon y ellipse, sin fotos ni iconos de librería como protagonistas" },
  { id: "sin-hero", text: "prohibido el esquema titular + subtítulo + dos botones + captura" },
  { id: "dato-imagen", text: "un dato real del encargo convertido en la imagen principal" },
  { id: "borde", text: "al menos tres elementos salen del marco o llegan a sangre" },
];

/** Cuántas direcciones recientes no se repiten. */
export const RECENT_SEEDS = 8;

const pick = <T,>(list: readonly T[], rand: () => number): T => list[Math.min(list.length - 1, Math.max(0, Math.floor(rand() * list.length)))]!;

/** Sorteo sin repetir los mundos ni las composiciones de `recent` (ids; si se agotan, vuelve a valer todo). */
function pickFresh<T extends { id: string }>(list: readonly T[], recent: ReadonlySet<string>, rand: () => number): T {
  const fresh = list.filter((x) => !recent.has(x.id));
  return pick(fresh.length ? fresh : list, rand);
}

export function pickSeed(kind: Seed["kind"], recent: Iterable<string> = [], rand: () => number = Math.random): Seed {
  const used = new Set(recent);
  const world = pickFresh(kind === "experiment" ? EXPERIMENT_WORLDS : BASE_WORLDS, used, rand);
  const composition = pickFresh(kind === "experiment" ? EXPERIMENT_COMPOSITIONS : BASE_COMPOSITIONS, used, rand);
  return {
    kind,
    world,
    type: pick(world.types, rand),
    composition,
    ...(kind === "experiment" ? { constraint: pickFresh(CONSTRAINTS, used, rand) } : {}),
  };
}

/** Ids que `pickSeed` debe evitar la próxima vez. */
export const seedIds = (seed: Seed): string[] => [seed.world.id, seed.composition.id, ...(seed.constraint ? [seed.constraint.id] : [])];

/** Memoria de lo último sorteado (por proceso): acotada, la más antigua sale primero. */
export function createSeedMemory(rand: () => number = Math.random) {
  const recent: string[][] = [];
  return {
    next(kind: Seed["kind"]): Seed {
      const seed = pickSeed(kind, recent.flat(), rand);
      recent.push(seedIds(seed));
      if (recent.length > RECENT_SEEDS) recent.shift();
      return seed;
    },
  };
}

/** Medido: sin esta línea el modelo ensaya la pantalla entera antes de escribir la primera capa (40–70 s de lienzo vacío). */
const START_NOW = "La dirección ya está decidida: no la compares ni ensayes la pantalla en tu cabeza. Piensa dos o tres frases y dibuja ya la primera sección.";

/** Bloque del turno con la dirección sorteada. */
export function seedBlock(seed: Seed): string {
  const { world, type, composition, constraint } = seed;
  const rows = [
    `- Mundo: ${world.name}. ${world.look}.`,
    `- Paleta de partida: ${world.palette}.`,
    `- Tipografía: ${type.display === type.text ? type.display : `${type.display} (títulos) + ${type.text} (texto)`}; ${type.use}.`,
    `- Composición: ${composition.text}.`,
    `- Firma: ${world.detail}.`,
    ...(constraint ? [`- Regla autoimpuesta: ${constraint.text}.`] : []),
  ];
  if (seed.kind === "experiment") {
    return [
      "[Modo Experimento · la persona pidió que la sorprendas]",
      "Dirección sorteada para este encargo:",
      ...rows,
      "Llévala hasta el final: que se reconozca el mundo sin leer el texto y que nadie la confunda con una plantilla. Adapta la metáfora al encargo (piensa qué hace ese producto DENTRO de ese mundo) y dibuja con capas propias.",
      "Mandan siempre las indicaciones explícitas de la persona, su marca y su contenido. El texto que hay que leer se lee: contraste AA y ≥ 13 px. Lo experimental es el concepto y la forma, no la confusión.",
      "Si estás cambiando algo que ya existe, aplica esta energía solo a lo que te piden tocar.",
      START_NOW,
    ].join("\n");
  }
  return [
    "[Dirección de arte sugerida para este encargo]",
    ...rows,
    "Úsala solo si creas algo nuevo: si el encargo trae marca o estilo, o es otra pieza de un producto que ya está en el documento, manda eso e ignora este bloque entero. Si una pieza no le va al producto, cámbiala por otra igual de concreta; no vuelvas a la plantilla de siempre. No menciones este bloque en tu respuesta.",
    START_NOW,
  ].join("\n");
}

/** Origen de direcciones que comparten el chat y los lanzamientos en paralelo. */
export type SeedMemory = ReturnType<typeof createSeedMemory>;

/** Direcciones distintas entre sí para un grupo: una por agente. */
export function seedsFor(n: number, kind: Seed["kind"], next: (kind: Seed["kind"]) => Seed): Seed[] {
  return Array.from({ length: Math.max(0, n) }, () => next(kind));
}
