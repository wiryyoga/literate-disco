'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { CommandHistory, runPython } = require('../command-history');
const { copyApp, rm } = require('../test/helpers');
let agent, dir;
before(() => { dir = copyApp(); agent = require(dir + '/agent'); });
after(() => { if (dir) rm(dir); });
const begin = (h, command) => h.begin({ source: 'cloud', cid: 'c', args: { command }, round: 1 });
const call = (h, run, round = 1, args = { command: 'private', cwd: '/private' }) =>
  agent.call('u1', () => {}, 'computer_run', args, 'all', undefined, run, h, round);

test('same command in different rounds is recorded twice, never blocked', async () => {
  const h = new CommandHistory(); let executions = 0;
  const run = () => { executions++; return { text: 'private result', exitCode: 7, diagnostics: { exitCode: 7, reason: 'exit' } }; };
  for (const round of [1, 2]) assert.equal(await call(h, run, round), 'private result');
  const rows = h.snapshot();
  assert.equal(executions, 2);
  assert.deepEqual(rows.map(r => [r.seq, r.round]), [[1, 1], [2, 2]]);
  assert.notEqual(rows[0].cid, rows[1].cid);
  assert.ok(rows.every(r => r.state === 'failed' && r.exitCode === 7 && r.reason === 'exit' && r.output === 'private result' && r.cwd === '/private'));
  assert.equal(h.summary().failed, 2);
  assert.doesNotMatch(JSON.stringify(h), /private/);
  assert.doesNotMatch(JSON.stringify(h.summary()), /private/);
});

test('concurrent requests by one user have independent history, even during dispatch', async () => {
  const a = new CommandHistory(), b = new CommandHistory();
  let release;
  const pending = call(a, () => new Promise(resolve => { release = resolve; }), 1, { command: 'A' });
  await call(b, () => ({ text: 'B', exitCode: 0 }), 1, { command: 'B' });
  assert.equal(a.summary().running, 1); assert.equal(b.summary().ok, 1);
  release({ text: 'A', exitCode: 0 }); await pending;
  assert.deepEqual(a.snapshot().map(r => r.command), ['A']);
  assert.deepEqual(b.snapshot().map(r => r.output), ['B']);
  a.close(); assert.equal(a.snapshot().length, 0); assert.equal(b.snapshot().length, 1);
});

test('late and duplicate callbacks do not replace completed results', () => {
  const h = new CommandHistory(), end = begin(h, 'cmd');
  end({ state: 'ok', exitCode: 0 }); end({ state: 'err' });
  h.snapshot()[0].state = 'err'; assert.equal(h.snapshot()[0].state, 'ok');
  assert.equal(h.summary().running, 0);
  const late = begin(h, 'late'); h.close(); late({ state: 'ok' });
  assert.deepEqual(h.snapshot(), []);
});

test('bounded retention with total counts and explicit truncation', () => {
  const h = new CommandHistory();
  for (let i = 0; i < 130; i++) begin(h, 'a'.repeat(17000))({ state: 'ok', output: 'b'.repeat(3000) });
  const rows = h.snapshot();
  assert.equal(rows.length, 128); assert.equal(rows[0].seq, 3); assert.equal(h.summary().ok, 130);
  assert.ok(rows.every(r => r.inputTruncated && r.outputTruncated && r.output.length === 2048));
});

test('background launch never implies successful process exit', async () => {
  const h = new CommandHistory();
  await call(h, () => ({ text: 'started', started: true, exitCode: null, diagnostics: { exitCode: null, pid: 42 } }), 1, { command: 'task', background: true });
  const [r] = h.snapshot();
  assert.equal(r.state, 'launched'); assert.equal(r.pid, 42); assert.equal(r.exitCode, null);
  assert.equal(h.summary().ok, 0);
});

test('cancellation, deadline, unknown response and executor exceptions stay distinct', async () => {
  const h = new CommandHistory();
  for (const reason of ['cancelled', 'timeout']) await call(h, () => ({ text: 'end', killed: true, diagnostics: { reason, exitCode: null, signal: 'SIGKILL' } }));
  await call(h, () => '?'); await call(h, () => { throw Error('failure'); });
  assert.deepEqual(h.snapshot().map(r => r.state), ['cancelled', 'timeout', 'unknown', 'failed']);
  assert.equal(h.snapshot()[0].signal, 'SIGKILL');
  assert.equal(h.snapshot()[3].reason, 'executor_error');
});

