import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import type { IncomingMessage } from 'node:http';
import { networkInterfaces } from 'node:os';
import { canonicalIp, classifyIp, hostClass, portProblem } from '../../core/web/urlPolicy.ts';
import { canonicalRegistryUrl } from '../../core/registries/references.ts';
import { REGISTRY_LIMITS, RegistryError } from '../../core/registries/limits.ts';
import { pinnedLookup } from '../web/fetcher.ts';
import type { PinnedAddress, ResolveFn } from '../web/netPolicy.ts';

export interface RegistryHttpRequest { url: string | URL; signal?: AbortSignal; tokenFor?: (origin: string) => string | undefined; etag?: string; maxBytes?: number }
export interface RegistryHttpResponse { url: string; status: number; body: Uint8Array; etag?: string; contentType: string }
export interface RegistryHttp { request(options: RegistryHttpRequest): Promise<RegistryHttpResponse> }
interface Response extends RegistryHttpResponse { location?: string }
const fail = () => new RegistryError('No se pudo descargar el registry de forma segura');
export function createRegistryHttp(options: {javPorts:()=>Iterable<number>; resolve?:ResolveFn; selfAddresses?:()=>Iterable<string>}): RegistryHttp {
  const dns=options.resolve ?? ((host:string)=>lookup(host,{all:true,verbatim:true}));
  async function pin(url: URL, signal:AbortSignal):Promise<PinnedAddress[]> {
    if(portProblem(Number(url.port||443),'public',new Set(options.javPorts()))) throw fail();
    const host=url.hostname.replace(/^\[|\]$/g,''), self=new Set([...(options.selfAddresses?.() ?? Object.values(networkInterfaces()).flatMap(v=>(v??[]).map(a=>a.address)))].map(canonicalIp));
    let timer:ReturnType<typeof setTimeout>|undefined;
    let abort:()=>void=()=>{};
    try {
      signal.throwIfAborted();
      const found=await Promise.race([
        hostClass(host)!==null ? Promise.resolve([{address:host,family:host.includes(':')?6:4}]) : dns(host),
        new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(fail()),REGISTRY_LIMITS.dnsMs); abort=()=>reject(fail()); signal.addEventListener('abort',abort,{once:true});}),
      ]);
      if(!found.length || found.length>64 || found.some(a=>classifyIp(a.address)!=='public'||self.has(canonicalIp(a.address)))) throw fail();
      return found.map(a=>({address:a.address,family:a.address.includes(':')?6:4}));
    } catch {throw fail();} finally {clearTimeout(timer);signal.removeEventListener('abort',abort);}
  }
  async function once(url:URL, input:RegistryHttpRequest, signal:AbortSignal, authenticatedOrigin:string):Promise<Response> {
    const addresses=await pin(url,signal); signal.throwIfAborted();
    const pinned=new Set(addresses.map(a=>canonicalIp(a.address))), allowed=(ip:string)=>pinned.has(canonicalIp(ip));
    const headers:Record<string,string>={'user-agent':'JavDesign/1','accept':'application/json','accept-encoding':'identity'};
    // A redirect never gains credentials for its destination, even if another registry has a token there.
    const token=url.origin===authenticatedOrigin?input.tokenFor?.(url.origin):undefined;
    if(token!==undefined) {if(!/^[\x21-\x7e]{1,4096}$/.test(token)) throw fail();headers.authorization=`Bearer ${token}`;}
    if(input.etag && /^[\x20-\x7e]{1,1024}$/.test(input.etag) && url.href===String(input.url)) headers['if-none-match']=input.etag;
    const maxBytes=Math.min(input.maxBytes??REGISTRY_LIMITS.responseBytes,REGISTRY_LIMITS.responseBytes);
    if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw fail();
    return new Promise((resolve,reject)=>{
      let response:IncomingMessage|undefined, settled=false;
      const finish=(result:Response|Error)=>{if(settled)return;settled=true;clearTimeout(timer);signal.removeEventListener('abort',abort);if(result instanceof Error){req.destroy();response?.destroy();reject(fail());}else resolve(result);};
      const abort=()=>finish(fail());
      const req=request({hostname:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||443),path:url.pathname+url.search,method:'GET',headers,agent:false,lookup:pinnedLookup(addresses,allowed)});
      const timer=setTimeout(abort,REGISTRY_LIMITS.requestMs);
      signal.addEventListener('abort',abort,{once:true});
      req.on('socket',socket=>socket.once('connect',()=>{if(!socket.remoteAddress||!allowed(socket.remoteAddress))abort();}));
      req.on('error',abort);
      req.on('response',res=>{
        response=res;
        if(settled){res.destroy();return;}
        const encoding=String(res.headers['content-encoding']??'').toLowerCase();
        if((encoding && encoding!=='identity')||Number(res.headers['content-length'])>maxBytes){abort();return;}
        let size=0;const chunks:Buffer[]=[];
        res.on('data',(chunk:Buffer)=>{size+=chunk.length;if(size>maxBytes){abort();return;}chunks.push(chunk);});
        res.on('error',abort);res.on('aborted',abort);
        res.on('end',()=>{
          if(!res.complete){abort();return;}
          const etag=res.headers.etag;
          finish({url:url.href,status:res.statusCode??0,body:new Uint8Array(Buffer.concat(chunks)),contentType:String(res.headers['content-type']??'').split(';')[0]!.trim().toLowerCase(),...(typeof etag==='string'&&etag.length<=1024?{etag}:{}),...(typeof res.headers.location==='string'?{location:res.headers.location}:{})});
        });
      });
      if(signal.aborted)abort();else req.end();
    });
  }
  return {async request(input) {
    const controller=new AbortController(), abort=()=>controller.abort();
    input.signal?.addEventListener('abort',abort,{once:true});
    const timer=setTimeout(abort,REGISTRY_LIMITS.requestMs);
    try {
      if(input.signal?.aborted)throw fail();
      let url=new URL(canonicalRegistryUrl(String(input.url)));const initialOrigin=url.origin, seen=new Set<string>();
      for(let n=0;n<=REGISTRY_LIMITS.redirects;n++) {
        if(seen.has(url.href))throw fail();seen.add(url.href);
        const response=await once(url,input,controller.signal,initialOrigin);
        if([301,302,303,307,308].includes(response.status)) {
          if(!response.location||n===REGISTRY_LIMITS.redirects)throw fail();
          url=new URL(canonicalRegistryUrl(new URL(response.location,url).href));continue;
        }
        if(response.status!==200&&response.status!==304)throw new RegistryError(response.status===401||response.status===403?'El registry requiere autorización o rechazó el acceso':'El registry no está disponible');
        const {location:_location,...result}=response;return result;
      }
      throw fail();
    } catch(error) {if(error instanceof RegistryError)throw error;throw fail();}
    finally {clearTimeout(timer);input.signal?.removeEventListener('abort',abort);}
  }};
}
