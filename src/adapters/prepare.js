import { parse } from 'acorn';
import { cp, readFile, writeFile, readdir, lstat, readlink } from 'node:fs/promises';
import { dirname, join, relative, isAbsolute, resolve } from 'node:path';
import { assert } from '../report.js';
import { digest, privateDirectory, publish, resolveNewDirectory } from '../files.js';
import { ADAPTER, BUILDS, inspectTarget, MIN_PI_VERSION } from './capabilities.js';

// This is deliberately a hash-locked adapter, not a general JavaScript rewriter.
export function instrument(source) {
  const hash=digest(source),profile=Object.values(BUILDS).find(p=>p.bundleHash===hash);
  assert(profile, `Unsupported bundle hash; only verified Pi >=${MIN_PI_VERSION} builds can be instrumented`);
  const ast = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  const edits = [], counts = {}, text = n => source.slice(n.start, n.end);
  const add = (node, replacement, kind) => { edits.push({ start: node.start, end: node.end, replacement }); counts[kind] = (counts[kind] ?? 0) + 1; };
  const inFunction = (parents, name) => parents.some(p => p.type === 'FunctionDeclaration' && p.id?.name === name);
  let serial = 0;
  function awaited(call, parents, begin, kind) {
    const a = parents.at(-1);
    assert(a.type === 'AwaitExpression' && a.argument === call, `Expected existing await: ${kind}`);
    const statement = parents.findLast(n => ['VariableDeclaration', 'ExpressionStatement', 'ReturnStatement'].includes(n.type));
    assert(statement && parents[parents.indexOf(statement) - 1].type === 'BlockStatement', 'Boundary must be in a block');
    const token = `__piPerfToken${++serial}`, value = `__piPerfValue${serial}`, error = `__piPerfError${serial}`;
    let prefix = '', suffix;
    if (statement.type === 'VariableDeclaration') {
      const i = statement.declarations.findIndex(d => d.start <= a.start && d.end >= a.end);
      assert(i >= 0, 'Awaited declaration missing');
      // Earlier declarators must run before the marker, including event/context construction.
      if (i) prefix = `${statement.kind} ${statement.declarations.slice(0, i).map(text).join(',')};`;
      const rest = source.slice(statement.declarations[i].start, statement.end).replace(/;$/, '');
      const offset = a.start - statement.declarations[i].start;
      suffix = `${statement.kind} ${rest.slice(0, offset)}${value}${rest.slice(offset + a.end - a.start)};`;
    } else {
      const expr = statement.expression ?? statement.argument;
      const expressions = expr.type === 'SequenceExpression' ? expr.expressions : [expr];
      const i = expressions.findIndex(n => n.start <= a.start && n.end >= a.end);
      assert(i >= 0, 'Awaited expression missing');
      if (i) prefix = expressions.slice(0, i).map(text).join(',') + ';';
      const rest = source.slice(expressions[i].start, expr.end), offset = a.start - expressions[i].start;
      suffix = `${statement.type === 'ReturnStatement' ? 'return ' : ''}${rest.slice(0, offset)}${value}${rest.slice(offset + a.end - a.start)};`;
    }
    // No extra await, promise reaction, async wrapper, or changed business-call expression.
    add(statement, `${prefix}let ${value},${token}=${begin};try{${value}=${text(a)}}catch(${error}){__piPerf.end(${token},"error");throw ${error}}__piPerf.end(${token});${suffix}`, kind);
  }
  function sync(call, owner, kind) {
    assert(!call.optional && !call.callee.optional, 'Optional calls need a dedicated adapter');
    const callee = call.callee, receiver = callee.type === 'MemberExpression' ? text(callee.object) : 'void 0';
    const fn = owner === 'toolDef' ? `__piPerf.inherit(${text(callee)},toolDef,"renderer",${JSON.stringify(callee.property.name)})` : text(callee);
    add(call, `__piPerf.call(${fn},${receiver},[${call.arguments.map(text).join(',')}]${owner && owner !== 'toolDef' ? ',' + owner : ''})`, kind);
  }
  function visit(n, parents = []) {
    if (!n?.type) return;
    if (n.type === 'Identifier') assert(!n.name.startsWith('__piPerf'), 'Adapter identifier collision');
    if (n.type === 'CallExpression') {
      const callee = text(n.callee), inAPI = inFunction(parents, 'createExtensionAPI');
      if (callee === 'handler' && parents.at(-1)?.type === 'AwaitExpression' && n.arguments.length === 2 && text(n.arguments[1]) === 'ctx') awaited(n, parents, '__piPerf.beginCall(handler)', 'event-await');
      if (callee === 'factory' && inFunction(parents, 'initializeExtension')) awaited(n, parents, '__piPerf.begin(resolvedPath,"factory","factory")', 'factory-await');
      if (callee === 'loadExtensionModule' && inFunction(parents, 'loadExtension')) awaited(n, parents, '__piPerf.begin(resolvedPath,"import","module import")', 'import-await');
      if (callee === 'command.handler') awaited(n, parents, '__piPerf.beginCall(command.handler)', 'command-await');
      if (callee === 'prepared.tool.execute') awaited(n, parents, '__piPerf.beginCall(prepared.tool)', 'tool-await');
      if (inAPI) {
        const registers = {
          'extension.tools.set': [1, 'tool', '"tool"', '"execute"'],
          'extension.commands.set': [1, null, '"command"', 'name'],
          'extension.shortcuts.set': [1, null, '"shortcut"', 'shortcut'],
          'extension.messageRenderers.set': [1, null, '"renderer"', '"message renderer"'],
          'extension.entryRenderers.set': [1, null, '"renderer"', '"entry renderer"'],
          'extension.toolRenderers.push': [0, null, '"renderer-resolver"', '"tool renderer resolver"'],
        };
        if (registers[callee]) {
          const [index, property, category, name] = registers[callee];
          const arg = property ? n.arguments[index].properties.find(p => p.key.name === 'definition').value : n.arguments[index];
          add(arg, `__piPerf.register(${text(arg)},extension.resolvedPath,${category},${name})`, 'register');
        }
      }
      if (callee === 'wrapToolDefinition' && inFunction(parents, 'wrapRegisteredTool')) add(n, `__piPerf.inherit(${text(n)},registeredTool.definition)`, 'tool-owner');
      if (['this.customRenderer', 'this.renderer', 'callRenderer', 'resultRenderer', 'toolDef.renderCall', 'toolDef.renderResult', 'resolvers[index]'].includes(callee)) {
        // this.renderer is shared by unrelated libraries. Only the custom-entry invocation is in scope.
        if (callee !== 'this.renderer' || text(n.arguments[0]) === 'this.entry') sync(n, callee.startsWith('toolDef.') ? 'toolDef' : null, 'renderer-call');
      }
      if (callee === 'shortcut.handler') {
        const statement = parents.findLast(p => p.type === 'ReturnStatement');
        const reaction = parents.findLast(p => p.type === 'CallExpression' && p.callee.type === 'MemberExpression' && p.callee.property.name === 'catch');
        assert(statement?.argument.type === 'SequenceExpression' && reaction?.arguments.length === 1, 'Shortcut promise path changed');
        const rejected = reaction.arguments[0];
        assert(rejected.type === 'ArrowFunctionExpression' && rejected.body.type === 'BlockStatement', 'Shortcut rejection handler changed');
        const token = `__piPerfToken${++serial}`, value = `__piPerfValue${serial}`, error = `__piPerfError${serial}`;
        // Replace the existing native Promise reaction; do not append another then/finally.
        const observed = `${text(reaction.callee.object)}.then(${value}=>{__piPerf.end(${token});return ${value}},${rejected.params.map(text).join(',')}=>{__piPerf.end(${token},"error");${source.slice(rejected.body.start + 1, rejected.body.end - 1)}})`;
        const result = text(statement), offset = reaction.start - statement.start;
        add(statement, `{let ${token}=__piPerf.beginCall(shortcut);try{${result.slice(0, offset)}${observed}${result.slice(offset + reaction.end - reaction.start)}}catch(${error}){__piPerf.end(${token},"error");throw ${error}}}`, 'shortcut-reaction');
      }
    }
    if (n.type === 'VariableDeclarator' && n.id.name === 'list' && inFunction(parents, 'createExtensionAPI') && text(n.init) === 'extension.handlers.get(event)??[]') add(n.init, `(__piPerf.register(registeredHandler,extension.resolvedPath,"hook",event),${text(n.init)})`, 'register-handler');
    if (n.type === 'ReturnStatement' && parents.some(p => p.type === 'MethodDefinition' && ['getCallRenderer', 'getResultRenderer'].includes(p.key.name))) {
      const name = parents.findLast(p => p.type === 'MethodDefinition').key.name === 'getCallRenderer' ? 'renderCall' : 'renderResult';
      assert(text(n.argument) === `this.toolDefinition?.${name}`, 'Renderer getter changed');
      add(n.argument, `__piPerf.inherit(${text(n.argument)},this.toolDefinition,"renderer",${JSON.stringify(name)})`, 'renderer-owner');
    }
    for (const value of Object.values(n)) {
      if (Array.isArray(value)) for (const child of value) visit(child, [...parents, n]);
      else if (value?.type) visit(value, [...parents, n]);
    }
  }
  visit(ast);
  const expected = { 'event-await': 15, 'factory-await': 1, 'import-await': 1, 'command-await': 1, 'tool-await': 1, register: 6, 'register-handler': 1, 'tool-owner': 1, 'renderer-call': 8, 'shortcut-reaction': 1, 'renderer-owner': 2 };
  assert(JSON.stringify(Object.entries(counts).sort()) === JSON.stringify(Object.entries(expected).sort()), `Adapter coverage changed: ${JSON.stringify(counts)}`);
  edits.sort((a, b) => a.start - b.start);
  for (let i = 1; i < edits.length; i++) assert(edits[i - 1].end <= edits[i].start, 'Overlapping adapter edits');
  let patched = '', at = 0;
  for (const e of edits) { patched += source.slice(at, e.start) + e.replacement; at = e.end; }
  patched += source.slice(at);
  // 保留已生成的 Pi 1.7.0 隔离构建字节；旧标记名不是宿主兼容承诺。
  const facade = 'const __piPerf=globalThis[Symbol.for("pi-perf.probe.v1")]??{begin(){},beginCall(){},end(){},register(v){return v},inherit(v){return v},call(fn,self,args){return Reflect.apply(fn,self,args)},capability(){}};__piPerf.capability("boundaries","hash-locked Pi 1.5.x adapter; shortcut uses one native Promise reaction");\n';
  patched = facade + patched;
  parse(patched, { ecmaVersion: 'latest', sourceType: 'module' });
  assert(digest(patched)===profile.patchedHash, 'Adapter output differs from its pinned diagnostic hash');
  return { source: patched, counts };
}