test('declined commands and file reads do not count as executions', async () => {
  const h = new CommandHistory(); let cid;
  const pending = agent.call('u1', e => { if (e.ag) cid = e.ag.cid; }, 'computer_run', { command: 'cmd' }, false, undefined, () => 'not expected', h, 1);
  agent.decide('u1', cid, false); await pending;
  await agent.call('u1', () => {}, 'computer_read', { path: 'a' }, 'all', undefined, () => 'ok', h, 1);
  assert.equal(h.summary().total, 0);
});

test('desktop protocol: retain exit code and source', async () => {
  const h = new CommandHistory(); const job = agent.poll('u1', {});
  const pending = call(h, undefined);
  const { jid } = await job; agent.result('u1', jid, 'Код завершения 7 · 0.1 с'); await pending;
  const [r] = h.snapshot(); assert.equal(r.source, 'desktop'); assert.equal(r.exitCode, 7); assert.equal(r.state, 'failed');
});

test('Python result and thrown error are returned unchanged', async () => {
  const h = new CommandHistory(), result = { exit: 1, stderr: 'bad' };
  assert.equal(await runPython(h, 3, 'raise Exception()', () => result), result);
  await runPython(h, 4, 'pass', () => ({ timeout: true, exit: -1 }));
  await assert.rejects(runPython(h, 5, 'pass', () => { throw Error('down'); }), /down/);
  assert.deepEqual(h.snapshot().map(r => r.reason), ['exit', 'timeout', 'executor_error']);
  assert.equal(h.snapshot()[0].output, 'bad'); assert.equal(h.snapshot()[0].round, 3);
});

// 2.2: equality is descriptive only; never suppress an execution.
function record(h, command, opts = {}, source = 'cloud') {
  h.begin({ source, args: { command, ...opts }, round: 1 })({ state: 'ok' });
  return h.snapshot().at(-1);
}

test('agent dispatches successful repeats across rounds without leaking inputs', async () => {
  const h = new CommandHistory(); let calls = 0;
  for (const round of [1, 2]) await call(h, () => ({ text: String(++calls), exitCode: 0 }), round);
  assert.equal(calls, 2);
  assert.deepEqual(h.snapshot().map(r => [r.previousSeq, r.priorMatches]), [[null, 0], [1, 1]]);
  assert.equal(h.summary().repeats, 1);
  assert.doesNotMatch(JSON.stringify(h.summary()), /private|[a-f0-9]{64}/);
  assert.doesNotMatch(JSON.stringify(h.snapshot()), /[a-f0-9]{64}/);
});

test('different flags, order, quoting, case and significant spaces are distinct', () => {
  const h = new CommandHistory();
  for (const cmd of ['tool -a -b', 'tool -b -a', 'tool -a -c', 'Tool -a -b', 'tool "-a -b"', 'tool "-a  -b"'])
    assert.equal(record(h, cmd).priorMatches, 0);
  assert.equal(record(h, 'tool -a -b').previousSeq, 1);
  assert.equal(record(h, 'tool -a -b').previousSeq, 7);
  assert.equal(h.snapshot().at(-1).priorMatches, 2);
});

test('cwd, executor and background separate commands, defaults match', () => {
  const h = new CommandHistory();
  record(h, 'check'); record(h, 'check', { cwd: '/a' }); record(h, 'check', { cwd: '/b' });
  record(h, 'check', { background: true }); record(h, 'check', {}, 'desktop');
  assert.equal(h.summary().repeats, 0);
  assert.equal(record(h, 'check', { cwd: '', background: false }).previousSeq, 1);
  assert.equal(record(h, 'check', {}, 'desktop').previousSeq, 5);
});

test('long commands and directories are compared beyond stored prefixes', () => {
  const h = new CommandHistory(), cmd = 'x'.repeat(17000), cwd = '/'.repeat(2100);
  record(h, cmd, { cwd }); record(h, cmd + 'a', { cwd }); record(h, cmd, { cwd: cwd + 'a' });
  assert.equal(h.summary().repeats, 0);
  assert.equal(record(h, cmd, { cwd }).previousSeq, 1);
});

test('Python preserves indentation and does not match shell', async () => {
  const h = new CommandHistory(), code = 'if True:\n pass'; record(h, code);
  for (const src of [code, 'if True:\n  pass', code]) await runPython(h, 2, src, () => ({ exit: 0 }));
  assert.deepEqual(h.snapshot().map(r => r.previousSeq), [null, null, null, 2]);
});

