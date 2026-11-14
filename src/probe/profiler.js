import inspector from 'node:inspector';
import { performance } from 'node:perf_hooks';
import { setImmediate } from 'node:timers/promises';
import { join } from 'node:path';
import { link } from 'node:fs/promises';
import { createFile, publish } from '../files.js';
import { LIMITS } from '../protocol.js';
export async function startProfiler(origin,root) {
  if(inspector.url() || /--(?:inspect|cpu-prof|prof)\b/.test(`${process.env.NODE_OPTIONS??''} ${process.execArgv.join(' ')}`))throw new Error('inspector-conflict');
  const session=new inspector.Session();
  const post=(method,params={})=>new Promise((resolve,reject)=>session.post(method,params,(error,result)=>error?reject(error):resolve(result)));
  const requestedStartMs=performance.now()-origin;
  try {session.connect();await post('Profiler.enable');await post('Profiler.setSamplingInterval',{interval:10000});await post('Profiler.start');}
  catch(error){session.disconnect();throw error;}
  const startMs=performance.now()-origin;
  let stopping;
  return {startMs,stop(){return stopping??=(async()=>{
    const requestedStopMs=performance.now()-origin;let response;
    try{response=await post('Profiler.stop');}finally{session.disconnect();}
    const endMs=performance.now()-origin,profile=response.profile;
    if(!profile||profile.nodes.length>200000||profile.samples?.length>200000)throw new Error('profile-size-limit');
    const fd=await createFile(join(root,'cpu.cpuprofile.partial'));let bytes=0;
    async function part(value){bytes+=Buffer.byteLength(value);if(bytes>LIMITS.profileBytes)throw new Error('profile-size-limit');await fd.writeFile(value);}
    try {
      await part('{"nodes":[');
      for(let i=0;i<profile.nodes.length;i++) {
        const n=profile.nodes[i];
        // One record stays bounded, even if a script URL/function name is unusually long.
        if(n.callFrame?.url?.length>8192||n.callFrame?.functionName?.length>4096||n.children?.length>200000)throw new Error('profile-node-limit');
        await part((i?',':'')+JSON.stringify(n));if(i%128===127)await setImmediate();
      }
      await part(`],"startTime":${profile.startTime},"endTime":${profile.endTime}`);
      for(const key of ['samples','timeDeltas']) {
        await part(`,"${key}":[`);const values=profile[key]??[];
        for(let i=0;i<values.length;i+=1024){await part((i?',':'')+values.slice(i,i+1024).join(','));await setImmediate();}
        await part(']');
      }
      await part('}');
    } finally {await fd.close();}
    await link(join(root,'cpu.cpuprofile.partial'),join(root,'cpu.cpuprofile'));
    await publish(root,'profile-meta.json',JSON.stringify({requestedStartMs,startMs,requestedStopMs,endMs,writeEndMs:performance.now()-origin,bytes}));
    return {startMs,endMs};
  })();}};
}
