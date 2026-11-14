import { directory, privateDirectory, readBounded, parseJSON, digest, publish, redact, cleanText } from '../files.js';
import { assert, shape, METRICS, EXT_METRICS, validateReport, MAX_REPORT_BYTES } from '../report.js';
import { validateRecord, validateMessage, LIMITS } from '../protocol.js';
import { attribute } from './attribution.js';

const nullable=s=>({nullable:s}),str={text:1000};
const manifestShape={format:[1],runId:'id',captureId:'id',generation:'integer',recordedAt:'date',requestedDurationMs:'number',target:{piVersion:str,runtime:str,platform:str,adapter:str,entryKind:['bundled-node','isolated-bundle','node'],entryHash:{text:64}},roots:{project:str,home:str,pi:str,probe:str},startMs:nullable('number'),endMs:nullable('number'),errors:{array:{text:80},max:32},complete:'boolean',externalStartToHelloMs:nullable('number'),controller:{cpuMs:'number',rssPeakMb:'number'}};
const fileSpec={bytes:'integer',sha256:{text:64}};
function union(spans) {let total=0,last=-1;for(const s of [...spans].sort((a,b)=>a.startMs-b.startMs)){total+=Math.max(0,s.endMs-Math.max(last,s.startMs));last=Math.max(last,s.endMs);}return total;}
function trimDetails(r) {
  const ids=new Set(r.spans.map(s=>s.id));
  for(const s of r.spans)if(s.parentId&&!ids.has(s.parentId)){s.parentId=null;s.parentMissingReason='parent detail not retained or outside window';}
  for(const f of r.findings){f.spanIds=f.spanIds.filter(id=>ids.has(id));if(f.evidence==='timed'&&!f.spanIds.length&&!f.metricPaths.length)f.evidence='unknown';}
  r.retention.retainedDetails=r.spans.length;
}
export async function analyze(path,out) {
  const root=await directory(path),raw=parseJSON(await readBounded(root,'manifest.json',65536),'manifest'),manifest=shape(raw,manifestShape,'manifest');
  assert(manifest.requestedDurationMs>0&&manifest.requestedDurationMs<=60000,'Invalid requested duration');
  assert(raw.files&&typeof raw.files==='object','Missing file inventory');
  const allowed={'events.jsonl':LIMITS.eventsBytes,'cpu.cpuprofile':LIMITS.profileBytes,'profile-meta.json':65536};
  const files={};
  for(const [name,limit] of Object.entries(allowed))if(Object.hasOwn(raw.files,name)){
    const spec=shape(raw.files[name],fileSpec,`files.${name}`),bytes=await readBounded(root,name,limit);
    assert(bytes.length===spec.bytes&&digest(bytes)===spec.sha256,`Artifact integrity failure: ${name}`);files[name]=bytes;
  }
  assert(files['events.jsonl'],'No saved event stream');
  const lines=files['events.jsonl'].toString('utf8').split('\n');assert(lines.length<=250001,'Too many records');
  const records=[];let lastSeq=0,lost=0;
  for(const line of lines){if(!line)continue;assert(Buffer.byteLength(line)<LIMITS.frameBytes,'Event line too large');const r=validateRecord(parseJSON(line,'event'));assert(r.seq>lastSeq,'Non-monotonic event sequence');lost+=r.seq-lastSeq-1;lastSeq=r.seq;records.push(r);}
  let finished=null;
  if(raw.finished!==null&&raw.finished!==undefined){finished=validateMessage(raw.finished);assert(finished.type==='finished'&&finished.runId===manifest.runId&&finished.captureId===manifest.captureId&&finished.generation===manifest.generation&&finished.endMs===manifest.endMs,'Finished identity/bounds mismatch');}
  const maxAt=records.reduce((max,r)=>Math.max(max,r.endMs??r.atMs??0),0);
  assert(manifest.startMs!==null||records.length,'No observation start; raw manifest retained');
  const startMs=manifest.startMs??records.reduce((min,r)=>Math.min(min,r.startMs??r.atMs??Infinity),Infinity),endMs=manifest.endMs??maxAt;
  assert(Number.isFinite(startMs)&&endMs>=startMs,'No valid recording bounds');
  const sequenceComplete=!!finished&&finished.finalSeq>=lastSeq&&finished.finalSeq-lastSeq+lost===finished.dropped;
  const qualityRecords=records.filter(r=>r.kind==='quality');
  const missingProfile=finished?.profile==='saved'&&(!files['cpu.cpuprofile']||!files['profile-meta.json']);
  const incompleteStop=['flush-timeout','ack-timeout','ipc-disconnected'].includes(finished?.reason);
  const complete=manifest.complete&&sequenceComplete&&finished.dropped===0&&finished.profile!=='failed'&&!manifest.errors.length&&!qualityRecords.length&&!missingProfile&&!incompleteStop;
  const droppedEvents=finished?Math.max(finished.dropped,finished.finalSeq-lastSeq+lost):null;
  const gaps=complete?[]:[{startMs,endMs,reason:cleanText([...manifest.errors,...qualityRecords.map(q=>q.code),!finished?'missing-finished':'',!sequenceComplete?'sequence-incomplete':'',missingProfile?'profile-artifacts-missing':'',incompleteStop?finished.reason:''].filter(Boolean).join('; ')||'partial capture',1000)}];
  const sourceMap=new Map(),active=new Map(),stats=new Map(),spans=[],series=[],capabilities=new Map();let metricsRecord=null;
  for(const r of records) {
    if(r.kind==='source'){assert(!sourceMap.has(r.sourceId)&&sourceMap.size<LIMITS.sources,'Duplicate/excess source');assert(r.generation===manifest.generation,'Source generation mismatch');sourceMap.set(r.sourceId,{id:r.sourceId,kind:r.sourceKind,name:r.name,location:r.location,generation:r.generation,method:r.method,status:r.status});}
    if(r.kind==='span-start'){
      assert(!active.has(r.id)&&active.size<LIMITS.active,'Duplicate/excess span');
      if(r.sourceId!==null&&!sourceMap.has(r.sourceId)){r.sourceId=null;gaps.push({startMs,endMs,reason:'source record missing'});}
      active.set(r.id,{id:r.id,parentId:r.parentId,parentMissingReason:'',sourceId:r.sourceId,windowId:'capture',name:r.name,category:r.category,startMs:r.atMs,endMs,startKnown:r.startKnown,endKnown:false,outcome:'unknown',executeWallMs:null,method:r.category==='tool'?'public event delivery span; executeWallMs is independent and rounded':'instrumented execution boundary; wall time includes await'});
    }
    if(r.kind==='span-end'){
      const s=active.get(r.id);if(!s){gaps.push({startMs,endMs,reason:'span start missing'});continue;}
      Object.assign(s,{endMs:r.atMs,endKnown:true,outcome:r.outcome,executeWallMs:r.executeWallMs});active.delete(r.id);spans.push(s);
    }
    if(r.kind==='stats'){
      assert(sourceMap.has(r.sourceId)&&!stats.has(r.sourceId),'Unknown/duplicate stats source');
      assert(r.calls===r.completed+r.truncated&&r.errors<=r.completed&&r.histogram.reduce((a,b)=>a+b,0)===r.completed,'Invalid call histogram');stats.set(r.sourceId,r);
    }
    if(r.kind==='series'){assert(series.length<240,'Too many series intervals');series.push({startMs:r.startMs,endMs:r.endMs,delayMs:r.delayMs,cpuPercent:r.cpuPercent,rssMb:r.rssMb,gap:r.gap});}
    if(r.kind==='metrics'){assert(!metricsRecord,'Duplicate metrics summary');metricsRecord=r;}
    if(r.kind==='capability'){assert(capabilities.has(r.id)||capabilities.size<27,'Too many capabilities');capabilities.set(r.id,{id:r.id,status:'valid',method:r.method,reason:'',startMs:r.atMs,endMs:Math.max(r.atMs,endMs)});}
  }
  spans.push(...active.values());assert(spans.length<=LIMITS.details,'Too many span details');
  let cpu=null,profileMeta=null;
  if(files['cpu.cpuprofile']&&files['profile-meta.json']){
    profileMeta=shape(parseJSON(files['profile-meta.json']),{requestedStartMs:'number',startMs:'number',requestedStopMs:'number',endMs:'number',writeEndMs:'number',bytes:'integer'});
    assert(profileMeta.bytes===files['cpu.cpuprofile'].length&&profileMeta.requestedStartMs<=profileMeta.startMs&&profileMeta.startMs<=profileMeta.requestedStopMs&&profileMeta.requestedStopMs<=profileMeta.endMs&&profileMeta.endMs<=profileMeta.writeEndMs,'Profile metadata bounds/size mismatch');
    cpu=attribute(parseJSON(files['cpu.cpuprofile']),[...sourceMap.values()],manifest.roots);
  }
  const windows=[{id:'capture',startMs,endMs}];
  if(metricsRecord)windows.push({id:'metrics',startMs:metricsRecord.startMs,endMs:metricsRecord.endMs});
  if(profileMeta)windows.push({id:'cpu',startMs:profileMeta.startMs,endMs:profileMeta.endMs});
  const metrics=Object.fromEntries(METRICS.map(k=>[k,metricsRecord?.[k]??null]));
  const startup=spans.filter(s=>['import','factory'].includes(s.category)&&s.startKnown&&s.endKnown);
  metrics.startupMs=startup.length?Math.max(...startup.map(s=>s.endMs))-startMs:null;
  metrics.controllerCpuMs=manifest.controller.cpuMs;metrics.controllerRssPeakMb=manifest.controller.rssPeakMb;
  const extensions=[...sourceMap.values()].filter(s=>s.kind==='extension').map(s=>{
    const g=stats.get(s.id),initial=startup.filter(x=>x.sourceId===s.id);
    return {sourceId:s.id,startupMs:initial.length?union(initial):null,cpuSampleMs:cpu?cpu.buckets.find(b=>b.sourceId===s.id)?.weightMs??0:null,calls:g?.calls??null,completed:g?.completed??null,truncated:g?.truncated??null,wallTotalMs:g?.wallTotalMs??null,p95Ms:g?.p95Ms??null,maxMs:g?.maxMs??null};
  });
  const quality=[];
  function q(field,value,method,windowId,reason='',partial=false){quality.push({id:`q${quality.length+1}`,fieldPath:field,status:value===null?'unavailable':partial?'partial':'valid',method,windowId:value===null?null:windowId,reason:value===null?(reason||'not collected or no valid samples'):reason});}
  for(const k of METRICS){const controller=k.startsWith('controller'),startupMetric=k==='startupMs',small=k==='loopP95Ms'&&metrics.loopSamples<100||k==='loopP99Ms'&&metrics.loopSamples<1000;
    q(`metrics.${k}`,metrics[k],controller?'controller process cumulative through capture save (not coincident combined peak)':startupMetric?'preload to last known loader/factory completion':'perf_hooks/process statistics; raw loop delay is not extra stall',controller||startupMetric?'capture':'metrics',small?'too few samples for a stable tail quantile':k==='gcObservedMs'?'GC delivery at window edges may be incomplete; not pause time':'',small||k==='gcObservedMs');}
  for(const x of extensions)for(const k of EXT_METRICS)q(`extensions:${x.sourceId}:${k}`,x[k],k==='cpuSampleMs'?'mutually exclusive self sample timeDelta weights':k==='startupMs'?'union of complete import/factory spans':'instrumented paths only; complete-call histogram upper bucket, ≤20% relative width',k==='cpuSampleMs'?'cpu':'capture',k==='cpuSampleMs'?'shared/ambiguous files remain unattributed':'coverage excludes uninstrumented extension work',k!=='cpuSampleMs');
  q('cpu',cpu,'inspector main isolate; timeDelta weights; separate clock','cpu',cpu?.anomalyCount?'long sample deltas; weights are not exact CPU time':'no exact alignment with operation spans',!!cpu?.anomalyCount);
  q('series',series,'interval aggregates; gaps break lines','capture','Interval loop delay is unavailable on this runtime; only whole-window loop statistics are collected.'+(!complete?' Capture incomplete.':''),true);
  q('spans',spans,'bounded details; not a complete call population','capture',!complete?'capture incomplete':'slow/startup/tool details only',!complete);
  for(const [id,reason] of [['input-ready','No verified input-ready milestone'],['workers','Workers/subprocess CPU not covered'],['callback-completeness','Only explicitly instrumented dispatcher, command, tool and renderer boundaries; arbitrary callbacks are not intercepted'],['model-requests','Public provider events lack a reliable request/attempt ID; no request spans inferred']])capabilities.set(id,{id,status:'unavailable',method:'not observed',reason,startMs:null,endMs:null});
  if(!cpu)capabilities.set('cpu',{id:'cpu',status:'unavailable',method:'inspector',reason:'not enabled or profile unavailable',startMs:null,endMs:null});
  const roots=Object.entries(manifest.roots).map(([label,path])=>[path,`<${label}>`]);
  const sources=[...sourceMap.values()].map(s=>({...s,name:redact(s.name,roots).slice(0,240),location:redact(s.location,roots)}));
  for(const s of spans)s.name=redact(s.name,roots).slice(0,240);
  const findings=[];
  const longest=[...startup].sort((a,b)=>(b.endMs-b.startMs)-(a.endMs-a.startMs))[0];
  if(longest)findings.push({id:'startup-candidate',summary:'检查最长的已测启动阶段',evidence:'timed',sourceIds:longest.sourceId?[longest.sourceId]:[],spanIds:[longest.id],metricPaths:['metrics.startupMs'],limitations:'只覆盖明确边界，不代表完整输入就绪或独占 CPU。',nextStep:'固定项目与缓存条件，对照该扩展的加载工作。'});
  if(cpu?.sampleCount)findings.push({id:'cpu-candidate',summary:'查看 self 样本热点与未归因部分',evidence:'sampled',sourceIds:[],spanIds:[],metricPaths:['cpu'],limitations:'全窗口估计，未与事件时间轴精确对齐；长等待不是主线程阻塞。',nextStep:'查看 CPU profile，在相同场景复现；不自动禁用扩展。'});
  const r={schemaVersion:2,reportId:manifest.captureId,demo:false,generatedAt:new Date().toISOString(),session:{runId:manifest.runId,captureId:manifest.captureId,generation:manifest.generation,...manifest.target},capture:{requestedDurationMs:manifest.requestedDurationMs,startMs,endMs,complete:complete&&!gaps.length,droppedEvents,sampleIntervalUs:cpu?10000:null,capabilities:[...capabilities.values()],gaps:gaps.slice(0,128)},clock:{origin:'preload',profilerAlignment:'separate-window',externalOffsetMs:null,externalErrorMs:null,externalStartToHelloMs:manifest.externalStartToHelloMs},windows,sources,quality,metrics,extensions,spans,series,cpu,findings,overhead:{status:'not-measured',scenario:'',baseline:null,light:null,cpu:null,reason:'This recording is not an overhead comparison. See published controlled benchmarks and their limitations.'},retention:{originalDetails:finished?finished.details+finished.omitted:null,retainedDetails:spans.length,omittedDetails:finished?.omitted??0,strategy:'At most 500 startup/tool/slow (>=5ms) spans; fast details omitted, call aggregates separate. Partial staging links retained locally.',rawProfileAvailable:!!cpu}};
  trimDetails(r);
  while(Buffer.byteLength(JSON.stringify(r))>MAX_REPORT_BYTES&&r.spans.length){r.spans.pop();r.retention.omittedDetails++;trimDetails(r);}
  const report=validateReport(r),json=JSON.stringify(report);assert(Buffer.byteLength(json)<=MAX_REPORT_BYTES,'Aggregated report still exceeds 1 MiB');
  const output=out?await privateDirectory(out):root;
  const summary=['# Pi performance recording','',`Report: ${report.reportId}`,`Complete under declared retention: ${report.capture.complete}`,`Dropped events: ${report.capture.droppedEvents??'unknown'}`,'','## Findings',...report.findings.flatMap(f=>[f.summary,f.limitations,f.nextStep,'']),'## Limits','No input-ready measurement. CPU profile is main-isolate sampling, not exact CPU time. Wall time includes waits. No automatic replay or changes.','Raw artifacts may contain private paths/function names; review before sharing.',''].join('\n');
  const trace={traceEvents:report.spans.map(s=>({name:cleanText(s.name),cat:s.category,ph:'X',pid:1,tid:1,ts:s.startMs*1000,dur:(s.endMs-s.startMs)*1000,args:{sourceId:s.sourceId,startKnown:s.startKnown,endKnown:s.endKnown,outcome:s.outcome}}))};
  const inventory={};
  for(const [name,data] of [['report.json',json+'\n'],['summary.md',summary],['trace.json',JSON.stringify(trace)+'\n']])inventory[name]=await publish(output,name,data);
  await publish(output,'analysis-manifest.json',JSON.stringify({reportId:report.reportId,files:inventory}));
  return {output,reportId:report.reportId,complete:report.capture.complete};
}
