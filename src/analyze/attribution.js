import { fileURLToPath } from 'node:url';
import { normalize, sep } from 'node:path';
import { assert } from '../report.js';
import { redact } from '../files.js';

export function attribute(profile,sources,roots) {
  assert(profile && Array.isArray(profile.nodes) && profile.nodes.length<=200000,'Invalid profile nodes');
  assert(Array.isArray(profile.samples)&&Array.isArray(profile.timeDeltas)&&profile.samples.length===profile.timeDeltas.length&&profile.samples.length<=200000,'Invalid profile samples/deltas');
  assert(Number.isFinite(profile.startTime)&&Number.isFinite(profile.endTime)&&profile.startTime>=0&&profile.endTime>=profile.startTime,'Invalid profile time');
  const nodes=new Map(),parents=new Map();
  for(const n of profile.nodes) {
    assert(Number.isSafeInteger(n.id)&&n.id>0&&!nodes.has(n.id),'Invalid/duplicate profile node');
    assert(n.callFrame&&typeof n.callFrame.url==='string'&&n.callFrame.url.length<=8192&&typeof n.callFrame.functionName==='string'&&n.callFrame.functionName.length<=4096,'Invalid profile frame');
    assert(n.children===undefined||(Array.isArray(n.children)&&n.children.length<=200000),'Invalid profile children');nodes.set(n.id,n);
    for(const id of n.children??[]){assert(Number.isSafeInteger(id)&&!parents.has(id),'Profile is not a tree');parents.set(id,n.id);}
  }
  for(const [child,parent] of parents)assert(nodes.has(child)&&nodes.has(parent),'Dangling profile child');
  assert(nodes.size>0&&nodes.size-parents.size===1,'Profile needs exactly one root');
  // Iterative colour walk; do not recurse into untrusted trees.
  const done=new Set();for(const id of nodes.keys()){let cursor=id;const chain=new Set();while(cursor!==undefined&&!done.has(cursor)){assert(!chain.has(cursor),'Profile tree cycle');chain.add(cursor);cursor=parents.get(cursor);}for(const k of chain)done.add(k);}
  const buckets=new Map(['idle','gc','probe','core','unattributed'].map(kind=>[kind,{kind,sourceId:null,samples:0,weightMs:0}]));
  const extensions=sources.filter(s=>s.kind==='extension'),owners=new Map();
  for(const s of extensions){buckets.set(`extension:${s.id}`,{kind:'extension',sourceId:s.id,samples:0,weightMs:0});owners.set(s.location,owners.has(s.location)?null:`extension:${s.id}`);}
  function classify(frame) {
    if(frame.functionName==='(idle)')return 'idle';if(frame.functionName==='(garbage collector)')return 'gc';
    let path=frame.url;try{if(path.startsWith('file://'))path=fileURLToPath(path);}catch{return 'unattributed';}
    if(!path.startsWith('/'))return 'unattributed';path=normalize(path);
    if(path===roots.probe||path.startsWith(roots.probe+sep))return 'probe';
    if(owners.has(path))return owners.get(path)??'unattributed';
    // A sibling file is not proof of ownership; shared dependencies and unmapped helpers stay unknown.
    if(path.startsWith(roots.pi+sep))return 'core';return 'unattributed';
  }
  let totalWeightMs=0,anomalyCount=0;const weights=new Map();
  profile.samples.forEach((id,i)=>{
    const n=nodes.get(id),delta=profile.timeDeltas[i];assert(n&&Number.isFinite(delta)&&delta>=0&&delta<=1e12,'Invalid sample/delta');
    const ms=delta/1000,key=classify(n.callFrame),bucket=buckets.get(key);bucket.samples++;bucket.weightMs+=ms;totalWeightMs+=ms;if(delta>100000)anomalyCount++;
    weights.set(id,(weights.get(id)??0)+ms);
  });
  const redactions=[[roots.project,'<project>'],[roots.home,'<home>'],[roots.pi,'<pi>'],[roots.probe,'<probe>']];
  const hotspots=[...weights].sort((a,b)=>b[1]-a[1]).slice(0,30).map(([id,sampleMs])=>{const frame=nodes.get(id).callFrame,key=classify(frame);return {name:redact(frame.functionName,redactions).slice(0,240),location:redact(frame.url,redactions),sourceId:key.startsWith('extension:')?key.slice(10):null,sampleMs};});
  return {windowId:'cpu',sampleCount:profile.samples.length,totalWeightMs,startUs:profile.startTime,endUs:profile.endTime,anomalyCount,buckets:[...buckets.values()],hotspots};
}
