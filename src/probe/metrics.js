import { monitorEventLoopDelay, PerformanceObserver, performance } from 'node:perf_hooks';
export function startMetrics(origin,append) {
  const startMs=performance.now()-origin,cpuStart=process.cpuUsage(),rssStartMb=process.memoryUsage.rss()/1e6;
  let previous=startMs,previousCpu=cpuStart,gcCount=0,gcObservedMs=0,closed=false;
  const loop=monitorEventLoopDelay({resolution:20});loop.enable();
  // Node 24 ELDHistogram cannot be added to RecordableHistogram. Keep one unreset whole-window histogram.
  const consume=(entries,cutoff=Infinity)=>{for(const e of entries)if(e.startTime>=origin+startMs&&e.startTime<=cutoff){gcCount++;gcObservedMs+=Math.min(e.duration,cutoff-e.startTime);}};
  const observer=new PerformanceObserver(list=>consume(list.getEntries()));observer.observe({entryTypes:['gc']});
  const sample=endMs=>{
    const cpu=process.cpuUsage(),elapsed=endMs-previous;
    const row={kind:'series',startMs:previous,endMs,delayMs:null,cpuPercent:elapsed>0?((cpu.user-previousCpu.user)+(cpu.system-previousCpu.system))/(elapsed*10):null,rssMb:process.memoryUsage.rss()/1e6,gap:elapsed>5000};
    append(row);previous=endMs;previousCpu=cpu;
  };
  const timer=setInterval(()=>{try{sample(performance.now()-origin);}catch{append({kind:'quality',code:'metrics-error',reason:'Resource sample failed',atMs:performance.now()-origin});}},1000);timer.unref();
  return {startMs,stop(endMs){
    if(closed)return;closed=true;clearInterval(timer);sample(endMs);consume(observer.takeRecords(),origin+endMs);observer.disconnect();loop.disable();
    const used=process.cpuUsage(cpuStart),elapsed=endMs-startMs;
    append({kind:'metrics',startMs,endMs,loopP50Ms:loop.count?loop.percentile(50)/1e6:null,loopP95Ms:loop.count?loop.percentile(95)/1e6:null,loopP99Ms:loop.count?loop.percentile(99)/1e6:null,loopMaxMs:loop.count?loop.max/1e6:null,loopSamples:loop.count,loopResolutionMs:20,cpuAveragePercent:elapsed>0?(used.user+used.system)/(elapsed*10):null,rssStartMb,rssEndMb:process.memoryUsage.rss()/1e6,gcCount,gcObservedMs});
  }};
}
