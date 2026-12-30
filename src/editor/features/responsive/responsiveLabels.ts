import type { ResponsiveKey } from "../../../core/model/responsive.ts";

/** Nombre en la interfaz de cada propiedad que puede cambiar por perfil. El tipo obliga a nombrar las nuevas. */
const LABELS: Record<ResponsiveKey, string> = {
  x: "Posición X", y: "Posición Y", width: "Ancho", height: "Alto", absolute: "Posición absoluta",
  minWidth: "Ancho mínimo", maxWidth: "Ancho máximo", minHeight: "Alto mínimo", maxHeight: "Alto máximo",
  visible: "Visible", opacity: "Opacidad", fill: "Relleno", stroke: "Borde", radius: "Radio", shadow: "Sombra",
  blur: "Desenfoque", backdropBlur: "Desenfoque del fondo", blendMode: "Modo de fusión", rotation: "Rotación",
  flipX: "Voltear en horizontal", flipY: "Voltear en vertical", clip: "Recortar", overflow: "Desbordamiento",
  layout: "Dirección del auto layout", gap: "Separación", padding: "Margen interior", align: "Alinear", justify: "Repartir",
  wrap: "Pasar de línea", fontSize: "Tamaño de letra", fontWeight: "Peso de letra", fontFamily: "Fuente", color: "Color",
  lineHeight: "Interlineado", letterSpacing: "Espacio entre letras", textAlign: "Alineación del texto",
  fontStyle: "Cursiva", textDecoration: "Subrayado o tachado", textTransform: "Mayúsculas y minúsculas",
  verticalAlign: "Alineación vertical", maxLines: "Líneas máximas", fit: "Ajuste de la imagen",
};
export const responsiveKeyLabel = (key: ResponsiveKey): string => LABELS[key];