test('in-flight matches are task-local; finishing twice does not increment repeats', () => {
  const h = new CommandHistory(), finish = begin(h, 'x');
  assert.equal(record(new CommandHistory(), 'x').priorMatches, 0);
  assert.equal(record(h, 'x').previousSeq, 1);
  finish({ state: 'err' }); finish({ state: 'ok' });
  h.close(); begin(h, 'x'); assert.equal(h.summary().repeats, 1); assert.deepEqual(h.snapshot(), []);
});

test('only the preceding 128 dispatches are searchable', () => {
  const h = new CommandHistory(); record(h, 'expired'); record(h, 'boundary');
  for (let i = 0; i < 127; i++) record(h, String(i));
  assert.equal(record(h, 'boundary').previousSeq, 2);
  assert.equal(record(h, 'expired').priorMatches, 0);
});

// 2.3: repeated failures are independent of repeated command strings.
const failure = { state: 'err', reason: 'exit', exitCode: 127, output: 'sh: 1: tool: not found' };
function fail(h, command, output, extra = {}, args = {}, source = 'cloud') {
  h.begin({ source, args: { command, ...args } })({ ...failure, output, ...extra });
  return h.snapshot().at(-1);
}
test('missing compiler matches across real shell formats and changed arguments', async () => {
  const h = new CommandHistory(); let calls = 0;
  for (const msg of ['sh: 1: g++: not found', '/bin/bash: line 3: g++: command not found', 'g++: command not found']) {
    const text = `Код завершения 127 · ${++calls}.0 с · папка ~\n${msg}`;
    assert.equal(await call(h, () => ({ text, diagnostics: { reason: 'exit', exitCode: 127 } }), calls, { command: `g++ ${calls}.cpp` }), text);
  }
  assert.equal(h.summary().repeats, 0); assert.equal(h.summary().errorRepeats, 2);
  assert.deepEqual(h.snapshot().map(r => [r.previousErrorSeq, r.priorErrorMatches]), [[null, 0], [1, 1], [2, 2]]);
  assert.equal(h.snapshot()[2].errorKind, 'missing_command');
  assert.doesNotMatch(JSON.stringify(h.summary()), /g\+\+|[a-f0-9]{64}/);
});
test('different missing executables, directories, runners and modes stay separate', () => {
  const h = new CommandHistory(), msg = failure.output;
  fail(h, 'tool', msg); fail(h, 'foo', 'sh: 1: foo: not found');
  fail(h, 'tool', msg, {}, { cwd: '/other' }); fail(h, 'tool', msg, {}, { background: true });
  fail(h, 'tool', msg, {}, {}, 'desktop'); fail(h, 'tool', msg, { exitCode: 1 });
  assert.equal(h.summary().errorRepeats, 0);
});
test('Python identifies module despite traceback, code and stdout changes', async () => {
  const h = new CommandHistory();
  for (const [i, name] of ['abc', 'xyz', 'abc'].entries()) await runPython(h, i, `#${i}`, () => ({ exit: 1, stderr: `line ${i}\nModuleNotFoundError: No module named '${name}'`, stdout: String(i) }));
  assert.deepEqual(h.snapshot().map(r => r.previousErrorSeq), [null, null, 1]);
});
test('GCC distinguishes missing headers, not line numbers or file names', () => {
  const h = new CommandHistory();
  for (const [i, file] of ['a.h', 'b.h', 'a.h'].entries()) fail(h, `gcc ${i}.c`, `${i}.c:${i}:2: fatal error: ${file}: No such file or directory\ncompilation terminated.`, { exitCode: 1 });
  assert.deepEqual(h.snapshot().map(r => r.previousErrorSeq), [null, null, 1]);
});
test('opaque errors require same invocation and full message, excluding timing and ANSI', () => {
  const h = new CommandHistory(), prefix = 'z'.repeat(3000);
  fail(h, 'a', `Код завершения 127 · 0.2 с · папка ~\n${prefix}1`);
  fail(h, 'a', prefix + '2'); fail(h, 'b', prefix + '1');
  assert.equal(fail(h, 'a', `Код завершения 127 · 0.5 с · папка ~\r\n\x1b[31m${prefix}1\x1b[0m`).previousErrorSeq, 1);
  assert.equal(h.summary().errorRepeats, 1);
});
test('no matches from exit codes alone, success, unknown, cancellation or timeout', () => {
  const h = new CommandHistory();
  for (let i = 0; i < 2; i++) {
    for (const message of ['', 'Код завершения 127 · 0.1 с', '(вывода нет)']) fail(h, 'x', message);
    for (const flags of [{state:'ok'}, {state:'unknown'}, {reason:'timeout'}, {reason:'cancelled'}]) fail(h, 'x', failure.output, flags);
  }
  assert.equal(h.summary().errorRepeats, 0);
});
test('different reasons and signals do not match', () => {
  const h = new CommandHistory();
  for (const flags of [{reason:'executor_error'}, {reason:'spawn_error'}, {reason:'signal',signal:'SIGTERM'}, {reason:'signal',signal:'SIGKILL'}]) fail(h, 'x', 'failed', flags);
  assert.equal(h.summary().errorRepeats, 0);
});
test('out-of-order results count once and do not cross tasks', () => {
  const h = new CommandHistory(), a = begin(h, 'a'), b = begin(h, 'b');
  b(failure); b(failure); a(failure);
  assert.equal(h.snapshot()[0].previousErrorSeq, 2); assert.equal(h.summary().errorRepeats, 1);
  assert.equal(fail(new CommandHistory(), 'a', failure.output).priorErrorMatches, 0);
  const end = begin(h, 'c'); h.close(); end(failure); assert.equal(h.summary().errorRepeats, 1);
});
test('evicted results and late completions cannot pollute the index', () => {
  const h = new CommandHistory(), late = begin(h, 'a'); fail(h, 'b', failure.output);
  for (let i = 0; i < 128; i++) record(h, String(i));
  late(failure); assert.equal(fail(h, 'c', failure.output).priorErrorMatches, 0);
});

