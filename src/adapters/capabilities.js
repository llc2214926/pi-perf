import { stat, realpath } from 'node:fs/promises';
import { dirname, basename, resolve, join, relative } from 'node:path';
import { digest, parseJSON, readBounded } from '../files.js';
import { assert } from '../report.js';
export const MIN_PI_VERSION = '1.7.0';
// 适配器标识与宿主门槛独立；已生成的 1.7.0 诊断构建保持有效。
export const ADAPTER = 'pi-1.5-bundle.1';
const ENTRY_HASH = 'e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774';
export const BUILDS = Object.freeze({
  '1.7.0': Object.freeze({
    bundleFile: 'dist/bundle/chunks/chunk-Q6QBNASS.js',
    runtimeHash: '9670d388c463a76c2636b7f2ccc275f0f12a71cbf94c11aac5e4268730d76376',
    bundleHash: 'd4a719850db037494812e37ee19f73e61fd141a67d7e7e5149a4bf137a24a00e',
    patchedHash: '30463ac9974f6375cd1a788d6744efbbd5f57b99e21641020c7edf56128a19c1',
  }),
});
const read = (path,max=16777216) => readBounded(dirname(path),basename(path),max);
async function optionalHash(path) {try{return digest(await read(path));}catch(error){if(error.code==='ENOENT')return null;throw error;}}
export async function inspectTarget(path) {
  let entry=await realpath(resolve(path)),root=entry,manifest;
  if((await stat(entry)).isFile())root=dirname(entry);
  for(let depth=0;depth<8;depth++) {
    try {const candidate=parseJSON(await read(join(root,'package.json'),1048576),'package manifest');if(candidate.name==='@earendil-works/pi-coding-agent'){manifest=candidate;break;}} catch(e) {if(e.code!=='ENOENT'&&e.code!=='ENOTDIR')throw e;}
    const next=dirname(root);if(next===root)break;root=next;
  }
  assert(manifest,'Pass the installed Pi package directory or its actual JavaScript bin, not a shell launcher');
  assert(typeof manifest.version==='string'&&manifest.version.length<=80,'Invalid Pi version');
  const bin=typeof manifest.bin==='string'?manifest.bin:manifest.bin?.pi;
  assert(typeof bin==='string'&&!bin.startsWith('/')&&!bin.includes('\\')&&!bin.split('/').includes('..'),'Invalid Pi bin');
  const actual=await realpath(join(root,bin)),rel=relative(root,actual);
  assert(rel!== '..'&&!rel.startsWith('../'),'Pi bin escapes its package');
  if((await stat(entry)).isDirectory())entry=actual;
  assert(entry===actual,'Selected file is not package.json bin.pi; do not substitute the unbundled CLI');
  const [major,minor]=process.versions.node.split('.').map(Number);
  assert(major>22||(major===22&&minor>=19),'Node >=22.19.0 required');
  assert(/\.m?js$/.test(entry),'Native Pi binaries are not supported');
  const version=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(manifest.version);
  const inSupportedRange=!!version&&version[0]===manifest.version&&(Number(version[1])>1||version[1]==="1"&&Number(version[2])>=7);
  const profile=Object.hasOwn(BUILDS,manifest.version)?BUILDS[manifest.version]:null;
  const entryHash=digest(await read(entry)),runtimeHash=await optionalHash(join(root,'dist/bundle/cli-runtime.js'));
  const bundleFile=profile?.bundleFile??null,bundleHash=bundleFile?await optionalHash(join(root,bundleFile)):null;
  const pinned=!!profile&&bin==='dist/bundle/cli.js'&&entryHash===ENTRY_HASH&&runtimeHash===profile.runtimeHash;
  let build=null;
  try {
    build=parseJSON(await read(join(root,'pi-perf-build.json'),65536),'diagnostic build');
    // A build manifest is evidence, not authority: compare code against our pinned hashes too.
    assert(pinned&&build.adapter===ADAPTER&&build.piVersion===manifest.version&&build.bundleFile===bundleFile&&build.originalHash===profile.bundleHash&&build.patchedHash===profile.patchedHash&&bundleHash===profile.patchedHash,`Unsupported or changed diagnostic build (Pi >=${MIN_PI_VERSION} required)`);
  }catch(e){if(e.code!=='ENOENT')throw e;}
  const boundariesAvailable=!!build,publicAvailable=pinned&&(bundleHash===profile.bundleHash||boundariesAvailable);
  return {entry,root,piVersion:manifest.version,minimumPiVersion:MIN_PI_VERSION,inSupportedRange,nodeVersion:process.version,platform:`${process.platform}-${process.arch}`,entryHash,runtimeHash,bundleFile,bundleHash,entryKind:build?'isolated-bundle':'bundled-node',adapter:build?ADAPTER:'public',boundariesAvailable,fullAvailable:false,canPrepare:pinned&&bundleHash===profile.bundleHash&&!build,publicAvailable,limitations:[...(!inSupportedRange?[`仅支持正式版 Pi >=${MIN_PI_VERSION}`]:!publicAvailable?['版本在目标范围内，但此构建未经验证；不会仅凭版本号放行']:[]),'仅固定入口/runtime/主 bundle 哈希；不认证整个依赖树或同进程扩展','静态匹配不等于本次运行的边界接入成功；报告以实际 capability 记录为准','event bus、markdown transformer、自定义 UI 工厂及任意回调未全覆盖','真实按键/首帧就绪未覆盖','CPU 只覆盖主 isolate','真实 TTY / 作业控制与开销准入仍需验收'],build};
}
