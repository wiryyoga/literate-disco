'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const {windows}=require('../windows-format');
const {CommandHistory}=require('../command-history');
const {spawnSync}=require('node:child_process');
test('PE: reject ELF, DOS stub, truncated and random data',()=>{
  for(const b of [Buffer.from('MZ'),Buffer.alloc(256),Buffer.from('\x7fELF'),Buffer.from('PK')])assert.equal(windows(b),false);
  const fd=fs.openSync(process.execPath,'r');try{assert.equal(windows(fd),false);}finally{fs.closeSync(fd);}
});
test('compiler query: no second execution, invalidation and no cross-task reuse',async t=>{
  const root=copyApp();t.after(()=>rm(root));const agent=require(root+'/agent');let runs=0;
  const fresh=()=>new CommandHistory('test',{cacheVersions:true});const h=fresh();
  const ask=(history,command='g++ --version')=>agent.callEx('a',()=>{},'computer_run',{command},'all',undefined,async()=>{runs++;return {text:'compiler',exitCode:0};},null,history,runs+1);
  await ask(h);const again=await ask(h);assert.equal(again.executed,false);assert.equal(again.errorKind,'cached_version');assert.equal(runs,1);
  h.changed('cloud','computer_write',{path:'file',content:'ok'});await ask(h);await ask(fresh());assert.equal(runs,3);
  for(let i=0;i<2;i++)await ask(h,'g++ --version && echo x');assert.equal(runs,5);
});
test('local Premier: build, register and download PE, reject ELF renamed .EXE', {timeout:60000,skip:spawnSync('x86_64-w64-mingw32-g++',['--version']).status!==0?'requires MinGW x64':false},async t=>{
  const root=copyApp();let s,db;t.after(async()=>{if(s)await s.stop();db?.close();rm(root);});
  seed(root,{users:[{id:'a',login:'alice',email:'alice@example.org',plan:'pro',until:Date.now()+1e10}],sessions:{one:'a'}});
  s=await startServer(root,{CLOUD_RUNNER:'local'});
  const r=await s.req('POST','/api/cloud/run',{token:'one',body:{command:`printf 'int main(){return 0;}\\n' > main.cpp && x86_64-w64-mingw32-g++ -static main.cpp -o App.exe && g++ main.cpp -o Bad.EXE`}});
  assert.equal(r.json?.code,0,r.text);
  const dir=root+'/data/cloud/a/',b=fs.readFileSync(dir+'App.exe');assert.ok(windows(b));
  assert.ok(!windows(b.subarray(0,1024)));const dll=Buffer.from(b),off=dll.readUInt32LE(60);dll[off+23]|=32;assert.ok(!windows(dll));
  const store=require(root+'/db');db=store.db;const tasks=store.tasks;
  tasks.start('a','t','m');tasks.record('a','t',{tools:1});tasks.operation('a','t',{seq:1,round:1,tool:'computer_run',status:'completed',startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:0,reason:null,signal:null});
  for(const name of ['Bad.EXE','App.exe'])assert.ok(tasks.files.register('a','t',1,'cloud',name));
  const files=tasks.get('a','t').files;assert.equal(files.find(f=>f.name==='Bad.EXE').reason,'invalid_exe');
  const url=files.find(f=>f.name==='App.exe').url;assert.ok(url);
  const get=path=>fetch(s.base+path,{headers:{Cookie:'premier_session=one'}});
  const response=await get(url);assert.equal(response.status,200);assert.deepEqual(Buffer.from(await response.arrayBuffer()),b);
  assert.equal((await get('/api/cloud/file?path=~%2FBad.EXE')).status,422);
  const id='abcdef1234567890',out=root+'/data/files/a/'+id;fs.mkdirSync(out,{recursive:true});fs.writeFileSync(out+'/file.exe',b);
  const link='/api/files/'+id+'/file.exe?dl=1';assert.deepEqual(Buffer.from(await (await get(link)).arrayBuffer()),b);
  fs.writeFileSync(out+'/file.exe','MZ');assert.equal((await get(link)).status,422);
});