// 2.4: skip only before dispatch, do not fabricate exits or failed attempts.
const bgArgs = { command: 'start', background: true };
const launched = probe => ({ text: 'started', started: true, exitCode: null, diagnostics: { pid: 42 }, probe });
test('pending dispatch is protected and released on failure; different cwd is independent', async () => {
  const h = new CommandHistory(); let release, calls = 0;
  const pending = call(h, () => new Promise(resolve => { release = resolve; }));
  const run = () => { calls++; return { text: 'done', exitCode: 0 }; };
  assert.match(await call(h, run), /пропущен/);
  await call(h, run, 2, {command:'private', cwd:'/different'});
  release({text:'failed', exitCode:7}); await pending;
  assert.equal(await call(h, run), 'done'); assert.equal(calls, 2);
  assert.equal(h.summary().skippedDuplicates, 1); assert.equal(h.summary().total, 3);
});
test('active, unavailable and failed probes do not dispatch; confirmed exit permits restart', async () => {
  const h = new CommandHistory(); let status = 'active', calls = 0;
  const run = () => { calls++; return launched(() => { if (!status) throw Error('offline'); return status; }); };
  const send = () => call(h, run, 1, bgArgs);
  await send(); assert.match(await send(), /ещё работает/);
  status = 'unknown'; assert.match(await send(), /Не удалось подтвердить/);
  status = null; assert.match(await send(), /Не удалось подтвердить/);
  status = 'exited'; assert.equal(await send(), 'started'); assert.equal(calls, 2);
  assert.equal(h.summary().failed, 0); assert.equal(h.summary().skippedDuplicates, 3);
  assert.equal('probe' in h.snapshot()[0], false);
});
test('two retries during a pending probe cannot race to start', async () => {
  const h = new CommandHistory(); let release, calls = 0;
  const send = () => call(h, () => { calls++; return launched(() => new Promise(r => { release = r; })); }, 1, bgArgs);
  await send(); const pending = send(); assert.match(await send(), /проверяется/);
  release('exited'); await pending; assert.equal(calls, 2);
});
test('abort during probe suppresses restart and returns cancellation', async () => {
  const h = new CommandHistory(), ac = new AbortController(), events = [];
  await call(h, () => launched(() => { ac.abort(); return 'exited'; }), 1, bgArgs);
  await agent.call('u1', e => events.push(e), 'computer_run', bgArgs, 'all', ac.signal, () => assert.fail(), h, 2);
  assert.equal(events.at(-1).agres.reason, 'cancelled'); assert.equal(h.summary().total, 1);
});
test('Python duplicate does not invoke executor; sequential runs still work', async () => {
  const h = new CommandHistory(); let release;
  const first = runPython(h, 1, 'pass', () => new Promise(r => { release = r; }));
  await assert.rejects(runPython(h, 2, 'pass', () => assert.fail()), /пропущен/);
  release({exit:0}); await first; await runPython(h, 3, 'pass', () => ({exit:0}));
  assert.equal(h.summary().ok, 2);
});
test('legacy desktop PID alone is not proof of activity; no duplicate job', async () => {
  const h = new CommandHistory(), poll = agent.poll('u1', {});
  const first = call(h, undefined, 1, bgArgs); agent.result('u1', (await poll).jid, 'Запущено в фоне (pid 42)'); await first;
  assert.match(await call(h, undefined, 2, bgArgs), /Не удалось подтвердить/);
  assert.equal(h.summary().total, 1);
});
test('Linux local cloud probes a real background process and allows restart after exit', {skip:process.platform !== 'linux', timeout:18000}, async () => {
  const fs = require('node:fs'); process.env.CLOUD_RUNNER = 'local';
  const cloud = require(dir + '/cloud'), h = new CommandHistory(); assert.equal(cloud.MODE, 'local');
  const args = {command:'echo x >> launches; if [ ! -f once ]; then touch once; sleep 6; fi', background:true};
  const send = () => call(h, (n,a,s) => cloud.exec('u1',100,n,a,s), 1, args);
  assert.match(await send(), /Запущено в фоне/); assert.match(await send(), /ещё работает/);
  const count = () => fs.readFileSync(dir + '/data/cloud/u1/launches','utf8').trim().split('\n').length;
  assert.equal(count(),1); await new Promise(r => setTimeout(r,2300));
  assert.match(await send(), /завершился сразу \(код 0\)/); assert.equal(count(),2);
});

