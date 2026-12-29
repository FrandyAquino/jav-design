/**
 * Encaja un frame medido dentro del escenario del reproductor: nunca amplía y
 * devuelve la caja ya escalada para que el contenedor ocupe su tamaño visual real
 * (un `transform` no cambia el layout y descentraría una caja más grande que el escenario).
 */
export function fitPrototypeFrame(size: { width: number; height: number }, view: { width: number; height: number }) {
  const width = Math.max(1, size.width), height = Math.max(1, size.height);
  const scale = Math.max(0, Math.min(view.width / width, view.height / height, 1));
  return { scale, width: width * scale, height: height * scale };
}
