import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const file = new URL('viewer/dashboard.html',root);
let html = await readFile(file,'utf8');
// The imported prototype had an inline v1 validator; both versions now share the product validator.
const legacyStart = html.indexOf('    // 只接受聚合报告');
if (legacyStart !== -1) html = html.slice(0,legacyStart) + html.slice(html.indexOf('    function totals()',legacyStart));
const modules = await Promise.all(['src/report-v1.js','src/report.js'].map(p=>readFile(new URL(p,root),'utf8')));
const source = modules.join('\n').replace(/^import .*;\s*$/gm,'').replace(/\bexport (?=(?:const|function))/g,'');
if (source.includes('</script')) throw new Error('Unsafe script boundary in report module');
const start = '<!-- report-code:start -->', end = '<!-- report-code:end -->';
const a = html.indexOf(start), b = html.indexOf(end);
if (a < 0 || b < a) throw new Error('Missing viewer build markers');
html = html.slice(0,a) + `${start}\n  <script>const ReportApi=(()=>{\n${source}\nreturn {validateReport,viewReport};})();</script>\n  ` + html.slice(b);
await writeFile(file,html);
console.log('viewer/dashboard.html: synchronized shared v1/v2 validator');
