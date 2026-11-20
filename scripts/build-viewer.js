import { readFile, writeFile } from 'node:fs/promises';
import { MAX_REPORT_BYTES, validateReport } from '../src/report.js';
const root = new URL('../', import.meta.url);
const file = new URL('viewer/dashboard.html',root);
let html = await readFile(file,'utf8');
function embed(section,script) {
  const start=`<!-- ${section}:start -->`,end=`<!-- ${section}:end -->`;
  const a=html.indexOf(start),b=html.indexOf(end);
  if(a<0||b<a)throw new Error(`Missing viewer build markers: ${section}`);
  html=html.slice(0,a+start.length)+`\n  <script>${script}</script>\n  `+html.slice(b);
}
const modules = await Promise.all(['src/report-v1.js','src/report.js'].map(p=>readFile(new URL(p,root),'utf8')));
const source = modules.join('\n').replace(/^import .*;\s*$/gm,'').replace(/\bexport (?=(?:const|function))/g,'');
if (/<\/script/i.test(source)) throw new Error('Unsafe script boundary in report module');
const demo=JSON.stringify(validateReport(JSON.parse(await readFile(new URL('viewer/example-report.json',root),'utf8'))));
if(Buffer.byteLength(demo)>MAX_REPORT_BYTES)throw new Error('Example report exceeds 1 MiB');
embed('report-code',`const ReportApi=(()=>{\n${source}\nreturn {validateReport,viewReport,MAX_REPORT_BYTES};})();`);
embed('demo-data',`const DEMO=${demo.replaceAll('<','\\u003c')};`);
await writeFile(file,html);
console.log('viewer/dashboard.html: synchronized report validator and example');
