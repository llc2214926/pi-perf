import { validateV1 } from './report-v1.js';

export const MAX_REPORT_BYTES = 1024 * 1024;
export const METRICS = ['startupMs', 'loopP50Ms', 'loopP95Ms', 'loopP99Ms', 'loopMaxMs', 'loopSamples', 'loopResolutionMs', 'cpuAveragePercent', 'rssStartMb', 'rssEndMb', 'gcCount', 'gcObservedMs', 'controllerCpuMs', 'controllerRssPeakMb'];
export const EXT_METRICS = ['startupMs', 'cpuSampleMs', 'calls', 'completed', 'truncated', 'wallTotalMs', 'p95Ms', 'maxMs'];
const status = ['valid', 'partial', 'unavailable'];
const text = max => ({ text: max });
const nullable = value => ({ nullable: value });
const array = (value, max) => ({ array: value, max });
const N = 'number', I = 'integer', ID = 'id', B = 'boolean', T = text(1000);
const metricShape = Object.fromEntries(METRICS.map(k => [k, nullable(['loopSamples','gcCount'].includes(k) ? I : N)]));
const extensionShape = { sourceId: ID, ...Object.fromEntries(EXT_METRICS.map(k => [k, nullable(['calls','completed','truncated'].includes(k) ? I : N)])) };
const windowShape = { id: ID, startMs: N, endMs: N };
const summaryShape = { runs: I, startupMedianMs: N, responseP95Ms: N, cpuMs: N, rssPeakMb: N, stopMaxMs: N };
export const REPORT_SHAPE = {
  schemaVersion: [2], reportId: ID, demo: B, generatedAt: 'date',
  session: { runId: ID, captureId: ID, generation: I, piVersion: nullable(text(80)), runtime: text(120), platform: text(160), adapter: text(80), entryKind: ['bundled-node','isolated-bundle','node'], entryHash: text(64) },
  capture: { requestedDurationMs: N, startMs: N, endMs: N, complete: B, droppedEvents: nullable(I), sampleIntervalUs: nullable(N),
    capabilities: array({ id: ID, status, method: T, reason: T, startMs: nullable(N), endMs: nullable(N) }, 32),
    gaps: array({ startMs: N, endMs: N, reason: T }, 128) },
  clock: { origin: ['preload'], profilerAlignment: ['separate-window'], externalOffsetMs: nullable('signed'), externalErrorMs: nullable(N), externalStartToHelloMs: nullable(N) },
  windows: array(windowShape, 16),
  sources: array({ id: ID, kind: ['extension','tool','core','probe'], name: text(240), location: text(480), generation: I, method: T, status }, 1024),
  quality: array({ id: ID, fieldPath: text(160), status, method: T, windowId: nullable(ID), reason: T }, 10000),
  metrics: metricShape, extensions: array(extensionShape, 1024),
  spans: array({ id: ID, parentId: nullable(ID), parentMissingReason: T, sourceId: nullable(ID), windowId: ID, name: text(240), category: ['import','factory','hook','command','shortcut','renderer','tool','model','gc','core','mark'], startMs: N, endMs: N, startKnown: B, endKnown: B, outcome: ['ok','error','cancelled','unknown'], executeWallMs: nullable(N), method: T }, 500),
  series: array({ startMs: N, endMs: N, delayMs: nullable(N), cpuPercent: nullable(N), rssMb: nullable(N), gap: B }, 240),
  cpu: nullable({ windowId: ID, sampleCount: I, totalWeightMs: N, startUs: 'timestamp', endUs: 'timestamp', anomalyCount: I, buckets: array({ kind: ['idle','gc','probe','core','extension','unattributed'], sourceId: nullable(ID), samples: I, weightMs: N }, 1030), hotspots: array({name:text(240),location:text(480),sourceId:nullable(ID),sampleMs:N},30) }),
  findings: array({ id: ID, summary: text(180), evidence: ['timed','sampled','correlated','unknown'], sourceIds: array(ID, 16), spanIds: array(ID, 16), metricPaths: array(text(160), 16), limitations: T, nextStep: T }, 20),
  overhead: { status: ['not-measured','measured','inconclusive'], scenario: T, baseline: nullable(summaryShape), light: nullable(summaryShape), cpu: nullable(summaryShape), reason: T },
  retention: { originalDetails: nullable(I), retainedDetails: I, omittedDetails: I, strategy: T, rawProfileAvailable: B }
};
export function assert(condition, message) { if (!condition) throw new Error(message); }
// Reconstruct whitelisted fields; never treat input keys as writable object paths.
export function shape(value, spec, path = 'report') {
  if (Array.isArray(spec)) { assert(spec.includes(value), `${path}: unsupported value`); return value; }
  if (typeof spec === 'object') {
    if ('nullable' in spec) return value === null ? null : shape(value, spec.nullable, path);
    if ('text' in spec) { assert(typeof value === 'string' && value.length <= spec.text, `${path}: invalid text`); return value; }
    if ('array' in spec) { assert(Array.isArray(value) && value.length <= spec.max, `${path}: array limit ${spec.max}`); return value.map((v,i) => shape(v,spec.array,`${path}[${i}]`)); }
    assert(value !== null && typeof value === 'object' && !Array.isArray(value), `${path}: expected object`);
    return Object.fromEntries(Object.entries(spec).map(([k,s]) => [k,shape(value[k],s,`${path}.${k}`)]));
  }
  if (spec === B) assert(typeof value === 'boolean', `${path}: expected boolean`);
  else if (spec === ID) assert(typeof value === 'string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(value), `${path}: invalid ID`);
  else if (spec === 'date') assert(typeof value === 'string' && value.length <= 80 && Number.isFinite(Date.parse(value)), `${path}: invalid date`);
  else { assert(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= (spec==='timestamp'?Number.MAX_SAFE_INTEGER:1e12) && (spec === 'signed' || value >= 0), `${path}: invalid number`); if (spec === I) assert(Number.isSafeInteger(value), `${path}: expected integer`); }
  return value;
}
function indexed(rows, key = 'id') { const map = new Map(rows.map(x => [x[key],x])); assert(map.size === rows.length, `duplicate ${key}`); return map; }
function ordered(values, label) { const known = values.filter(x => x !== null); assert(known.every((x,i) => !i || x >= known[i-1]), `${label}: unordered quantiles`); }
export function validateReport(input) {
  if (input?.schemaVersion === 1) return validateV1(input);
  const r = shape(input, REPORT_SHAPE);
  const c = r.capture, m = r.metrics;
  assert(c.requestedDurationMs > 0 && c.requestedDurationMs <= 60000, 'capture duration must be 1..60000ms');
  assert(c.endMs >= c.startMs, 'capture: reversed bounds');
  assert(!c.complete || (c.droppedEvents === 0 && c.gaps.length === 0), 'complete capture cannot have unknown/lost records');
  assert(r.session.generation >= 1, 'generation must be positive');
  const sources = indexed(r.sources), windows = indexed(r.windows), spans = indexed(r.spans), qualities = indexed(r.quality);
  indexed(r.extensions,'sourceId'); indexed(r.findings); indexed(c.capabilities);
  const inside = (a,b,label) => assert(a >= c.startMs && b >= a && b <= c.endMs + .01, `${label}: outside capture`);
  for (const w of windows.values()) assert(w.startMs <= w.endMs, 'window: reversed bounds');
  assert(windows.has('capture') && windows.get('capture').startMs === c.startMs && windows.get('capture').endMs === c.endMs, 'capture window mismatch');
  for (const g of c.gaps) inside(g.startMs,g.endMs,'gap');
  for (const s of sources.values()) assert(s.generation === r.session.generation, 'source generation mismatch');
  for (const x of c.capabilities) {
    assert((x.startMs === null) === (x.endMs === null), 'capability bounds must be paired');
    if (x.startMs !== null) assert(x.startMs <= x.endMs, 'capability bounds reversed');
    if (x.status !== 'valid') assert(x.reason.length > 0, 'capability needs reason');
  }
  const fields = new Set([...METRICS.map(k => `metrics.${k}`), 'cpu', 'series', 'spans']);
  for (const x of r.extensions) for (const k of EXT_METRICS) fields.add(`extensions:${x.sourceId}:${k}`);
  const qualityByField = new Map();
  for (const q of qualities.values()) {
    assert(fields.has(q.fieldPath), `quality: unknown field ${q.fieldPath}`);
    assert(!qualityByField.has(q.fieldPath), 'duplicate quality field'); qualityByField.set(q.fieldPath,q);
    assert(q.windowId === null || windows.has(q.windowId), 'quality: dangling window');
    assert(q.status === 'valid' || q.reason.length > 0, 'quality needs reason');
  }
  const measured = (field,value) => {
    const q = qualityByField.get(field); assert(q, `missing quality: ${field}`);
    if (value === null) assert(q.status !== 'valid' && q.reason.length > 0, `${field}: null needs a reason`);
    else assert(q.status !== 'unavailable' && q.windowId !== null, `${field}: measured value needs a window`);
  };
  for (const k of METRICS) measured(`metrics.${k}`,m[k]);
  measured('cpu',r.cpu); measured('series',r.series); measured('spans',r.spans);
  ordered([m.loopP50Ms,m.loopP95Ms,m.loopP99Ms,m.loopMaxMs],'loop');
  if (m.loopSamples === null || m.loopSamples === 0) assert([m.loopP50Ms,m.loopP95Ms,m.loopP99Ms,m.loopMaxMs].every(v=>v===null), 'no loop samples: quantiles must be null');
  if (m.startupMs !== null) assert(m.startupMs <= c.endMs - c.startMs + .01, 'startup exceeds capture');
  for (const x of r.extensions) {
    assert(sources.get(x.sourceId)?.kind === 'extension', 'extension: dangling source');
    for (const k of EXT_METRICS) measured(`extensions:${x.sourceId}:${k}`,x[k]);
    ordered([x.p95Ms,x.maxMs],'callback');
    if (x.calls !== null && x.completed !== null && x.truncated !== null) assert(x.calls === x.completed + x.truncated, 'callback counts disagree');
    if (x.completed === 0 || x.completed === null) assert(x.p95Ms === null && x.maxMs === null, 'no complete callbacks: quantiles must be null');
  }
  for (const s of spans.values()) {
    const w = windows.get(s.windowId); assert(w, 'span: dangling window');
    inside(s.startMs,s.endMs,'span'); assert(s.startMs >= w.startMs && s.endMs <= w.endMs + .01, 'span outside its window');
    assert(s.sourceId === null || sources.has(s.sourceId), 'span: dangling source');
    assert(s.endKnown || s.outcome === 'unknown', 'unfinished span must have unknown outcome');
    assert(s.parentId === null || spans.has(s.parentId), 'span: dangling parent');
    let p = s; const seen = new Set();
    while (p) { assert(!seen.has(p.id), 'span parent cycle'); seen.add(p.id); p = spans.get(p.parentId); }
  }
  r.series.forEach((s,i) => { inside(s.startMs,s.endMs,'series'); assert(!i || s.startMs >= r.series[i-1].endMs, 'series overlap/out of order'); });
  if (r.cpu) {
    const p = r.cpu; assert(windows.has(p.windowId) && p.endUs >= p.startUs, 'cpu window invalid');
    const keys = new Set(); let samples = 0, weight = 0;
    for (const b of p.buckets) {
      const key = `${b.kind}:${b.sourceId}`; assert(!keys.has(key), 'duplicate CPU bucket'); keys.add(key);
      assert(b.kind === 'extension' ? sources.get(b.sourceId)?.kind === 'extension' : b.sourceId === null, 'invalid CPU source');
      samples += b.samples; weight += b.weightMs;
    }
    for (const h of p.hotspots) assert((h.sourceId===null || sources.get(h.sourceId)?.kind==='extension') && h.sampleMs<=p.totalWeightMs+.01,'invalid CPU hotspot');
    assert(p.hotspots.reduce((sum,h)=>sum+h.sampleMs,0)<=p.totalWeightMs+.01,'hotspot weights exceed CPU total');
    assert(samples === p.sampleCount && Math.abs(weight-p.totalWeightMs) <= .01, 'CPU bucket conservation failed');
    for (const kind of ['idle','gc','probe','core','unattributed']) assert(keys.has(`${kind}:null`), `missing CPU bucket ${kind}`);
    for (const x of r.extensions) if (x.cpuSampleMs !== null) assert(Math.abs(x.cpuSampleMs - (p.buckets.find(b=>b.sourceId===x.sourceId)?.weightMs ?? 0)) <= .01, 'extension CPU mismatch');
  }
  for (const f of r.findings) {
    assert(f.sourceIds.every(id=>sources.has(id)) && f.spanIds.every(id=>spans.has(id)) && f.metricPaths.every(p=>fields.has(p)), 'finding: dangling reference');
    if (f.evidence === 'sampled') assert(r.cpu?.sampleCount > 0, 'sampled finding without samples');
    if (f.evidence === 'timed') assert(f.spanIds.length > 0 || f.metricPaths.some(p=>qualityByField.get(p)?.status !== 'unavailable'), 'timed finding without evidence');
  }
  assert(r.retention.retainedDetails === r.spans.length, 'retention count mismatch');
  if (r.retention.originalDetails !== null) assert(r.retention.originalDetails >= r.retention.retainedDetails + r.retention.omittedDetails, 'retention totals disagree');
  if (r.overhead.status === 'measured') assert(['baseline','light','cpu'].every(k=>r.overhead[k]?.runs >= 20), 'measured overhead requires 20 runs per mode');
  return r;
}
export function parseReport(json) {
  assert(new TextEncoder().encode(json).length <= MAX_REPORT_BYTES, 'report exceeds 1 MiB');
  let input;
  try { input = JSON.parse(json); }
  catch { throw new Error('Invalid report JSON'); }
  return validateReport(input);
}

// Rendering projection only. Exports retain the original validated v2, including all quality metadata.
export function viewReport(r) {
  if (r.schemaVersion === 1) return r;
  const offset = r.capture.startMs;
  const sources = new Map(r.sources.map(s=>[s.id,s])), bucket = kind => r.cpu ? r.cpu.buckets.filter(b=>b.kind===kind).reduce((s,b)=>s+b.weightMs,0) : null;
  const extensions = r.extensions.map(x=>({ ...x,id:x.sourceId,name:sources.get(x.sourceId).name,source:sources.get(x.sourceId).location,version:'unknown',purpose:'实测来源',signal:'neutral',evidence:x.cpuSampleMs!==null?'sampled':x.calls!==null?'timed':'unknown',note:r.quality.filter(q=>q.fieldPath.startsWith(`extensions:${x.sourceId}:`)).map(q=>`${q.fieldPath.split(':').at(-1)}: ${q.status} · ${q.method} · ${q.reason}`).join('\n'),hotspots:r.cpu?.hotspots.filter(h=>h.sourceId===x.sourceId)??[] }));
  const span = s => ({ ...s,startMs:s.startMs-offset,endMs:s.endMs-offset,durationMs:s.endMs-s.startMs,extensionId:extensions.some(x=>x.id===s.sourceId)?s.sourceId:null,category:['import','factory'].includes(s.category)?'extension':['command','shortcut','renderer','mark','core'].includes(s.category)?'hook':s.category,evidence:'timed',note:`${s.method}；${s.startKnown?'起点已知':'起点截断'} / ${s.endKnown?'终点已知':'终点截断'}；parent=${s.parentId??'无'} ${s.parentMissingReason}；execute=${s.executeWallMs??'未采集'} ms`,outcome:s.endKnown?s.outcome:'incomplete' });
  return { schemaVersion:2,demo:r.demo,session:{id:r.reportId,title:'pi 性能录制',recordedAt:r.generatedAt,durationMs:r.capture.endMs-offset,piVersion:r.session.piVersion??'unknown',runtime:r.session.runtime,platform:r.session.platform,startupBoundary:'预载后的已测导入/初始化；不包含 Node 早期启动，不代表真实输入就绪'},
    metrics:{...r.metrics,coreCpuSampleMs:bucket('core'),gcCpuSampleMs:bucket('gc'),probeCpuSampleMs:bucket('probe'),unattributedCpuSampleMs:bucket('unattributed'),gcPauseMs:r.metrics.gcObservedMs},
    capture:{...r.capture,overheadStatus:r.overhead.status,coverage:r.capture.capabilities.map(c=>({name:c.id,status:c.status==='valid'?'covered':c.status,note:`${c.method} · ${c.reason}`}))},
    extensions,startup:r.spans.filter(s=>['import','factory'].includes(s.category)).map(span),operations:r.spans.filter(s=>!['import','factory'].includes(s.category)).map(span),
    series:r.series.map(s=>({...s,startMs:s.startMs-offset,endMs:s.endMs-offset,atMs:s.endMs-offset})),findings:r.findings.map(f=>({...f,title:f.summary,body:`${f.limitations} ${f.nextStep}`,level:'info',target:'quality',action:'检查证据与质量'})) };
}