test('Linux probe rejects a mismatched start time and invalid PID', {skip:process.platform !== 'linux'}, async () => {
  const fs = require('node:fs'); process.env.CLOUD_RUNNER = 'local';
  fs.mkdirSync(dir + '/data/cloud/u1', {recursive:true});
  fs.writeFileSync(dir + '/cloud-probe.js', fs.readFileSync(dir + '/cloud.js','utf8') + '\nmodule.exports = backgroundProbe;');
  const probe = require(dir + '/cloud-probe');
  const stamp = fs.readFileSync('/proc/self/stat','utf8').split(') ').at(-1).split(' ')[19];
  assert.equal(await probe('u1', process.pid, stamp)(), 'active');
  assert.equal(await probe('u1', process.pid, String(BigInt(stamp)+1n))(), 'exited');
  assert.equal(probe('u1', -1, stamp), null); assert.equal(probe('u1', process.pid, 'unknown'), null);
});
for (const lang of ['', 'en/']) test(`skipped command card ${lang || 'ru'}`, () => {
  const src = require('node:fs').readFileSync(dir + '/public/' + lang + 'agent.js', 'utf8');
  const render = new Function('renderChat', 'toBottom', src.slice(src.indexOf('function agResult('), src.indexOf('function agSummary(')) + '\nreturn {agResult, AG_STATUS};');
  const {agResult, AG_STATUS} = render(()=>{},()=>{}), msg = {agops:[{id:'dup'}]};
  agResult({cid:'dup', state:'skipped', reason:'active', out:'Фоновый процесс ещё работает.'},msg);
  assert.equal(AG_STATUS[msg.agops[0].state],lang ? 'Duplicate skipped' : 'Повтор пропущен');
  assert.match(msg.agops[0].out, lang ? /still running/ : /ещё работает/);
});

