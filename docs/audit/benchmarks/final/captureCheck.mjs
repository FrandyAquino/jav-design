/* global Image, document */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

// La referencia viene del viewport de WebKit, sin clonar nodos ni serializar CSS.
// El recorte evita el marco de selección. Solo se compara a la densidad nativa del banco.
export async function checkCaptureTitle(page, out, variant, scale) {
  const title = page.locator('[data-jav-world] [data-jav-id="f0t"]');
  const clip = await title.boundingBox();
  assert.ok(clip && clip.width === 112 && clip.height === 24, 'No se ve la cabecera de S09');
  const prefix = join(out, 'capture-' + variant + '-' + scale + 'x-');
  const reference = await page.screenshot({ clip, path: prefix + 'dom.png', scale: 'device' });
  const [cold, canonical] = await Promise.all(['cold', 'canonical'].map(mode => readFile(prefix + mode + '.png')));
  return page.evaluate(async ({ images, scale }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 112 * scale;
    canvas.height = 24 * scale;
    const ctx = canvas.getContext('2d');
    async function data(base64, dom = false) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base64;
      await image.decode();
      if (image.naturalWidth !== (dom ? 112 : 720) * scale || image.naturalHeight !== (dom ? 24 : 496) * scale)
        throw new Error('Resolución inesperada al comparar con el DOM');
      // Margen de selección de 16 px y posición (8, 6) dentro de la primera tarjeta.
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, dom ? 0 : -24 * scale, dom ? 0 : -22 * scale);
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    }
    const expected = await data(images[0], true);
    const comparison = async image => {
      const actual = await data(image);
      let max = 0, sum = 0;
      for (let i = 0; i < actual.length; i++) {
        const delta = Math.abs(expected[i] - actual[i]);
        max = Math.max(max, delta);
        sum += delta;
      }
      return { max, mean: sum / actual.length };
    };
    return { scale, cold: await comparison(images[1]), canonical: await comparison(images[2]) };
  }, { images: [reference, cold, canonical].map(buffer => buffer.toString('base64')), scale });
}
