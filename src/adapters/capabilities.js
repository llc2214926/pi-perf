import { stat, realpath } from 'node:fs/promises';
import { dirname, basename, resolve, join, relative } from 'node:path';
import { digest, parseJSON, readBounded } from '../files.js';
import { assert } from '../report.js';
export const MIN_PI_VERSION = '1.5.0';
export const ADAPTER = 'pi-1.5-bundle.1';
const ENTRY_HASH = 'e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774';
export const BUILDS = Object.freeze({
  '1.5.0': Object.freeze({
    bundleFile: 'dist/bundle/chunks/chunk-44DLKSKE.js',
    runtimeHash: '74a9d5d094ebe3209a1db904f84ec05b59ed0fa202346ec3762ee3162170baa9',
    bundleHash: 'e52d27d064df05fe8ec15f05db07d7c895051597551a0d62b2fe77208d88e942',
    patchedHash: '0fb4582a37c3c27903c884ddc52a3e30d30b954d258139b4673a92a319b20549',
  }),
  '1.5.2': Object.freeze({
    bundleFile: 'dist/bundle/chunks/chunk-VEJDBY3O.js',
    runtimeHash: '8fdd4161be64f4aadb8bec47ae77b56dcbeab288da6e55dcab3e0243e50f80fc',
    bundleHash: 'effbbd5d6247983dc11c7ae5796eb24bda88f9ebf78c707d3f92ca73cbb8b51e',
    patchedHash: 'e164a52dc323b0f66fce9cb2643a64fdfb95050355a5267c7d98c4586fe4011e',
  }),
  '1.6.0': Object.freeze({
    bundleFile: 'dist/bundle/chunks/chunk-KSDI5FD4.js',
    runtimeHash: 'f21d61c909b0398f3b153f68044d7e6125bc9eea73bb26128e16f7b77245667b',
    bundleHash: '5558c943edf1c00ca788788bc6b041d6a70a50ae7e646be2192ad399f1df7e34',
    patchedHash: '1faf3fca956ace9fe517f41e0f25c80cb8666165ec4748f05a672c898124a8ee',
  }),
  '1.6.1': Object.freeze({
    bundleFile: 'dist/bundle/chunks/chunk-ORY5MLDF.js',
    runtimeHash: '0a95531f552d2bed286a8731517bd05b4c3d0c85849b089f21bb7508e09d7c1d',
    bundleHash: '969756eea20f331cfde2aed70ecd1deb4c78df5ac678715180d0ce4a5d65093e',
    patchedHash: '84d1c8043a821e93a203123bc4077fdd2a5336e0ec5f166210d13f8da93e564f',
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
  const version=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(manifest.version);
  const inSupportedRange=!!version&&(Number(version[1])>1||Number(version[1])===1&&Number(version[2])>=5);
  const profile=Object.hasOwn(BUILDS,manifest.version)?BUILDS[manifest.version]:null;
  const entryHash=digest(await read(entry)),runtimeHash=await optionalHash(join(root,'dist/bundle/cli-runtime.js'));
  const bundleFile=profile?.bundleFile??null,bundleHash=bundleFile?await optionalHash(join(root,bundleFile)):null;
  const pinned=!!profile&&bin==='dist/bundle/cli.js'&&entryHash===ENTRY_HASH&&runtimeHash===profile.runtimeHash;
  let build=null;
  try {
    build=parseJSON(await read(join(root,'pi-perf-build.json'),65536),'diagnostic build');
    // A build manifest is evidence, not authority: compare code against our pinned hashes too.
    assert(pinned&&build.adapter===ADAPTER&&build.piVersion===manifest.version&&build.bundleFile===bundleFile&&build.originalHash===profile.bundleHash&&build.patchedHash===profile.patchedHash&&bundleHash===profile.patchedHash,'Unsupported or changed diagnostic build (Pi >=1.5.0 required)');
  }catch(e){if(e.code!=='ENOENT')throw e;}
  const boundariesAvailable=!!build,publicAvailable=pinned&&(bundleHash===profile.bundleHash||boundariesAvailable);
  return {entry,root,piVersion:manifest.version,minimumPiVersion:MIN_PI_VERSION,inSupportedRange,nodeVersion:process.version,platform:`${process.platform}-${process.arch}`,entryHash,runtimeHash,bundleFile,bundleHash,entryKind:build?'isolated-bundle':'bundled-node',adapter:build?ADAPTER:'public',boundariesAvailable,fullAvailable:false,canPrepare:pinned&&bundleHash===profile.bundleHash&&!build,publicAvailable,limitations:[...(!inSupportedRange?['Pi <1.5.0 和预发行版本不再支持']:!publicAvailable?['版本在目标范围内，但此构建未经验证；不会仅凭版本号放行']:[]),'仅固定入口/runtime/主 bundle 哈希；不认证整个依赖树或同进程扩展','静态匹配不等于本次运行的边界接入成功；报告以实际 capability 记录为准','event bus、markdown transformer、自定义 UI 工厂及任意回调未全覆盖','真实按键/首帧就绪未覆盖','CPU 只覆盖主 isolate','真实 TTY / 作业控制与开销准入仍需验收'],build};
}
