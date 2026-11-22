#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import { realpath } from 'node:fs/promises';
import { inspectTarget, MIN_PI_VERSION, BUILDS } from './adapters/capabilities.js';
import { assert } from './report.js';
import { cleanText } from './files.js';

export function parseArgs(argv) {
  const [command,...rest]=argv;
  if(!command||['--help','-h','help'].includes(command))return {command:'help'};
  assert(['doctor','record','analyze','prepare'].includes(command),'Use doctor, record, analyze or prepare');
  const split=rest.indexOf('--'),own=split<0?rest:rest.slice(0,split),args=split<0?[]:rest.slice(split+1),options={command,args,cpu:false,experimental:false,durationMs:30000};
  for(let i=0;i<own.length;i++) {
    const flag=own[i];
    if(flag==='--cpu'){options.cpu=true;continue;}if(flag==='--experimental'){options.experimental=true;continue;}
    if(command==='analyze'&&!flag.startsWith('-')&&!options.path){options.path=flag;continue;}
    assert(['--pi','--out','--duration'].includes(flag),`Unknown option: ${cleanText(flag)}`);
    const value=own[++i];assert(typeof value==='string'&&value.length>0,`Missing ${flag} value`);
    if(flag==='--duration'){const match=/^(\d+(?:\.\d+)?)(ms|s)$/.exec(value);assert(match,'Duration must use ms or s');options.durationMs=Number(match[1])*(match[2]==='s'?1000:1);assert(options.durationMs>0&&options.durationMs<=60000,'Duration must be >0 and <=60s');}
    else options[flag.slice(2)]=value;
  }
  assert(command==='analyze'?options.path:options.pi,'Pass an explicit Pi package/bin with --pi (or a raw capture directory to analyze)');
  if(['record','prepare'].includes(command))assert(options.out,'--out must name a new private directory');
  if(command!=='record')assert(!args.length&&!options.cpu,'Pi arguments and --cpu are only for record');
  return options;
}
export function validatePiArgs(args) {
  const forbidden=new Set(['-p','--print','--export','-h','--help','-v','--version','--list-models']);
  const commands=new Set(['install','remove','uninstall','update','list','config','auth','mcp']);
  const values=new Set(['--provider','--model','--api-key','--thinking','--models','--session','--session-id','--session-dir','--fork','-n','--name','-t','--tools','-xt','--exclude-tools','-e','--extension','--skill','--prompt-template','--theme','--use-theme','--system-prompt','--append-system-prompt','--tui-mode']);
  const booleanCore=new Set(['--continue','--resume','--no-session','--no-tools','--no-builtin-tools','--no-extensions','--no-mcp','--no-skills','--no-prompt-templates','--no-themes','--no-context-files','--verbose','--approve','--no-approve','--offline']);
  for(let i=0;i<args.length;i++) {
    const a=args[i];if(a==='--')break;
    assert(!forbidden.has(a.split('=')[0])&&!a.startsWith('--mode='),'record accepts only interactive Pi invocations');
    if(a==='--mode'){assert(args[++i]==='text','JSON/RPC recording is not a TUI equivalent');continue;}
    if(a==='--use-theme'){assert(args[i+1]&&!args[i+1].startsWith('-'),'Missing theme name');i++;continue;}
    if(a==='--tui-mode'){assert(['regular','fullscreen'].includes(args[++i]),'Invalid TUI mode');continue;}
    if(values.has(a)){assert(i+1<args.length,`Missing ${a} value`);i++;continue;}
    assert(!commands.has(a),'Package/auth/config commands cannot be recorded');
    // Pi consumes a value after an unknown long extension flag, but not after its boolean core flags.
    if(a.startsWith('--')&&!a.includes('=')&&!booleanCore.has(a)&&args[i+1]&&!/^[-@]/.test(args[i+1]))i++;
  }
}
async function main(argv) {
  const o=parseArgs(argv);
  if(o.command==='help'){console.log(`pi-perf (experimental, local only)\n\n  doctor --pi <Pi package or actual JS bin>\n  prepare --pi <Pi package or bin> --out <new isolated directory>\n  record --experimental --pi <Pi package or bin> --out <new directory> [--duration 30s] [--cpu] -- <Pi args>\n  analyze <capture directory> [--out <new report directory>]\n\nNo installation, autoload changes, browser launch, upload or tool replay.\nRecord requires terminal stdin/stdout. CPU sampling is opt-in and not compatible with another profiler.\nPi >=${MIN_PI_VERSION} only; verified builds: ${Object.keys(BUILDS).join(', ')}.\nTTY/job-control and overhead release gates remain unverified. See docs/verification.md.\nOpen viewer/dashboard.html manually and import report.json.`);return;}
  if(o.command==='analyze'){const {analyze}=await import('./analyze/aggregate.js');console.log(JSON.stringify(await analyze(o.path,o.out),null,2));return;}
  const target=await inspectTarget(o.pi);
  if(o.command==='doctor'){console.log(JSON.stringify(target,null,2));return;}
  if(o.command==='prepare'){const {prepare}=await import('./adapters/prepare.js');console.log(JSON.stringify(await prepare(target,o.out),null,2));return;}
  assert(target.inSupportedRange,`Pi >=${MIN_PI_VERSION} required; Pi 1.4.x is no longer supported`);
  assert(target.publicAvailable,'This Pi build has not been verified; run doctor and check docs/verification.md');
  assert(o.experimental,'record is experimental: pass --experimental after reviewing docs/verification.md');
  validatePiArgs(o.args);
  assert(process.stdin.isTTY&&process.stdout.isTTY,'record requires a real interactive terminal (not piped input, print or RPC)');
  assert(!process.env.PI_PERF_BOOTSTRAP,'Nested diagnostic bootstrap refused');
  if(o.cpu)assert(!/--(?:inspect|cpu-prof|prof)\b/.test(process.env.NODE_OPTIONS??''),'CPU mode conflicts with NODE_OPTIONS profiler/debug flags');
  const {record}=await import('./controller.js');
  const result=await record({target,out:o.out,durationMs:o.durationMs,cpu:o.cpu,args:o.args});
  console.error(`pi-perf artifacts: ${result.output}`);
  for(const c of result.captures)if(c.errors.length)console.error(`capture ${c.id}: ${c.errors.join(', ')}`);
  const signals={SIGINT:2,SIGTERM:15,SIGHUP:1,SIGKILL:9};process.exitCode=result.code??(128+(signals[result.signal]??1));
}
if(process.argv[1] && fileURLToPath(import.meta.url)===await realpath(process.argv[1]).catch(()=>null))main(process.argv.slice(2)).catch(error=>{console.error(`pi-perf: ${cleanText(error.message,1000)}`);process.exitCode=1;});
