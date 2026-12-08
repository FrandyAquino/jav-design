// JPEG mínimo con un SOF0 de `w × h` y tres componentes (solo cabeceras: `jpegSize` no decodifica). Para los Chrome
// falsos de la captura en vivo, que deben devolver un fantasma con dimensiones legibles.
export function fakeJpeg(w: number, h: number): Uint8Array {
  return new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01, 0xff, 0xd9]);
}

export const fakeJpegBase64 = (w: number, h: number): string => Buffer.from(fakeJpeg(w, h)).toString("base64");
