// Legacy prototype format; intentionally retained for existing reports.
    export function validateV1(input){
      const fail=message=>{throw new Error(message);};
      const object=(x,path)=>{if(!x||typeof x!=='object'||Array.isArray(x))fail(`${path} 必须是对象`);return x;};
      const text=(x,path,max=1000)=>{if(typeof x!=='string'||x.length>max)fail(`${path} 必须是不超过 ${max} 字符的文本`);return x;};
      const number=(x,path,nullable=false)=>{if(nullable&&x===null)return null;if(typeof x!=='number'||!Number.isFinite(x)||x<0||x>1e12)fail(`${path} 必须是有限的非负数${nullable?'或 null':''}`);return x;};
      const integer=(x,path)=>{number(x,path);if(!Number.isSafeInteger(x))fail(`${path} 必须是整数`);return x;};
      const choice=(x,values,path)=>{if(!values.includes(x))fail(`${path} 的值不受支持`);return x;};
      const id=(x,path)=>{text(x,path,80);if(!/^[a-zA-Z0-9._:-]+$/.test(x))fail(`${path} 只能包含字母、数字、点、横线、下划线或冒号`);return x;};
      const list=(x,path,max)=>{if(!Array.isArray(x)||x.length>max)fail(`${path} 必须是数组，且不超过 ${max} 项`);return x;};
      const unique=(rows,path)=>{if(new Set(rows.map(x=>x.id)).size!==rows.length)fail(`${path} 含重复 id`);};
      object(input,'报告');if(input.schemaVersion!==1)fail('只支持 schemaVersion: 1，请导入配套 example-report.json 格式的聚合报告');
      if(typeof input.demo!=='boolean')fail('demo 必须明确为 true 或 false');
      const s=object(input.session,'session');
      const session={id:id(s.id,'session.id'),title:text(s.title,'session.title',160),recordedAt:text(s.recordedAt,'session.recordedAt',80),durationMs:number(s.durationMs,'session.durationMs'),piVersion:text(s.piVersion,'session.piVersion',80),runtime:text(s.runtime,'session.runtime',120),platform:text(s.platform,'session.platform',160),startupBoundary:text(s.startupBoundary,'session.startupBoundary')};
      if(!session.durationMs||!Number.isFinite(Date.parse(session.recordedAt)))fail('session.durationMs 必须大于 0，recordedAt 必须是有效日期');
      const m=object(input.metrics,'metrics'),metrics={};
      for(const key of ['startupMs','loopP50Ms','loopP95Ms','loopP99Ms','loopMaxMs','loopSamples','loopResolutionMs','cpuAveragePercent','coreCpuSampleMs','gcCpuSampleMs','unattributedCpuSampleMs','rssStartMb','rssEndMb','gcCount','gcPauseMs'])metrics[key]=number(m[key],`metrics.${key}`,true);
      for(const key of ['loopSamples','gcCount'])if(metrics[key]!==null)integer(metrics[key],`metrics.${key}`);
      const percentiles=['loopP50Ms','loopP95Ms','loopP99Ms','loopMaxMs'].map(k=>metrics[k]).filter(v=>v!==null);
      if(percentiles.some((v,i)=>i&&v<percentiles[i-1]))fail('事件循环分位数必须满足 P50 ≤ P95 ≤ P99 ≤ 最大值');
      if(metrics.startupMs!==null&&metrics.startupMs>session.durationMs)fail('启动区间不能超过本次采集时长');
      const extensions=list(input.extensions,'extensions',200).map((raw,i)=>{
        const x=object(raw,`extensions[${i}]`),path=`extensions[${i}]`,out={id:id(x.id,`${path}.id`)};
        for(const key of ['name','version','purpose','source','note'])out[key]=text(x[key],`${path}.${key}`,key==='note'?1000:480);
        for(const key of ['startupMs','cpuSampleMs','wallTotalMs','p95Ms','maxMs'])out[key]=number(x[key],`${path}.${key}`,true);
        out.calls=integer(x.calls,`${path}.calls`);out.signal=choice(x.signal,['attention','frequent','waiting','neutral'],`${path}.signal`);out.evidence=choice(x.evidence,['timed','sampled','correlated','unknown'],`${path}.evidence`);
        if(out.p95Ms!==null&&out.maxMs!==null&&out.p95Ms>out.maxMs)fail(`${path} 的 P95 不能超过最大值`);
        out.hotspots=list(x.hotspots,`${path}.hotspots`,30).map((h,j)=>{object(h,`${path}.hotspots[${j}]`);return {name:text(h.name,'hotspot.name',240),location:text(h.location,'hotspot.location',480),sampleMs:number(h.sampleMs,'hotspot.sampleMs')};});
        if(out.cpuSampleMs!==null&&out.hotspots.reduce((sum,h)=>sum+h.sampleMs,0)>out.cpuSampleMs+.01)fail(`${path} 热点合计不能超过该扩展的 CPU 样本时间`);
        return out;
      });unique(extensions,'extensions');
      const extensionIds=new Set(extensions.map(x=>x.id));
      const spans=(items,path,categories,limit,max)=>{const rows=list(items,path,max).map((raw,i)=>{const x=object(raw,`${path}[${i}]`);const row={id:id(x.id,`${path}.id`),name:text(x.name,`${path}.name`,240),startMs:number(x.startMs,`${path}.startMs`),durationMs:number(x.durationMs,`${path}.durationMs`),category:choice(x.category,categories,`${path}.category`),extensionId:x.extensionId===null?null:id(x.extensionId,`${path}.extensionId`),evidence:choice(x.evidence,['timed','sampled','correlated','unknown'],`${path}.evidence`),note:text(x.note,`${path}.note`)};if(row.extensionId&&!extensionIds.has(row.extensionId))fail(`${path} 引用了不存在的扩展 ${row.extensionId}`);if(row.startMs+row.durationMs>limit+.01)fail(`${path}[${i}] 超出了观测区间`);if(path==='operations')row.outcome=choice(x.outcome,['ok','error','cancelled','incomplete'],`${path}.outcome`);return row;});unique(rows,path);return rows;};
      const startup=spans(input.startup,'startup',['core','extension'],metrics.startupMs??session.durationMs,60);
      const operations=spans(input.operations,'operations',['hook','tool','model','gc'],session.durationMs,500);
      const series=list(input.series,'series',240).map((raw,i)=>{const x=object(raw,`series[${i}]`);return {atMs:number(x.atMs,'series.atMs'),delayMs:number(x.delayMs,'series.delayMs',true),cpuPercent:number(x.cpuPercent,'series.cpuPercent',true),rssMb:number(x.rssMb,'series.rssMb',true)};});
      if(series.some((x,i)=>x.atMs>session.durationMs||(i>0&&x.atMs<=series[i-1].atMs)))fail('series 时间必须严格递增且不超过采集时长');
      const c=object(input.capture,'capture');
      const capture={sampleIntervalUs:number(c.sampleIntervalUs,'capture.sampleIntervalUs',true),droppedEvents:integer(c.droppedEvents,'capture.droppedEvents'),overheadStatus:choice(c.overheadStatus,['not-measured'],'capture.overheadStatus'),coverage:list(c.coverage,'capture.coverage',20).map(x=>{object(x,'coverage item');return {name:text(x.name,'coverage.name',100),status:choice(x.status,['covered','partial','unavailable','excluded'],'coverage.status'),note:text(x.note,'coverage.note')};})};
      const findings=list(input.findings,'findings',20).map(x=>{object(x,'finding');return {id:id(x.id,'finding.id'),level:choice(x.level,['attention','info'],'finding.level'),title:text(x.title,'finding.title',180),body:text(x.body,'finding.body'),evidence:choice(x.evidence,['timed','sampled','correlated','unknown'],'finding.evidence'),target:choice(x.target,['overview','startup','extensions','timeline','quality'],'finding.target'),action:text(x.action,'finding.action',80)};});unique(findings,'findings');
      return {schemaVersion:1,demo:input.demo,session,metrics,capture,extensions,startup,series,operations,findings};
    }
