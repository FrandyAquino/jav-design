import { sniffImage } from '../../core/model/imageInfo.ts';
import type { RegistryHttp } from './http.ts';
/** Un presupuesto por conversión; ningún recurso recibe credenciales de registries. */
export function registryAssetLoader(http: RegistryHttp) {
  let bytes = 0;
  const cache = new Map<string, string>();
  return async (url: string, signal: AbortSignal): Promise<string> => {
    const prior = cache.get(url); if (prior) return prior;
    if (cache.size >= 32) throw new Error('Registry: demasiados recursos externos.');
    const response = await http.request({ url, signal, maxBytes: 2 * 1024 * 1024 });
    bytes += response.body.byteLength;
    if (response.status !== 200 || bytes > 8 * 1024 * 1024) throw new Error('Registry: recursos demasiado grandes.');
    const image = sniffImage(response.body);
    if (!image || image.width * image.height > 16_000_000) throw new Error('Registry: imagen no compatible.');
    const data = `data:image/${image.type};base64,${Buffer.from(response.body).toString('base64')}`;
    cache.set(url, data); return data;
  };
}
