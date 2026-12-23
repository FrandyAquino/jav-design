from pathlib import Path
import json, math, sys, statistics
source = Path(sys.argv[1])
rows = [json.loads(line) for line in source.read_text().splitlines()]
pairs = {"metadata": {"source":source.name,"sampleUnit":"milliseconds","warmupsExcluded":2,
 "quantiles":"nearest rank, 30 cycles per group. Barriers overlap. Durations are cycle sums, except maxWait metrics.",
 "barriers":"targetWrite = writes of target .jav, including history; otherWrite = pending unrelated document. flushTail = sum(flush) - sum(targetWrite). Sync and queue subintervals include team startup and review. documentMs and checkpointMs measured from last worker result."},"groups":[]}
def stats(v):
 v=sorted(v)
 return dict(n=len(v),median=round(v[math.ceil(len(v)*0.5)-1],4),p95=round(v[math.ceil(len(v)*0.95)-1],4),worst=round(v[-1],4))
def metrics(a):
 trace=a['trace']
 def durations(name):return [d for n,t,d,j in trace if n==name]
 sums={k:sum(durations(k)) for k in ['teamHash','targetWrite','otherWrite','flush','teamSync','docSync']}
 assert len(durations('teamLock'))==a['workers']==a['overlap']==len(durations('result'))==len(durations('flush'))
 assert len(durations('teamHash'))==a['workers']*2
 assert len(durations('otherWrite'))==int(a['pending'])
 assert len(durations('teamSync')) and len(durations('docSync'))
 assert [j for n,t,d,j in trace if n=='commit']==[j for n,t,d,j in trace if n=='flush']
 return dict(documentMs=a['documentMs'],checkpointMs=a['checkpointMs'],maxWaitTeam=max(durations('teamLock')),maxWaitDoc=max(durations('documentLock')),maxWaitStorage=max(durations('storageQueue')),flushTail=sums['flush']-sums['targetWrite'],teamSyncCount=len(durations('teamSync')),docSyncCount=len(durations('docSync')),**sums)
for count in [1,5]:
 for pending in [False,True]:
  group=dict(workers=count,pending=pending)
  byCycle={}
  for variant in sorted({r['version'] for r in rows}):
   t=[r for r in rows if r['workers']==count and r['pending']==pending and r['cycle']>=0 and r['version']==variant]
   if not t:continue
   if len(sys.argv)==2:assert [r['cycle'] for r in t]==list(range(30))
   met=[metrics(r) for r in t]
   byCycle[variant]=met
   group[variant]={k:stats([r[k] for r in met]) for k in met[0]}
  if 'candidate' in group:
   group['medianReductionPercent']={k:round(100*(1-group['candidate'][k]['median']/group['base'][k]['median']),2) for k in ['documentMs','checkpointMs']}
   group['pairedReductionMedianPercent']={k:round(statistics.median([100*(1-c[k]/b[k]) for b,c in zip(byCycle['base'],byCycle['candidate'])]),2) for k in ['documentMs','checkpointMs']}
  pairs['groups'].append(group)
print(json.dumps(pairs,indent=2))
