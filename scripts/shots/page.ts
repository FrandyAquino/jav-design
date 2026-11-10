/**
 * Página del navegador que reciben los estados de `ui-shots.ts` y de `scripts/shots/*.ts` (la construye ui-shots sobre
 * CDP). Un solo tipo: los módulos que redeclaraban su propia versión parcial se habían separado de la real.
 */
export type Page = {
  eval: <T>(expr: string) => Promise<T>;
  click: (selector: string) => Promise<boolean>;
  clickText: (text: string) => Promise<boolean>;
  tab: (name: string) => Promise<boolean>;
  killServer: () => void;
  key: (key: string, code?: string, vk?: number) => Promise<void>;
  /** Tecla con modificadores CDP (1 Alt, 2 Ctrl, 4 Meta, 8 Mayús): `keyMod("a", "KeyA", 65, 4)` es ⌘A. */
  keyMod: (key: string, code: string, vk: number, modifiers: number) => Promise<void>;
  /** Cambia el tamaño del viewport emulado (sin argumentos vuelve a --width × --height). */
  viewport: (width?: number, height?: number) => Promise<void>;
  /** Mueve el puntero real (CDP) al centro del elemento; devuelve false si no existe. */
  hover: (selector: string) => Promise<boolean>;
  /** Mueve el puntero real a unas coordenadas del viewport. */
  move: (x: number, y: number) => Promise<void>;
  wait: (ms: number) => Promise<void>;
  reload: () => Promise<void>;
  /** Comando CDP crudo (p. ej. Input.dispatchKeyEvent con `commands`). */
  send: (method: string, params: Record<string, unknown>) => Promise<unknown>;
};
