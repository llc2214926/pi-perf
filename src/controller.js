import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { link } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { privateDirectory, createFile, publish, readBounded, digest } from './files.js';
import { envelope, validateMessage, LIMITS } from './protocol.js';
import { analyze } from './analyze/aggregate.js';

export async function record({target,out,durationMs=30000,cpu=false,args=[],cwd=process.cwd(),env=process.env,stdio=['inherit','inherit','inherit','ipc']}) {
  const output=await privateDirectory(out),runId=randomUUID(),captures=[];
  const probeRoot=fileURLToPath(new URL('./probe/',import.meta.url));
  let child,hello=null,closed=false,active=null,pending=null,preparing=null;
  const parentStart=performance.now(),cpuStart=process.cpuUsage();let rssPeak=process.memoryUsage.rss()/1e6;
  const controllerMetrics=setInterval(()=>{rssPeak=Math.max(rssPeak,process.memoryUsage.rss()/1e6);},1000);controllerMetrics.unref();
  async function prepare(generation) {
    const id=randomUUID(),root=await privateDirectory(join(output,id)),fd=await createFile(join(root,'events.jsonl.partial'));
    const c={id,root,generation,fd,hash:createHash('sha256'),bytes:0,pendingBytes:0,lastSeq:0,ackedSeq:0,gaps:0,started:null,finished:null,errors:[],chain:Promise.resolve(),closed:false,qualityIssue:false};captures.push(c);return c;
  }
  const initial=active=await prepare(1);
  const send=(type,data={},c=active,requestId=null)=>{if(!child?.connected)return;try{child.send(envelope(runId,c?.id??null,c?.generation??1,type,data,requestId),()=>{});}catch{}};
  const fail=(c,code)=>{if(c&&!c.errors.includes(code)){c.errors.push(code);send('stop',{reason:code},c);}};
  async function receive(input) {
    let m;try{m=validateMessage(input);}catch{fail(active,'invalid-ipc');return;}
    if(m.runId!==runId){fail(active,'wrong-run');return;}
    if(m.type==='hello'){if(m.pid!==child.pid){fail(active,'wrong-pid');return;}if(hello){fail(active,'duplicate-hello');return;}hello={...m,receivedMs:performance.now()-parentStart};return;}
    if(m.type==='cancel-start') {
      if(pending?.requestId===m.requestId&&pending.generation===m.generation){
        const c=pending.capture;pending=null;
        if(c)await saveCancelled(c);
      }
      return;
    }
    if(m.type==='request-start') {
      if(pending?.requestId===m.requestId&&pending.generation===m.generation)return;
      const session={id:null,generation:m.generation};
      if(closed||!hello||pending||captures.length>=128||!active?.finished||m.generation<active.generation){send('rejected',{reason:'not-ready'},session,m.requestId);return;}
      const request=pending={requestId:m.requestId,generation:m.generation,capture:null};
      const previous=preparing;
      const task=preparing=(async()=>{
        try {
          await previous;
          if(closed||pending!==request)return;
          if(captures.length>=128){pending=null;send('rejected',{reason:'not-ready'},session,m.requestId);return;}
          await active.chain;await save(active);
          if(closed||pending!==request)return;
          const c=request.capture=await prepare(m.generation);
          if(pending!==request)await saveCancelled(c);
          else if(!closed)send('start',{durationMs,cpu},c,m.requestId);
        } catch {
          if(pending===request){pending=null;send('rejected',{reason:'prepare-failed'},session,m.requestId);}
        }
      })();
      await task;
      if(preparing===task)preparing=null;
      return;
    }
    if(m.type==='started'&&pending?.capture?.id===m.captureId&&pending.generation===m.generation&&pending.requestId===m.requestId){
      active=pending.capture;pending=null;
    }
    const c=active;if(!c||m.captureId!==c.id||m.generation!==c.generation)return;
    if(m.type==='started'){if(c.started===null)c.started=m.atMs;else fail(c,'duplicate-start');}
    if(m.type==='batch') {
      if(c.finished||c.closed){fail(c,'late-batch');return;}
      if(m.lastSeq<=c.lastSeq){if(m.lastSeq<=c.ackedSeq)send('ack',{lastSeq:m.lastSeq},c);return;}
      if(m.firstSeq<=c.lastSeq){fail(c,'overlapping-batch');return;}
      const text=m.records.map(r=>JSON.stringify(r)+'\n').join(''),bytes=Buffer.byteLength(text);
      if(c.bytes+bytes>LIMITS.eventsBytes){fail(c,'events-size-limit');return;}
      if(c.pendingBytes+bytes>LIMITS.queueBytes){fail(c,'write-queue-limit');return;}
      for(const r of m.records){c.gaps+=r.seq-c.lastSeq-1;c.lastSeq=r.seq;c.qualityIssue||=r.kind==='quality';}
      c.bytes+=bytes;c.pendingBytes+=bytes;
      c.chain=c.chain.then(async()=>{try{if(c.errors.includes('disk-write'))return;await c.fd.writeFile(text);c.hash.update(text);c.ackedSeq=m.lastSeq;send('ack',{lastSeq:m.lastSeq},c);}catch{fail(c,'disk-write');}finally{c.pendingBytes-=bytes;}});
    }
    if(m.type==='finished') {
      if(c.finished)return;
      c.finished=m;
      if(m.finalSeq<c.lastSeq||m.finalSeq-c.lastSeq+c.gaps!==m.dropped)fail(c,'sequence-mismatch');
      await c.chain;await save(c);
    }
  }
  async function saveCancelled(c) {
    c.errors.push('start-cancelled');
    try{await save(c);}catch{c.errors.push('manifest-write');}
  }
  function save(c) {
    return c.saving??=(async()=>{
    c.closed=true;
    try{await c.fd.sync();}catch{fail(c,'disk-sync');}finally{await c.fd.close().catch(()=>{});}
    const files={};
    if(!c.errors.includes('disk-write')){
      await link(join(c.root,'events.jsonl.partial'),join(c.root,'events.jsonl'));
      files['events.jsonl']={bytes:c.bytes,sha256:c.hash.digest('hex')};
    }
    if(c.finished?.profile==='saved')for(const name of ['cpu.cpuprofile','profile-meta.json']){try{const data=await readBounded(c.root,name,name==='cpu.cpuprofile'?LIMITS.profileBytes:65536);files[name]={bytes:data.length,sha256:digest(data)};}catch{fail(c,'profile-artifact');}}
    const used=process.cpuUsage(cpuStart);
    const manifest={format:1,runId,captureId:c.id,generation:c.generation,recordedAt:new Date().toISOString(),requestedDurationMs:durationMs,target:{piVersion:target.piVersion,runtime:process.version,platform:target.platform,adapter:target.adapter,entryKind:target.entryKind,entryHash:target.bundleHash},roots:{project:cwd,home:homedir(),pi:target.root,probe:dirname(probeRoot)},startMs:c.started,endMs:c.finished?.endMs??null,finished:c.finished,errors:c.errors,complete:!!c.finished&&c.started!==null&&c.finished.dropped===0&&c.finished.profile!=='failed'&&c.gaps===0&&!c.errors.length&&!c.qualityIssue&&!['flush-timeout','ack-timeout','ipc-disconnected'].includes(c.finished.reason),files,externalStartToHelloMs:hello?.receivedMs??null,controller:{cpuMs:(used.user+used.system)/1000,rssPeakMb:rssPeak}};
    await publish(c.root,'manifest.json',JSON.stringify(manifest,null,2)+'\n');
    })();
  }
  const bootstrap={parentPid:process.pid,runId,captureId:initial.id,durationMs,cpu,output,entry:target.entry,bridge:join(probeRoot,'extension.js')};
  child=spawn(process.execPath,['--import',pathToFileURL(join(probeRoot,'preload.js')).href,target.entry,'--extension',join(probeRoot,'extension.js'),...args],{cwd,env:{...env,PI_PERF_BOOTSTRAP:JSON.stringify(bootstrap)},stdio});
  child.on('message',input=>{void receive(input).catch(()=>fail(active,'controller-error'));});
  const onInt=()=>{}; // Foreground process-group SIGINT already reaches Pi; never send it twice.
  const onTerm=()=>{try{child.kill('SIGTERM');}catch{}};
  process.on('SIGINT',onInt);process.on('SIGTERM',onTerm);
  const handshake=setTimeout(()=>{if(!hello)fail(initial,'hello-timeout');},5000);handshake.unref();
  let result;
  try {
    result=await new Promise(resolve=>{child.once('error',()=>resolve({code:1,signal:null}));child.once('close',(code,signal)=>resolve({code,signal}));});
    closed=true;await preparing;await Promise.all(captures.map(c=>c.chain));
    for(const c of captures)try{await save(c);}catch{c.errors.push('manifest-write');}
  } finally {clearTimeout(handshake);clearInterval(controllerMetrics);process.off('SIGINT',onInt);process.off('SIGTERM',onTerm);}
  const reports=[];
  // Heavy aggregation happens only after the Pi process has exited.
  if(closed)for(const c of captures)if(!c.errors.includes('start-cancelled'))try{reports.push(await analyze(c.root));}catch{c.errors.push('analysis-failed');}
  return { ...result,output,captures:captures.map(c=>({id:c.id,errors:c.errors})),reports };
}
