import { constants } from 'node:fs';
import { open, mkdir, lstat, realpath, link } from 'node:fs/promises';
import { resolve, dirname, basename, join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { assert } from './report.js';
export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export async function resolveNewDirectory(path) {
  const absolute=resolve(path);
  return join(await realpath(dirname(absolute)),basename(absolute));
}
export async function privateDirectory(path) {
  const target=await resolveNewDirectory(path);
  await mkdir(target,{mode:0o700});
  return target;
}
export async function directory(path) {
  assert((await lstat(path)).isDirectory(),'Expected an ordinary directory, not a symlink');
  return realpath(path);
}
export async function createFile(path) {
  return open(path,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL|constants.O_NOFOLLOW,0o600);
}
export async function readBounded(root,name,maxBytes) {
  assert(/^[a-zA-Z0-9._-]+$/.test(name) && name!=='.' && name!=='..','Invalid artifact name');
  const fd=await open(join(root,name),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const before=await fd.stat(); assert(before.isFile() && before.size<=maxBytes,'Artifact type/size limit');
    const buffer=Buffer.alloc(before.size+1);let total=0;
    while(total<buffer.length){const {bytesRead}=await fd.read(buffer,total,buffer.length-total,null);if(!bytesRead)break;total+=bytesRead;}
    const after=await fd.stat();assert(total===before.size && after.size===before.size && after.mtimeMs===before.mtimeMs,'Artifact changed during read');
    return buffer.subarray(0,total);
  } finally {await fd.close();}
}
export function parseJSON(bytes,label='JSON') {try{return JSON.parse(bytes.toString('utf8'));}catch{throw new Error(`Invalid ${label}`);}}
export async function publish(root,name,bytes) {
  const path=join(root,name+'.partial'),fd=await createFile(path);
  try{await fd.writeFile(bytes);await fd.sync();}finally{await fd.close();}
  // link is atomic and cannot replace an existing report. Keep the staging link; never auto-delete artifacts.
  await link(path,join(root,name));
  return {bytes:Buffer.byteLength(bytes),sha256:digest(bytes)};
}
export function cleanText(value,max=240) {return typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f]/g,' ').slice(0,max):'unknown';}
export function redact(value,roots) {
  let text=cleanText(value,1000);
  if(text.startsWith('file:')){try{text=cleanText(fileURLToPath(text),1000);}catch{return '<invalid-file-url>';}}
  for(const [root,label] of roots.filter(([p])=>p).sort((a,b)=>b[0].length-a[0].length))text=text.split(root).join(label);
  // External mounts and HOME overrides must not leak otherwise-unmapped absolute paths.
  if(text.startsWith('/'))text='<external>/'+basename(text);
  return text.slice(0,480);
}