// 2.5: independent of the 2.4 in-flight lock, no synthetic executions.
const bad = () => ({text:'bad input', exitCode:7, diagnostics:{reason:'exit',exitCode:7}});
const good = () => ({text:'ok', exitCode:0, diagnostics:{reason:null,exitCode:0}});
async function exhaust(h, command='build') {
  for (let i=1; i<=3; i++) assert.equal(await call(h,bad,i,{command}), 'bad input');
}
test('retry limit: fourth and later failures are prevented, without fake results', async () => {
  const h = new CommandHistory(), events = []; await exhaust(h);
  for (let i=4; i<=5; i++) {
    const msg = await agent.call('u1', e=>events.push(e),'computer_run',{command:'build'},'all',undefined,good,h,i);
    assert.match(msg,/Три попытки/); assert.equal(events.at(-1).agres.reason,'retry_limit');
    assert.equal(events.at(-1).agres.state,'skipped');
  }
  assert.equal(h.summary().retryLimited,2); assert.equal(h.summary().skippedDuplicates,0);
  assert.equal(h.summary().total,3); assert.equal(h.summary().failed,3);
  assert.doesNotMatch(JSON.stringify(h.summary()),/build|bad input/);
});
test('retry limit: changed error restarts streak and success clears previous failures', async () => {
  const h = new CommandHistory(), args={command:'build'};
  for (const text of ['a','a','b','a','a']) await call(h,()=>({...bad(),text}),1,args);
  for(let i=0;i<5;i++) assert.equal(await call(h,good,2,args),'ok');
  await exhaust(h); assert.equal(h.guard('cloud',args),'retry_limit');
});
test('retry limit: missing direct executable across flags, never compound commands', async () => {
  const h = new CommandHistory();
  for (const arg of ['--version','a.cpp','-O2 b.cpp']) await call(h,()=>({text:'bash: line 1: g++: command not found',diagnostics:{reason:'exit',exitCode:127},exitCode:127}),1,{command:'g++ '+arg});
  assert.equal(h.guard('cloud',{command:'g++ -v'}),'retry_limit');
  for (const command of ['clang++ -v','g++ -v || echo fallback','npm install && g++ -v','g++ $(setup)']) assert.equal(h.guard('cloud',{command}),null);
});
test('retry limit: independent task, cwd, mode, executor and changed arguments', async () => {
  const h=new CommandHistory(); await exhaust(h);
  for (const args of [{command:'build',cwd:'src'},{command:'build',background:true},{command:'build --fix'}]) assert.equal(h.guard('cloud',args),null);
  assert.equal(h.guard('desktop',{command:'build'}),null);
  assert.equal(new CommandHistory().guard('cloud',{command:'build'}),null);
});
test('retry limit: read, failed edit, unknown response and identical rewrite are not fixes', async () => {
  const h=new CommandHistory(), args={path:'main.cpp',content:'v1'};
  const op=(name,text)=>agent.call('u1',()=>{},name,args,'all',undefined,()=>({text}),h,1);
  await op('computer_write','Готово: main.cpp'); await exhaust(h);
  await op('computer_read','Готово: main.cpp'); await op('computer_edit','Ошибка: нет файла');
  await op('computer_delete','?'); await op('computer_write','Готово: main.cpp');
  assert.equal(h.guard('cloud',{command:'build'}),'retry_limit');
  args.content='v2'; await op('computer_write','Готово: main.cpp');
  assert.equal(await call(h,good,2,{command:'build'}),'ok'); assert.equal(h.summary().failed,3);
});
test('retry limit: successful install, not unrelated probes or failed install, permits retry', async () => {
  const h=new CommandHistory(); await exhaust(h);
  for(const command of ['ls','npm --version','pip install --dry-run example','true']) await call(h,good,1,{command});
  await call(h,bad,1,{command:'npm install'}); assert.equal(h.guard('cloud',{command:'build'}),'retry_limit');
  await call(h,good,2,{command:'npm install'}); assert.equal(h.guard('cloud',{command:'build'}),null);
  await exhaust(h); await call(h,good,3,{command:'npm install'}); assert.equal(h.guard('cloud',{command:'build'}),'retry_limit');
});
test('retry limit: Python skips executor and allows changed source', async () => {
  const h=new CommandHistory(); let calls=0;
  const run=()=>{calls++; return {exit:1,stderr:'ValueError: bad'};};
  for(let i=0;i<3;i++) await runPython(h,i,'f()',run);
  await assert.rejects(runPython(h,4,'f()',run),/три одинаковые ошибки/); assert.equal(calls,3);
  await runPython(h,5,'f(2)',run); assert.equal(calls,4); assert.equal(h.summary().retryLimited,1);
});
test('retry limit: cancellation, timeout and unknown do not count as failures',()=>{
  const h=new CommandHistory();
  for(let i=0;i<4;i++) for(const flags of [{reason:'cancelled'},{reason:'timeout'},{state:'unknown'}]) fail(h,'x','same',flags);
  assert.equal(h.guard('cloud',{command:'x'}),null);
});
test('retry limit: expired attempts and late pre-edit failures do not block',()=>{
  const h=new CommandHistory(); const old=begin(h,'x');
  h.changed('cloud','computer_edit',{path:'a',old:'bad',new:'ok'}); old(failure);
  for(let i=0;i<2;i++) begin(h,'x')(failure);
  assert.equal(h.guard('cloud',{command:'x'}),null); begin(h,'x')(failure);
  assert.equal(h.guard('cloud',{command:'x'}),'retry_limit');
  for(let i=0;i<128;i++) record(h,String(i)); assert.equal(h.guard('cloud',{command:'x'}),null);
});
test('retry limit: real local shell stops after three writes, edit allows fixed build', {skip:process.platform!=='linux'}, async()=>{
  process.env.CLOUD_RUNNER='local'; const cloud=require(dir+'/cloud'), fs=require('node:fs'), h=new CommandHistory();
  const send=(name,args)=>agent.call('u1',()=>{},name,args,'all',undefined,(n,a,s)=>cloud.exec('retrytest',100,n,a,s),h,1);
  const build=()=>send('computer_run',{command:'echo x >> count; bash build.sh'});
  await send('computer_write',{path:'build.sh',content:'echo broken; exit 7'});
  for(let i=0;i<3;i++) assert.match(await build(),/Код завершения 7/);
  assert.match(await build(),/Три попытки/);
  const count=()=>fs.readFileSync(dir+'/data/cloud/retrytest/count','utf8').trim().split('\n').length;
  assert.equal(count(),3); await send('computer_edit',{path:'build.sh',old:'exit 7',new:'exit 0'});
  assert.match(await build(),/Код завершения 0/); assert.equal(count(),4);
});
for (const lang of ['', 'en/']) test(`retry limit: localized status ${lang||'ru'}`,()=>{
  const src=require('node:fs').readFileSync(dir+'/public/'+lang+'agent.js','utf8');
  const render=new Function('renderChat','toBottom',src.slice(src.indexOf('function agResult('),src.indexOf('function agSummary('))+'\nreturn {agResult, agDisplayState, AG_STATUS};');
  const {agResult,agDisplayState,AG_STATUS}=render(()=>{},()=>{}),msg={agops:[{id:'limit'}]};
  agResult({cid:'limit',state:'skipped',reason:'retry_limit',out:'Три попытки'},msg);
  assert.equal(AG_STATUS[agDisplayState(msg,msg.agops[0])],lang?'Retry limit reached':'Лимит попыток');
  assert.match(msg.agops[0].out,lang?/Three attempts/:/Три попытки/);
});
test('retry limit: silent exit only limits identical command and code, not an entire tool', async()=>{
  const h=new CommandHistory();
  for(const code of [7,7,127,127,127]) {
    const text=`Код завершения ${code} · 0.1 с · папка ~\n(вывода нет)`;
    assert.equal(await call(h,()=>({text,exitCode:code,diagnostics:{reason:'exit',exitCode:code}}),1,{command:'tool a'}),text);
  }
  assert.equal(h.guard('cloud',{command:'tool a'}),'retry_limit');
  assert.equal(h.guard('cloud',{command:'tool b'}),null); assert.equal(h.summary().errorRepeats,0);
});

