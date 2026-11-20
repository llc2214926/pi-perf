import { assert, shape } from './report.js';
export const WIRE_VERSION = 1;
export const LIMITS = Object.freeze({ frameBytes:65536,batchRecords:256,queueRecords:4096,queueBytes:1048576,eventsBytes:16777216,profileBytes:33554432,sources:1024,active:1024,groups:1024,details:500,ackMs:2000,flushMs:2000,durationMs:60000 });
const N='number',I='integer',ID='id',B='boolean',T={text:1000},short={text:240},nullable=nullable=>({nullable}),array=(array,max)=>({array,max});
const outcome=['ok','error','cancelled','unknown'];
export const RECORDS = {
  source:{sourceId:ID,sourceKind:['extension','tool','core','probe'],name:short,location:{text:480},generation:I,method:T,status:['valid','partial','unavailable']},
  'span-start':{id:ID,parentId:nullable(ID),sourceId:nullable(ID),name:short,category:['import','factory','hook','command','shortcut','renderer','tool','model','gc','core','mark'],atMs:N,startKnown:B},
  'span-end':{id:ID,atMs:N,outcome,executeWallMs:nullable(N)},
  series:{startMs:N,endMs:N,delayMs:nullable(N),cpuPercent:nullable(N),rssMb:nullable(N),gap:B},
  metrics:{startMs:N,endMs:N,loopP50Ms:nullable(N),loopP95Ms:nullable(N),loopP99Ms:nullable(N),loopMaxMs:nullable(N),loopSamples:I,loopResolutionMs:N,cpuAveragePercent:nullable(N),rssStartMb:N,rssEndMb:N,gcCount:I,gcObservedMs:N},
  stats:{sourceId:ID,calls:I,completed:I,truncated:I,errors:I,wallTotalMs:N,p95Ms:nullable(N),maxMs:nullable(N),histogram:array(I,128)},
  quality:{code:ID,reason:T,atMs:N},
  capability:{id:ID,method:T,atMs:N},
  marker:{name:short,atMs:N}
};
export function validateRecord(input) {
  assert(input && Object.hasOwn(RECORDS,input.kind),'unknown record kind');
  return shape(input,{seq:I,kind:[input.kind],...RECORDS[input.kind]},'record');
}
const types={
  hello:{pid:I,runtime:short,origin:N},
  started:{atMs:N},
  batch:{firstSeq:I,lastSeq:I,records:array({},LIMITS.batchRecords)},
  ack:{lastSeq:I},
  finished:{finalSeq:I,endMs:N,dropped:I,omitted:I,details:I,profile:['saved','disabled','failed'],reason:T},
  'request-start':{}, 'cancel-start':{}, start:{durationMs:N,cpu:B}, stop:{reason:T}, rejected:{reason:T}
};
export function validateMessage(input) {
  assert(input && Object.hasOwn(types,input.type),'unknown wire message');
  // Node IPC is not a hostile-process sandbox; the byte limit applies after Node has decoded it.
  assert(Buffer.byteLength(JSON.stringify(input)) <= LIMITS.frameBytes,'IPC frame too large');
  const out=shape(input,{wireVersion:[1],runId:ID,captureId:nullable(ID),generation:I,requestId:nullable(ID),type:[input.type],...types[input.type]},'message');
  assert(out.generation>=1,'invalid generation');
  if(!['hello','request-start','cancel-start','rejected'].includes(out.type))assert(out.captureId!==null,'missing captureId');
  if(['hello','request-start','cancel-start'].includes(out.type))assert(out.captureId===null,'session message cannot name a capture');
  if(['request-start','cancel-start','start','rejected'].includes(out.type))assert(out.requestId!==null,'missing requestId');
  if(out.type==='start')assert(out.durationMs>0 && out.durationMs<=LIMITS.durationMs,'invalid duration');
  if(out.type==='batch') {
    out.records=input.records.map(validateRecord);
    assert(out.records.length>0 && out.firstSeq===out.records[0].seq && out.lastSeq===out.records.at(-1).seq,'batch bounds');
    assert(out.records.every((r,i)=>r.seq>0&&(!i||r.seq>out.records[i-1].seq)),'batch order');
  }
  return out;
}
export function envelope(runId,captureId,generation,type,data={},requestId=null) {return {wireVersion:WIRE_VERSION,runId,captureId,generation,requestId,type,...data};}
