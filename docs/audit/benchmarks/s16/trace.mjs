import assert from 'node:assert/strict';

export function extract(trace,url,tag,control){
  const processes=[trace];
  for(const p of processes)processes.push(...(p.processes??[]));
  const hits=[];
  for(const p of processes){
    for(const t of p.threads){
      if(t.name!=='GeckoMain'||t.processType!=='tab')continue;
      const {schema:s,data}=t.markers;
      const times=new Map(), intervals=[];
      for(const m of data){
        const d=m[s.data];
        if(d?.type==='UserTiming'&&d.entryType==='mark'&&d.name.startsWith(tag+'-')){
          assert.ok(!times.has(d.name));
          times.set(d.name,{t:m[s.startTime],id:d.innerWindowID});
        }
        if(d?.type==='MainThreadLongTask'){
          const kind=t.stringTable[m[s.name]];
          assert.ok(['LongTask','LongIdleTask'].includes(kind));
          const start=m[s.startTime],end=m[s.endTime];
          assert.ok(Number.isFinite(start)&&end>start);
          intervals.push({kind,start,end,ms:end-start});
        }
      }
      if(!times.has(tag+'-begin'))continue;
      const mark=name=>times.get(tag+'-'+name);
      const {id,t:begin}=mark('begin');
      assert.ok(p.pages.some(page=>page.url===url&&page.innerWindowID===id&&!page.embedderInnerWindowID));
      assert.equal(times.size,4);
      assert.ok([...times.values()].every(m=>m.id===id));
      const end=mark('end').t;
      assert.ok(begin<end&&end<mark('control-80').t&&mark('control-80').t<mark('control-140').t);
      const controls=[80,140].map((target,i)=>{
        const at=mark('control-'+target).t;
        const tasks=intervals.filter(q=>q.start<=at&&q.end>=at);
        assert.equal(tasks.length,1,'Falta la tarea de control');
        const row=tasks[0];
        assert.ok(row.start>end&&row.kind==='LongTask'&&Math.abs(row.ms-control[i])<15,'Control de duración incorrecto');
        return row;
      });
      assert.ok(controls[0].end<controls[1].start);
      const tasks=intervals.filter(q=>q.end>begin&&q.start<end);
      assert.ok(tasks.length,'No se registró una tarea larga durante la apertura');
      hits.push({pid:t.pid,innerWindowID:id,begin,endMark:end,controls,tasks,maxMs:Math.max(...tasks.map(q=>q.ms))});
    }
  }
  assert.equal(hits.length,1,'No se pudo identificar el hilo principal del editor');
  return hits[0];
}

// El máximo no puede depender de trabajo ocioso ni de recortar una tarea en los límites.
export function validateSample(row){
  assert.deepEqual(row.viewport,[778,832]);
  assert.equal(row.transform,'translate(230px, -950px) scale(0.05)');
  assert.equal(row.roots,3040);
  assert.equal(row.rowCount,27360);
  assert.equal(row.elements,row.compact?6080:30400);
  assert.equal(row.grouped,row.compact?3040:0);
  assert.ok(row.first>0 && row.end-row.first>=1000);
  assert.equal(row.controls.length,2);
  assert.equal(row.control.length,2);
  assert.ok(row.controls[0].end<row.controls[1].start);
  for(const [i,c] of row.controls.entries()){
    assert.ok(c.start>row.endMark&&c.kind==='LongTask'&&Math.abs(c.ms-row.control[i])<15);
    assert.ok(row.control[i]>=[80,140][i]);
  }
  for(const t of [...row.tasks,...row.controls]){
    assert.ok(Number.isFinite(t.ms)&&t.ms>0&&t.ms===t.end-t.start);
  }
  const active=row.tasks.filter(t=>t.kind==='LongTask'&&t.start>=row.begin&&t.end<=row.endMark);
  assert.ok(active.length>0);
  assert.equal(row.maxMs,Math.max(...active.map(t=>t.ms)));
  assert.equal(row.maxMs,Math.max(...row.tasks.map(t=>t.ms)));
}

export function summarize(samples,pairs){
  assert.equal(samples.length,pairs*2);
  samples.forEach(validateSample);
  const stats=values=>{
    const a=values.toSorted((a,b)=>a-b);
    return {n:pairs,median:(a[Math.floor((pairs-1)/2)]+a[Math.floor(pairs/2)])/2,
      ...(pairs>=20?{p95:a[Math.ceil(pairs*.95)-1]}:{}),worst:a.at(-1)};
  };
  for(let i=0;i<pairs;i++){
    const [a,b]=samples.slice(2*i,2*i+2);
    assert.ok(a.i===i&&b.i===i&&a.compact===!!(i%2)&&a.compact!==b.compact);
  }
  const results=[false,true].map(mode=>{
    const rows=samples.filter(s=>s.compact===mode);
    return {longest:stats(rows.map(s=>s.maxMs)),elements:stats(rows.map(s=>s.elements))};
  });
  const [individual,compact]=results;
  const taskReduction=1-compact.longest.median/individual.longest.median;
  const elementReduction=1-compact.elements.median/individual.elements.median;
  return {individual,compact,taskReduction,elementReduction,pass:pairs>=20&&taskReduction>=.4&&elementReduction>=.5};
}
