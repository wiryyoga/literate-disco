'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {copyApp,rm}=require('../test/helpers');
const {fakeDocker,sleep}=require('./stage3-util');
const {PassThrough}=require('node:stream');
async function setup(t,opts={}){
  const dir=copyApp(),d=fakeDocker(dir),saved={...process.env},clock=Date.now;
  let offset=0;
  Date.now=()=>clock()+offset;
  Object.assign(process.env,{PATH:d.PATH,CLOUD_RUNNER:'docker',CLOUD_NETWORK:'none',CLOUD_IDLE_MIN:5,CLOUD_BG_GRACE_MIN:3,CLOUD_MIN_FREE_MB:1,CLOUD_MAX:1,...opts});
  const c=require('./stage3-util').loadCloud(t,dir);
  t.after(()=>{Date.now=clock;for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);rm(dir);});
  const start=(u='a')=>c.ensure(u,100);
  await start();d.clear();
  return {c,d,start,advance:n=>offset+=n*60000,status:(u='a')=>c.status(u,{pc:100}),runs:()=>d.calls().filter(a=>a[0]==='run'&&a.includes('--name')).length};
}
test('status and port scans cannot postpone idle sleep',async t=>{
  const {c,d,advance,status,runs}=await setup(t);
  advance(4);await status();await c.ports('a');advance(1.1);
  await Promise.all([c.sweepIdle(),c.sweepIdle()]);assert.equal(c.awake('a'),false);
  assert.deepEqual(await c.ports('a'),[]);assert.equal(runs(),0);assert.equal(d.calls().filter(a=>a[0]==='rm').length,1);
});
test('user activity restarts idle timer, not for another user',async t=>{
  const {c,start,advance}=await setup(t,{CLOUD_MAX:2});await start('b');advance(4);c.touch('a');advance(2);await c.sweepIdle();
  assert.equal(c.awake('a'),true);assert.equal(c.awake('b'),false);
});
test('active command blocks pressure eviction and sleep, release starts new timer',async t=>{
  const {c,d,start,advance,status}=await setup(t);d.set('exec-sleep',1.2);
  const p=c.run('a','echo demo');advance(7);assert.equal((await status()).activeOps,1);await c.sweepIdle();
  await assert.rejects(start('b'),{status:503});assert.equal(c.awake('a'),true);await p;
  assert.equal((await status()).activeOps,0);await c.sweepIdle();assert.equal(c.awake('a'),true);
  advance(6);await c.sweepIdle();assert.equal(c.awake('a'),false);
});
test('upload reserves work and releases it even when the source fails',async t=>{
  const {c,start,advance,status}=await setup(t);const src=new PassThrough();
  const p=c.upload('a',100,{name:'demo',length:5},src);const rejected=assert.rejects(p);await sleep(100);
  advance(6);await c.sweepIdle();await assert.rejects(start('b'),{status:503});src.complete=false;src.end('X');await rejected;assert.equal((await status()).activeOps,0);
});
async function background(s){
  s.d.set('exec-out','\x1erun 25 123 boot:ns\nready');assert.equal((await s.c.run('a','demo',{background:true})).bg,25);
  s.d.set('exec-out','running');assert.equal((await s.status()).trackedJobs,1);
}
test('tracked background job protects from eviction but cannot hold a slot forever',async t=>{
  const s=await setup(t);await background(s);s.advance(6);await s.c.sweepIdle();assert.equal(s.c.awake('a'),true);
  await assert.rejects(s.start('b'),{status:503});s.advance(2.1);await s.c.sweepIdle();assert.equal(s.c.awake('a'),false);assert.equal((await s.status()).trackedJobs,0);
});
test('reused pid does not extend sleep',async t=>{
  const s=await setup(t);await background(s);s.d.set('exec-out','pid_reused');s.advance(5.1);await s.c.sweepIdle();assert.equal(s.c.awake('a'),false);
});
test('manual stop overrides background protection and serializes restart',async t=>{
  const s=await setup(t);await background(s);const stop=s.c.stop('a');await Promise.all([stop,s.c.stop('a'),...Array.from({length:12},()=>s.start())]);
  assert.equal(s.runs(),1);assert.equal(s.d.calls().filter(a=>a[0]==='rm').length,1);assert.equal(s.c.awake('a'),true);assert.equal((await s.status()).trackedJobs,0);
});
test('home contents survive eviction and restart; same names in two homes stay independent',async t=>{
  const {c,start,advance}=await setup(t);const file=u=>c.hostPath(u,'~/demo.bin');const bytes=Buffer.from([0,255,3]);fs.writeFileSync(file('a'),bytes);
  advance(3);await start('b');assert.equal(c.awake('a'),false);assert.equal(fs.existsSync(file('b')),false);fs.writeFileSync(file('b'),'B');
  advance(3);await start();assert.deepEqual(fs.readFileSync(file('a')),bytes);assert.equal(fs.readFileSync(file('b'),'utf8'),'B');
});
test('failed stop does not grant an extra slot; valid stop can retry',async t=>{
  const {c,d,advance,start,runs}=await setup(t);const bin=d.dir+'/docker',src=fs.readFileSync(bin,'utf8');
  fs.writeFileSync(bin,src.replace("if (a[0] === 'rm'", "if(a[0]==='rm')process.exit(1); if (a[0] === 'rm'"));advance(4);
  await assert.rejects(start('b'),{status:503});assert.equal(runs(),0);assert.equal(c.awake('a'),true);fs.writeFileSync(bin,src);await start('b');assert.equal(runs(),1);
});
test('probe failure is not evidence of an absent container',async t=>{
  const {d,start,runs}=await setup(t);const bin=d.dir+'/docker';fs.writeFileSync(bin,'#!/bin/sh\necho unavailable >&2\nexit 1\n');await assert.rejects(start(),{status:503});assert.equal(runs(),0);
});
test('stop during preparation wins; no stale running flag',async t=>{
  const {c,start}=await setup(t);const p=start();const stopped=c.stop('a');await assert.rejects(p,{status:409});await stopped;assert.equal(c.awake('a'),false);
});
test('zero grace respects the standard timeout and does not probe',async t=>{
  const s=await setup(t,{CLOUD_BG_GRACE_MIN:'0'});s.d.set('exec-out','\x1erun 25 123 boot:ns\nready');await s.c.run('a','example',{background:true});s.advance(5.1);await s.c.sweepIdle();assert.equal(s.c.awake('a'),false);assert.equal((await s.status()).trackedJobs,0);
});
for (const lang of ['','en/']) test('resource counters in '+(lang||'ru')+' are scoped to running computers',()=>{
  const src=fs.readFileSync(__dirname+'/../public/'+lang+'cloud.js','utf8');
  const text=[],bar={classList:{toggle(){}},append(e){text.push(e.textContent)}};
  const CL={st:{ok:true,mode:'docker',running:true,quotaMB:1,activeOps:2,trackedJobs:3}};
  const paint=require('node:vm').runInNewContext('('+src.match(/function clPaintBar\(\) \{[\s\S]*?\n\}/)[0]+')',{CL,$:()=>bar,clMb:String,document:{createElement:()=>({})}});
  paint();assert.match(text[0],/2.*3/);CL.st.running=false;paint();assert.equal(text.length,1);
});
test('host upload stays active across a manual stop and concurrent restarts',async t=>{
  const {c,start,advance,status,runs}=await setup(t);
  const src=new PassThrough();
  const pending=c.upload('a',100,{name:'transfer.bin',length:5},src);
  try {
    assert.equal((await status()).activeOps,1);
    await Promise.all([c.stop('a'),...Array.from({length:12},()=>start())]);
    assert.equal(runs(),1);assert.equal((await status()).activeOps,1);
    advance(9);await c.sweepIdle();assert.equal(c.awake('a'),true);
    await assert.rejects(start('b'),{status:503});
  } finally {src.end('hello');await pending;}
  assert.equal((await status()).activeOps,0);
  assert.equal(fs.readFileSync(c.hostPath('a','~/transfer.bin'),'utf8'),'hello');
  await c.sweepIdle();assert.equal(c.awake('a'),true);
  advance(5.1);await c.sweepIdle();assert.equal(c.awake('a'),false);
});
test('late command completion cannot release a newer operation',async t=>{
  const {c,d,start,status}=await setup(t);
  d.set('exec-sleep',0.8);const old=c.run('a','echo old');
  const src=new PassThrough();const pending=c.upload('a',100,{name:'second.bin',length:2},src);
  try {
    await c.stop('a');await start();await old;
    assert.equal((await status()).activeOps,1);
  } finally {src.end('ok');await pending;await old;}
  assert.equal((await status()).activeOps,0);
});
test('lazy: invalid inputs, absent home and trash do not start a sleeping runner', async t=>{
  const {c,runs}=await setup(t);
  const exec=(name,args)=>c.exec('sleeping',100,'computer_'+name,args);
  assert.match((await exec('run',{command:' '})).text,/Ошибка/);
  assert.match((await exec('list',{path:'~'})).text,/пусто/);
  const path=c.hostPath('sleeping','~/example.txt');fs.mkdirSync(require('node:path').dirname(path),{recursive:true});fs.writeFileSync(path,'abc');
  assert.match((await exec('delete',{path:'~/example.txt'})).text,/корзин/);
  assert.equal(runs(),0);assert.equal(c.awake('sleeping'),false);
});