async function checkTree(root, current = root) {
  for (const name of await readdir(current)) {
    const path = join(current, name), info = await lstat(path);
    if (info.isSymbolicLink()) {
      const target = await readlink(path), rel = relative(root, resolve(dirname(path), target));
      assert(!isAbsolute(target) && rel !== '..' && !rel.startsWith('../'), 'External/absolute dependency symlink refused');
    } else if (info.isDirectory()) await checkTree(root, path);
    else assert(info.isFile(), 'Non-regular dependency refused');
  }
}
export async function prepare(target, out) {
  assert(target.canPrepare && !target.build, `Only verified original Pi >=${MIN_PI_VERSION} builds can be prepared`);
  const profile=BUILDS[target.piVersion];
  assert(profile&&target.bundleFile===profile.bundleFile,'Target build profile mismatch');
  const modules = dirname(dirname(target.root));
  assert(modules.endsWith('/node_modules'), 'Prepare requires an ordinary node_modules installation');
  const outputPath = await resolveNewDirectory(out), rel = relative(modules, outputPath);
  assert(rel === '..' || rel.startsWith('../'), 'Output must be outside the source dependency tree');
  const original = await readFile(join(target.root, profile.bundleFile), 'utf8'), patched = instrument(original);
  await checkTree(modules);
  const output = await privateDirectory(outputPath), destination = join(output, 'node_modules');
  // Copy, never hard-link: the installed Pi and its dependencies remain untouched.
  await cp(modules, destination, { recursive: true, force: false, errorOnExist: true, verbatimSymlinks: true });
  const root = join(destination, relative(modules, target.root)), bundle = join(root, profile.bundleFile);
  assert(digest(await readFile(bundle)) === profile.bundleHash, 'Source changed during copy');
  await writeFile(bundle, patched.source);
  await publish(root, 'pi-perf-build.json', JSON.stringify({ adapter: ADAPTER, piVersion:target.piVersion, bundleFile:profile.bundleFile, originalHash: profile.bundleHash, patchedHash: profile.patchedHash, counts: patched.counts, limitations: ['shortcut requires native Promise.resolve/then/catch semantics; monkey-patched Promise is unsupported', 'no event-bus, markdown transformer, arbitrary callbacks or native/worker interception', 'no input-ready milestone; real TTY/job control not certified', 'inserted marker overhead in the bundle may appear in the core CPU bucket'] }, null, 2));
  return inspectTarget(root);
}
