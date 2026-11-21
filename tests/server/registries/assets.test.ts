import assert from 'node:assert/strict';
import {test} from 'node:test';
import {registryAssetLoader} from '../../../src/server/registries/assets.ts';

test('assets de registry se incorporan sin credenciales y rechazan HTML aunque diga imagen',async()=>{
 let calls=0;const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aP1sAAAAASUVORK5CYII=','base64');
 const loader=registryAssetLoader({async request(input){calls++;assert.equal(input.tokenFor,undefined);return{url:String(input.url),status:200,body:png,contentType:'image/png'};}});
 assert.match(await loader('https://example.com/a.png',new AbortController().signal),/^data:image\/png;base64,/);
 await loader('https://example.com/a.png',new AbortController().signal);assert.equal(calls,1);
 const bad=registryAssetLoader({async request(){return{url:'https://example.com/a.png',status:200,body:Buffer.from('<script>secret</script>'),contentType:'image/png'};}});
 await assert.rejects(bad('https://example.com/a.png',new AbortController().signal),/imagen/);
});
