import { performance } from 'node:perf_hooks';
import { join } from 'node:path';
import { LIMITS, envelope, validateMessage } from '../protocol.js';
import { cleanText, directory } from '../files.js';
import { CreditBuffer } from './buffer.js';
import { startMetrics } from './metrics.js';
import { startProfiler } from './profiler.js';

const quantile=(hist,max)=>{const count=hist.reduce((a,b)=>a+b,0);if(!count)return null;let n=0;for(let i=0;i<hist.length;i++){n+=hist[i];if(n>=Math.ceil(count*.95))return Math.min(max,i===0?0:.001*1.2**(i-1));}return max;};
export async function createProbe(cfg,origin) {
  let generation=1,current=null,state='ready',request=null,requestTimer,disconnected=false,profilerBroken=false;
  const registry=new WeakMap(),knownExtensions=new Set();
  let registered=0,requestSeq=0;
  const now=()=>performance.now()-origin;
  const send=(type,data={},captureId=current?.id??null,requestId=null,gen=current?.generation??generation)=>{
    if(!process.connected)return false;
    try{return process.send(envelope(cfg.runId,captureId,gen,type,data,requestId),error=>{if(error)disconnect();});}catch{disconnect();return false;}
  };
  const append=r=>current?.buffer.append(r)??false;
  const quality=(code,reason)=>append({kind:'quality',code,reason,atMs:now()});
  function source(path,kind='extension',name=path,method='registered boundary',status='valid') {
    const c=current;if(!c||state!=='recording')return null;
    const key=`${kind}:${path}:${name}`;if(c.sources.has(key))return c.sources.get(key);
    if(c.sources.size>=LIMITS.sources){c.overflow++;return null;}
    const id=`s${c.sources.size+1}`;
    if(!append({kind:'source',sourceId:id,sourceKind:kind,name:cleanText(name),location:cleanText(path,480),generation:c.generation,method,status}))return null;
    c.sources.set(key,id);
    if(cfg.cpu&&kind==='extension'&&status==='valid'&&name===path&&path!==cfg.bridge&&knownExtensions.size<LIMITS.sources)knownExtensions.add(path);
    return id;
  }
  function begin(path,category,name,options={}) {
    const c=current;if(!c||state!=='recording'||path===cfg.bridge)return null;
    if(c.active.size>=LIMITS.active){c.overflow++;return null;}
    const sourceId=path?source(path,options.kind??'extension',options.sourceName??path,options.method,options.status):null;
    const id=`p${++c.spanSeq}`,token={id,captureId:c.id,generation:c.generation,sourceId,category,name:cleanText(name),atMs:now(),parentId:options.parentId??null,startKnown:options.startKnown!==false,aggregate:!['import','factory','tool','gc','model','mark'].includes(category)};
    c.active.set(id,token);
    if(token.aggregate&&sourceId){let g=c.groups.get(sourceId);if(!g&&c.groups.size<LIMITS.groups){g={sourceId,calls:0,completed:0,truncated:0,errors:0,wallTotalMs:0,maxMs:0,histogram:Array(128).fill(0)};c.groups.set(sourceId,g);}if(g)g.calls++;else c.overflow++;}
    return token;
  }
  function detail(t,endMs,outcome,executeWallMs,complete) {
    const c=current;c.originalDetails++;
    if(c.details>=LIMITS.details || (complete && endMs-t.atMs<5 && !['import','factory','tool'].includes(t.category))){c.omitted++;return;}
    c.details++;append({kind:'span-start',id:t.id,parentId:t.parentId,sourceId:t.sourceId,name:t.name,category:t.category,atMs:t.atMs,startKnown:t.startKnown});
    if(complete)append({kind:'span-end',id:t.id,atMs:endMs,outcome,executeWallMs});
  }
  function end(token,outcome='ok',executeWallMs=null) {
    const c=current;if(!token||!c||state!=='recording'||token.captureId!==c.id||token.generation!==c.generation||!c.active.delete(token.id))return;
    const endMs=now(),duration=endMs-token.atMs,g=token.aggregate?c.groups.get(token.sourceId):null;
    if(g){g.completed++;g.errors+=outcome==='error'?1:0;g.wallTotalMs+=duration;g.maxMs=Math.max(g.maxMs,duration);g.histogram[Math.max(0,Math.min(127,duration===0?0:Math.ceil(Math.log(duration/.001)/Math.log(1.2))+1))]++;}
    detail(token,endMs,outcome,executeWallMs,true);
  }
  async function start(id,durationMs,cpu,requestId=null) {
    if(state!=='ready'||disconnected){send('rejected',{reason:'not-ready'},id,requestId);return;}
    const root=await directory(join(cfg.output,id));
    if(state!=='ready'||disconnected||(requestId!==null&&request?.id!==requestId))return;
    if(requestId!==null)clearRequest();
    state='recording';const c={id,generation,startMs:now(),sources:new Map(),active:new Map(),groups:new Map(),spanSeq:0,overflow:0,omitted:0,details:0,originalDetails:0,profiler:null,profile:'disabled',stopPromise:null};current=c;
    c.buffer=new CreditBuffer((type,data)=>send(type,data,c.id,null,c.generation),()=>{void stop('ack-timeout');});
    c.metrics=startMetrics(origin,record=>c.buffer.append(record));
    append({kind:'capability',id:'metrics',method:'perf_hooks + process.cpuUsage/RSS',atMs:c.metrics.startMs});
    send('started',{atMs:c.startMs},id,requestId);
    if(cpu)for(const path of knownExtensions)source(path,'extension',path,'earlier observed boundary in this session');
    c.timer=setTimeout(()=>{void stop('duration');},durationMs);c.timer.unref();
    if(cpu&&!profilerBroken){c.profilerStarting=startProfiler(origin,root).then(p=>{c.profiler=p;append({kind:'capability',id:'cpu',method:'inspector.Session; 10000us; main isolate',atMs:p.startMs});}).catch(()=>{c.profile='failed';quality('cpu-unavailable','CPU profiler could not start (conflict or unsupported runtime)');});await c.profilerStarting;}
    if(cpu&&profilerBroken){c.profile='failed';quality('cpu-unavailable','Previous profiler stop failed; restart the diagnostic session');}
  }
  function stop(reason='manual') {
    const c=current;if(!c)return Promise.resolve();if(c.stopPromise)return c.stopPromise;if(state!=='recording')return Promise.resolve();
    state='stopping';clearTimeout(c.timer);const endMs=now();try{c.metrics.stop(endMs);}catch{quality('metrics-error','Could not collect final resource summary');}
    for(const token of c.active.values()){const g=token.aggregate?c.groups.get(token.sourceId):null;if(g)g.truncated++;detail(token,endMs,'unknown',null,false);}c.active.clear();
    for(const g of c.groups.values())append({kind:'stats',...g,p95Ms:quantile(g.histogram,g.maxMs),maxMs:g.completed?g.maxMs:null});
    if(c.overflow)quality('resource-overflow',`Bounded registry/span/group limit reached ${c.overflow} times`);
    c.stopPromise=(async()=>{
      await c.profilerStarting;
      if(c.profiler){try{await c.profiler.stop();c.profile='saved';}catch{profilerBroken=true;c.profile='failed';quality('cpu-stop-failed','Profiler stop/write failed; CPU restart disabled');}}
      const drained=await c.buffer.drain();
      send('finished',{finalSeq:c.buffer.seq,endMs,dropped:c.buffer.dropped,omitted:c.omitted,details:c.details,profile:c.profile,reason:drained?reason:'flush-timeout'},c.id,null,c.generation);
      c.buffer.close();c.sources.clear();c.groups.clear();state=disconnected?'disconnected':'ready';
    })().catch(()=>{c.buffer.close();state='degraded';});
    return c.stopPromise;
  }
  function clearRequest(cancel=false) {
    const previous=request;request=null;clearTimeout(requestTimer);
    if(cancel&&previous)send('cancel-start',{},null,previous.id,previous.generation);
  }
  function disconnect(){if(disconnected)return;disconnected=true;clearRequest();void stop('ipc-disconnected');}
  const onMessage=input=>{
    let m;try{m=validateMessage(input);}catch{return;}
    if(m.runId!==cfg.runId)return;
    if(m.type==='ack'&&m.captureId===current?.id&&m.generation===current.generation)current.buffer.ack(m.lastSeq);
    else if(m.type==='stop'&&m.captureId===current?.id&&m.generation===current.generation)void stop(m.reason);
    else if(request&&m.requestId===request.id&&m.generation===request.generation){
      if(m.type==='start')void start(m.captureId,m.durationMs,m.cpu,m.requestId).catch(()=>{if(request?.id===m.requestId)clearRequest(true);});
      else if(m.type==='rejected')clearRequest();
    }
  };
  process.on('message',onMessage);process.on('disconnect',disconnect);process.channel?.unref();
  process.once('beforeExit',()=>{void stop('natural-exit');});
  const guard=fn=>(...args)=>{try{return fn(...args);}catch{if(current)current.overflow++;return null;}};
  const api={
    begin:guard(begin),end:guard(end),source:guard(source),
    register(fn,path,category,name){
      try {
        if(fn&&(typeof fn==='function'||typeof fn==='object')){
          if(registry.has(fn)){
            const previous=registry.get(fn);
            // A shared function/object is not reliable evidence for either owner.
            if(previous&&(previous.path!==path||previous.category!==category))registry.set(fn,null);
          }else if(registered<LIMITS.sources){registry.set(fn,{path,category,name});registered++;}
          else if(current)current.overflow++;
          // Pi's command resolver returns object copies, but keeps the same handler function.
          if(category==='command'&&typeof fn==='object'){
            const handler=Object.getOwnPropertyDescriptor(fn,'handler')?.value;
            if(typeof handler==='function')api.register(handler,path,category,name);
          }
        }
      }catch{if(current)current.overflow++;}
      return fn;
    },
    inherit(value,owner,category,name){try{const m=registry.get(owner);if(m)api.register(value,m.path,category??m.category,name??m.name);}catch{if(current)current.overflow++;}return value;},
    beginCall:guard(fn=>{const m=registry.get(fn);if(!m)return null;return begin(m.path,m.category==='renderer-resolver'?'renderer':m.category,m.name);}),
    call(fn,thisArg,args,owner=fn){const token=api.beginCall(owner);try{const result=Function.prototype.apply.call(fn,thisArg,args);api.end(token);if(registry.get(owner)?.category==='renderer-resolver')api.inherit(result,owner,'renderer','resolved tool renderer');return result;}catch(error){api.end(token,'error');throw error;}},
    capability:guard((id,method)=>append({kind:'capability',id,method,atMs:now()})),
    marker:guard(name=>append({kind:'marker',name:cleanText(name),atMs:now()})),
    status:()=>`${state}; generation=${generation}; capture=${current?.id??'none'}${profilerBroken?'; CPU unavailable':''}`,
    isRecording:()=>state==='recording',generation:()=>generation,captureId:()=>current?.id??null,stop,
    requestStart(){if(state!=='ready'||request||disconnected)return false;request={id:`req-${++requestSeq}`,generation};requestTimer=setTimeout(()=>clearRequest(true),5000);requestTimer.unref();send('request-start',{},null,request.id,generation);return true;},
    // Keep weak callback identities, but do not attribute CPU to paths from the old session.
    async invalidate(){clearRequest(true);await stop('runtime-replaced');knownExtensions.clear();generation++;},
  };
  send('hello',{pid:process.pid,runtime:process.version,origin},null,null,generation);
  await start(cfg.captureId,cfg.durationMs,cfg.cpu);
  return api;
}
