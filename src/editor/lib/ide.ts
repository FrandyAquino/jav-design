/** Solo cambia la presentación: el aislamiento y los permisos los aplica el servidor de la extensión. */
export function isIdeCanvas(): boolean {
  return typeof window !== "undefined" && window.parent !== window && new URLSearchParams(window.location.search).get("ide") === "1";
}

/** El shell de la extensión comprueba el origen y la ventana emisora antes de pedir guardar al IDE. */
export function saveInIde(): boolean {
  if (!isIdeCanvas()) return false;
  window.parent.postMessage({ type: "jav-ide:save" }, "*");
  return true;
}
