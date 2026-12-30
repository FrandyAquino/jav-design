import type { S8Ctx, S8State } from './sprint8Present.ts';
import type { Page } from './page.ts';
import { clickHeaderAction } from './headerActions.ts';
async function input(p: Page, selector: string, value: string) {
  await p.eval(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
}
async function until(p: Page, expression: string, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) { if (await p.eval<boolean>(expression)) return; await p.wait(200); }
  throw new Error(`No se cumplió: ${expression}`);
}
export function statesSprint13({ rpc, expect, shotAs }: S8Ctx): Record<string, S8State> {
  const seed = async (p: Page) => {
    const { id } = await rpc<{ id: string }>('createDocument', { name: 'Equipo Sprint 13', template: 'blank' });
    await rpc('batch', { docId: id, ops: [{ op: 'insert', node: { id: 's13-frame', type: 'frame', name: 'Diseño compartido', width: 560, height: 360, fill: '#ffffff', children: [{ id: 's13-title', type: 'text', text: 'Un espacio para diseñar juntos', x: 32, y: 32, width: 460, height: 80, fontSize: 32, fill: '#172554' }] } }] });
    await p.reload(); await p.wait(600);
    return id;
  };
  const open = (p: Page, text: string) => clickHeaderAction(p, 'Colaboración', text);
  return {
    's13-people': { about: 'Identidad, cursor y selección remota sin cambiar selección local', run: async p => {
      const id = await seed(p);
      await p.eval(`(()=>{window.__s13Peer=new WebSocket(location.origin.replace('http','ws')+'/ws');window.__s13Peer.onopen=()=>window.__s13Peer.send(JSON.stringify({type:'human:join',name:'Lucía'}));window.__s13Peer.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==='doc')window.__s13Peer.send(JSON.stringify({type:'human:update',docId:${JSON.stringify(id)},pageId:m.doc.pages[0].id,cursor:{x:160,y:150},selection:['s13-frame']}));};})()`);
      await p.wait(600);
      expect('s13-people', await p.eval<boolean>(`document.querySelector('[aria-label="Presencia de personas"]').textContent.includes('Lucía')`), 'cursor remoto visible');
      expect('s13-people', await p.eval<boolean>(`!document.querySelector('[data-jav-world] [aria-label="Presencia de personas"]')`), 'overlay fuera del mundo exportable');
      await shotAs(p, 's13-presence');
      await open(p, 'Personas');
      await until(p, `!!document.querySelector('dialog[aria-label="Personas"] [aria-label="Tu nombre"]')`);
      await input(p, '[aria-label="Tu nombre"]', 'Ana');
      await p.click('dialog[aria-label="Personas"] button[type="submit"]');
      await until(p, `document.querySelector('dialog[aria-label="Personas"] ul')?.textContent.includes('Ana (tú)')`);
      await shotAs(p, 's13-people-panel');
      await p.click('[aria-label="Cerrar personas"]');
      await p.eval('window.__s13Peer.close()'); await p.wait(250);
      expect('s13-people', await p.eval<boolean>(`!document.querySelector('[aria-label="Presencia de personas"]').textContent.includes('Lucía')`), 'desconexión retira cursor');
    } },
    's13-branches': { about: 'Crear rama, revisar cambio y fusionar con respaldo', run: async p => {
      const id = await seed(p); await open(p, 'Ramas de documento');
      await input(p, 'dialog input', 'Variante del equipo'); await p.clickText('Crear rama'); await p.wait(500);
      expect('s13-branches', await p.eval<boolean>(`document.querySelector('dialog').textContent.includes('Variante del equipo')`), 'rama creada');
      await shotAs(p, 's13-branches');
      await p.clickText('Abrir rama'); await p.wait(400);
      const listing = await rpc<{ active: string }>('listDocuments', {});
      expect('s13-branches', listing.active !== id, 'abrir usa el documento de la rama');
      await rpc('batch', { docId: listing.active, ops: [{ op: 'update', id: 's13-title', props: { text: 'Propuesta del equipo' } }] });
      await p.clickText('Revisar cambios'); await p.wait(400);
      expect('s13-branches', await p.eval<boolean>(`document.querySelector('[aria-label="Revisión de la rama"]').textContent.includes('Propuesta del equipo')`), 'revisión muestra cambio real');
      await shotAs(p, 's13-branch-review');
      await p.clickText('Fusionar en el original'); await p.wait(500);
      expect('s13-branches', await p.eval<boolean>(`document.querySelector('dialog').textContent.includes('Fusionada')`), 'fusión confirmada');
      await p.key('Escape');
    } },
    's13-branch-pages': { about: '1001 cambios exigen revisar ambas páginas antes de fusionar', timeout: 120000, run: async p => {
      const id = await seed(p);
      await rpc('batch', { docId: id, ops: [{op:'insert',node:{id:'many',type:'frame',visible:false,width:100,height:100,children:Array.from({length:1001},(_,i)=>({id:`many-${i}`,type:'rect',width:1,height:1,x:0}))}}] });
      await open(p, 'Ramas de documento'); await input(p, 'dialog input', 'Revisión extensa'); await p.clickText('Crear rama'); await p.wait(500);
      await p.clickText('Abrir rama'); await p.wait(400);
      const { active } = await rpc<{ active:string }>('listDocuments', {});
      for(let start=0;start<1001;start+=40) await rpc('batch',{docId:active,ops:Array.from({length:Math.min(40,1001-start)},(_,i)=>({op:'update',id:`many-${start+i}`,props:{x:1}}))});
      await p.clickText('Revisar cambios');
      await until(p, `document.body.textContent.includes('Página 1 de 2')`);
      expect('s13-branch-pages',await p.eval<boolean>(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Fusionar en el original'&&b.disabled)`),'primera página no autoriza fusión');
      await shotAs(p,'s13-branch-first-page');
      await p.clickText('Ver siguientes cambios'); await until(p, `document.body.textContent.includes('Página 2 de 2')`);
      expect('s13-branch-pages',await p.eval<boolean>(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Fusionar en el original'&&!b.disabled)`),'última página habilita fusión');
      await shotAs(p,'s13-branch-last-page'); await p.key('Escape');
    } },
    's13-share': { about: 'Snapshot con analíticas y estado cero honesto', timeout: 120000, run: async p => {
      const id = await seed(p); await rpc('batch', {docId:id,ops:[{op:'delete',id:'s13-title'}]}); await clickHeaderAction(p, 'Documento', 'Compartir snapshot'); await p.wait(400);
      await p.eval(`(()=>{const label=Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('estadísticas'));if(!label)throw Error('No existe opt-in');label.querySelector('input').click();})()`);
      await p.clickText('Crear snapshot'); await p.wait(3000);
      await p.clickText('Ver estadísticas'); await p.wait(400);
      expect('s13-share', await p.eval<boolean>(`document.body.textContent.includes('Aún no hay aperturas con estadísticas.')`), 'cero aperturas antes del consentimiento');
      await shotAs(p, 's13-share-analytics');
    } },
    's13-plugins': { about: 'Gestión de plugins con instalación local y permisos explícitos', run: async p => {
      await seed(p); await open(p, 'Plugins');
      expect('s13-plugins', await p.eval<boolean>(`document.body.textContent.includes('No hay plugins instalados.')`), 'estado vacío sin controles ficticios');
      await shotAs(p, 's13-plugins');
      await p.viewport(390, 844); await p.wait(150); await shotAs(p, 's13-plugins-mobile');
      expect('s13-plugins', await p.eval<boolean>(`(()=>{const r=document.querySelector('[aria-labelledby="plugins-title"]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})()`), 'panel cabe en móvil');
      await p.viewport();
      const plugin = { id: 'qa-count', name: 'Contar capas QA', apiVersion: 1, permissions: ['document:read'], source: "return {message:jav.document ? 'Lectura autorizada' : 'Sin lectura',ops:[]};" };
      await p.eval(`(()=>{const file=new File([${JSON.stringify(JSON.stringify(plugin))}],'plugin.json',{type:'application/json'});const dt=new DataTransfer();dt.items.add(file);const input=document.querySelector('[aria-labelledby="plugins-title"] input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
      await p.wait(500);
      expect('s13-plugins', await p.eval<boolean>(`Array.from(document.querySelectorAll('button')).some(b=>b.textContent==='Ejecutar'&&b.disabled)`), 'ejecutar exige aprobación');
      await p.eval(`document.querySelector('[aria-labelledby="plugins-title"] fieldset input').click();document.querySelector('[aria-labelledby="plugins-title"] input[type=checkbox]:not(fieldset input)').click()`);
      await p.clickText('Ejecutar'); await until(p, `document.querySelector('[aria-labelledby="plugins-title"] button').disabled===false`);
      expect('s13-plugins', await p.eval<boolean>(`document.querySelector('[aria-labelledby="plugins-title"]').textContent.includes('Lectura autorizada')`), 'plugin real completa con lectura autorizada');
      await shotAs(p, 's13-plugin-executed');
      await p.click('[aria-label="Cerrar plugins"]');
    } },
  };
}