// Stage 2.6: detection is diagnostic, independent of execution limits.
function inspectStep(h, round, command = 'pwd', output = 'private', opts = {}, result = {}) {
  h.begin({source:'cloud', round, args:{command, ...opts}})({state:'ok', exitCode:0, output, ...result});
}
const readStep = (h, round, path = 'private', text = 'private', line = 1) =>
  h.observeRead('cloud','computer_read',{path,start_line:line},round,'ok',text);

test('mixed inspection loop through agent; detection does not prevent a fourth pass', async () => {
  const h = new CommandHistory(); let calls = 0;
  for (let i=1;i<=4;i++) {
    await call(h, () => {calls++; return {text:`Код завершения 0 · ${i}.1 с · папка /private\n12`,exitCode:0};},i,{command:'g++ --version'});
    for (const name of ['computer_read','computer_list']) {
      await agent.call('u1',()=>{},name,{path:'private'},'all',undefined,()=> 'private',h,i);
    }
    assert.deepEqual(h.progress(),{stalled:i>=3,period:i>=3?3:0});
  }
  assert.equal(calls,4); assert.equal(h.summary().total,4); assert.equal(h.summary().noProgressEpisodes,1);
  assert.doesNotMatch(JSON.stringify(h.summary()),/private|[a-f0-9]{64}/);
});
test('one batch is not three rounds',()=>{
  const h=new CommandHistory(); for(let i=0;i<12;i++) readStep(h,1);
  assert.equal(h.summary().noProgressEpisodes,0);
});
test('read results, paths and line ranges distinguish observations',()=>{
  for(const args of [['other'],['private','new'],['private','private',2]]) {
    const h=new CommandHistory(); readStep(h,1); readStep(h,2); readStep(h,3,...args);
    assert.equal(h.progress().stalled,false);
  }
});
test('changed tail of long output prevents detection',()=>{
  const h=new CommandHistory(); for(let i=1;i<=6;i++) inspectStep(h,i,'cat log','x'.repeat(4096)+i);
  assert.equal(h.summary().noProgressEpisodes,0);
});
test('successful write resets window, identical rewrite does not',()=>{
  const h=new CommandHistory(); const write=()=>h.changed('cloud','computer_write',{path:'a',content:'x'});
  readStep(h,1); readStep(h,2); write(); readStep(h,3); assert.equal(h.progress().stalled,false);
  readStep(h,4); write(); readStep(h,5); assert.equal(h.progress().period,1);
  h.changed('cloud','computer_edit',{path:'a',old:'x',new:'y'}); assert.equal(h.progress().stalled,false);
});
test('successful build, dependency installation, redirection and background launch break cycles',()=>{
  for(const cmd of ['make','npm install a','cat a > b','server']) {
    const h=new CommandHistory(); for(let i=1;i<=5;i++) {
      readStep(h,i); inspectStep(h,i,cmd,'', {background:cmd==='server'},cmd==='server'?{pid:123}:{});
    }
    assert.equal(h.summary().noProgressEpisodes,0);
  }
});
test('timeouts, cancellations and unknown outcomes do not form a cycle',()=>{
  for(const reason of ['timeout','cancelled',null]) {
    const h=new CommandHistory(); for(let i=1;i<=4;i++) inspectStep(h,i,'ls','',{}, {state:'unknown',reason});
    assert.equal(h.summary().noProgressEpisodes,0);
  }
});
test('same missing compiler across different commands plus reads',()=>{
  const h=new CommandHistory(); for(let i=1;i<=3;i++) {
    inspectStep(h,i,`g++ file${i}`,'g++: command not found',{}, {state:'err',reason:'exit',exitCode:127}); readStep(h,i);
  }
  assert.equal(h.progress().period,2);
});
test('isolated tasks, closing and separate episodes',()=>{
  const a=new CommandHistory(), b=new CommandHistory();
  for(let i=1;i<=3;i++) readStep(a,i); readStep(b,4); assert.equal(b.progress().stalled,false);
  for(let i=4;i<=6;i++) readStep(a,i,'new'); assert.equal(a.summary().noProgressEpisodes,2);
  a.close(); readStep(a,7); assert.equal(a.progress().stalled,false);
});
test('bounded rolling window detects period eight after unrelated reads',()=>{
  const h=new CommandHistory(); for(let i=1;i<=137;i++) readStep(h,i,String(i));
  for(let i=0;i<24;i++) readStep(h,138+i,String(i%8)); assert.equal(h.progress().period,8);
});
test('Python failures and blocked retries do not consume extra executions',async()=>{
  const h=new CommandHistory(); let n=0;
  const run=async()=>{n++;return {exit:1,stderr:'bad'};};
  for(let i=1;i<=3;i++) await runPython(h,i,'bad()',run);
  assert.equal(h.progress().period,1);
  for(let i=4;i<=6;i++) await assert.rejects(runPython(h,i,'bad()',run),/пропущен/);
  assert.equal(h.progress().period,1); assert.equal(n,3); assert.equal(h.summary().retryLimited,3);
});
test('late completion after mutation cannot revive prior cycle',()=>{
  const h=new CommandHistory(); readStep(h,1);readStep(h,2);
  const end=h.begin({round:3,source:'cloud',args:{command:'ls'}});
  h.changed('cloud','computer_write',{path:'a',content:'new'}); end({state:'ok',output:'x'});
  inspectStep(h,4,'ls','x'); inspectStep(h,5,'ls','x'); assert.equal(h.progress().stalled,false);
});
