import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { parse } from 'acorn';
async function check(dir) {
  for (const file of await readdir(dir,{withFileTypes:true})) {
    const path = `${dir}/${file.name}`;
    if (file.isDirectory()) await check(path);
    else if (path.endsWith('.js')) {
      const r=spawnSync(process.execPath,['--check',path],{stdio:'inherit'});
      if(r.status!==0)process.exitCode=1;
    }
  }
}
await check('src'); await check('scripts');
const html=await readFile('viewer/dashboard.html','utf8');
for(const [,script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) parse(script,{ecmaVersion:'latest'});
console.log('JavaScript syntax and embedded viewer scripts checked');
