import { isMainThread } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';
const raw=process.env.PI_PERF_BOOTSTRAP;
// --import is inherited by workers/forks. Non-target contexts must not import collectors or touch IPC.
if(isMainThread && typeof raw==='string' && raw.length<=8192 && typeof process.send==='function') {
  try {
    const cfg=JSON.parse(raw);
    if(cfg.parentPid===process.ppid && /^[a-f0-9-]{36}$/.test(cfg.runId) && cfg.entry===process.argv[1] && !globalThis[Symbol.for('pi-perf.probe.v1')]) {
      delete process.env.PI_PERF_BOOTSTRAP;
      const origin=performance.now();
      const {createProbe}=await import('./runtime.js');
      globalThis[Symbol.for('pi-perf.probe.v1')]=await createProbe(cfg,origin);
    }
  } catch { /* Diagnostic startup must never replace a Pi error or prevent the original CLI from running. */ }
}
