'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const progress=require('../task-progress');
const {copyApp,seed,rm}=require('../test/helpers');
const op=(seq,fields={})=>({seq,round:1,tool:'computer_write',status:'completed',exitCode:null,
  reason:null,signal:null,cid:null,startedAt:1,finishedAt:10,durationMs:9,...fields});
function journal(operations=[],tools=operations.at(-1)?.seq||0){
  return {tools,operations,checkpoints:[{kind:'start',seq:0},...operations.map(({seq,round,status})=>
    ({kind:'operation',seq,round,status,incomplete:false}))]};
}
test('start alone is not an operation',()=>{
  assert.deepEqual(progress(journal()),{completedThrough:0,lastSuccessfulStep:null,firstUnconfirmedStep:null});
});
test('sequence wins over timestamps; response contains only step metadata',()=>{
  const r=progress(journal([op(1,{finishedAt:200}),op(2,{round:2,private:'secret'})]));
  assert.deepEqual(r,{completedThrough:2,lastSuccessfulStep:{seq:2,round:2,tool:'computer_write',finishedAt:10},firstUnconfirmedStep:null});
});
for(const status of ['failed','skipped','cancelled','unknown','launched']){
  test(`${status} does not advance the prefix or erase an earlier success`,()=>{
    const r=progress(journal([op(1),op(2,{status})]));
    assert.equal(r.lastSuccessfulStep.seq,1);assert.equal(r.completedThrough,1);
    assert.deepEqual(r.firstUnconfirmedStep,{seq:2,reason:status});
  });
}
test('a later success cannot hide a gap',()=>{
  const r=progress(journal([op(1),op(3)]));
  assert.equal(r.lastSuccessfulStep.seq,3);assert.equal(r.completedThrough,1);
  assert.deepEqual(r.firstUnconfirmedStep,{seq:2,reason:'missing_operation'});
});
test('dispatched without result is unconfirmed, not failed',()=>{
  const r=progress(journal([],1));assert.equal(r.lastSuccessfulStep,null);
  assert.deepEqual(r.firstUnconfirmedStep,{seq:1,reason:'missing_operation'});
});
test('legacy history without checkpoints is not proof of success',()=>{
  const r=progress({...journal([op(1)]),checkpoints:[]});assert.equal(r.lastSuccessfulStep,null);
  assert.deepEqual(r.firstUnconfirmedStep,{seq:0,reason:'missing_start'});
});
test('missing, incomplete or inconsistent checkpoints do not confirm a step',()=>{
  for(const patch of [{seq:9},{incomplete:true},{status:'failed'},{round:3}]){
    const j=journal([op(1)]);Object.assign(j.checkpoints[1],patch);
    assert.equal(progress(j).lastSuccessfulStep,null);
  }
});
test('process completion requires explicit zero, no signal or error',()=>{
  for(const tool of ['computer_run','run_python']){
    for(const fields of [{exitCode:7},{exitCode:null},{exitCode:0,signal:'SIGTERM'},{exitCode:0,reason:'timeout'}])
      assert.equal(progress(journal([op(1,{tool,...fields})])).lastSuccessfulStep,null);
    assert.equal(progress(journal([op(1,{tool,exitCode:0})])).lastSuccessfulStep.seq,1);
  }
});
test('owner-only reads; incomplete output and manual cancellation do not erase prior work',t=>{
  const dir=copyApp();seed(dir,{});const {tasks,db}=require(dir+'/db');t.after(()=>{db.close();rm(dir);});
  tasks.start('u1','t','m');tasks.record('u1','t',{tools:2});tasks.operation('u1','t',op(1));
  tasks.operation('u1','t',op(2),()=>false);tasks.record('u1','t',{},'cancelled');
  const read=()=>tasks.get('u1','t');const before=db.prepare('SELECT total_changes() n').get().n;
  assert.equal(tasks.get('other','t'),null);assert.equal(read().status,'cancelled');
  assert.equal(read().progress.lastSuccessfulStep.seq,1);
  assert.deepEqual(read().progress.firstUnconfirmedStep,{seq:2,reason:'incomplete_checkpoint'});
  assert.equal(db.prepare('SELECT total_changes() n').get().n,before);
});
