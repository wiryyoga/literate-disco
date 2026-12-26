'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {plan}=require('../task-replay');
const selectRetries=(task,changes)=>plan(task,changes).retryQueue;
const fixes=new Map([['t',new Set([1,2,3])]]);
function fixture(status='completed',args={}){
  const op={seq:1,round:1,status,tool:'computer_run',exitCode:status==='completed'?0:null,...args};
  return {taskId:'t',status:'interrupted',tools:1,operations:[op],fileChecks:[],processChecks:[],
    checkpoints:[{kind:'start',seq:0},{kind:'operation',seq:1,round:1,status,incomplete:false,fileIds:[]}]};
}
function file(state='unchanged'){
  const t=fixture('completed',{tool:'computer_write',exitCode:null});
  t.checkpoints[1].fileIds=['a'];t.fileChecks=[{fileId:'a',steps:[1],state,reusable:state==='unchanged',downloadable:false}];return t;
}
const decision=t=>plan(t).steps[0];
const failed=()=>fixture('failed',{exitCode:7,reason:'exit'});
test('verified file does not need a download link',()=>assert.equal(decision(file()).action,'skip'));
test('changed file is protected even with a fix',()=>{const t=file('changed');assert.equal(decision(t).action,'protect');assert.deepEqual(selectRetries(t,fixes),[])});
test('unavailable or missing file requires review',()=>{for(const s of ['missing','unregistered','unavailable'])assert.equal(decision(file(s)).action,'verify')});
test('broken registry or absent file evidence',()=>{const t=file();t.fileChecks=[];assert.equal(decision(t).reason,'missing_link');t.checkpoints[1].fileIds=[];assert.equal(decision(t).reason,'missing_file_evidence')});
test('running and paused processes cannot be launched twice',()=>{for(const state of ['running','paused']){const t=fixture('launched');t.processChecks=[{seq:1,state}];assert.equal(decision(t).action,'skip');assert.deepEqual(selectRetries(t,fixes),[])}});
test('unconfirmed process exit never permits replay',()=>{for(const state of ['unknown','exited','signalled','pid_reused','environment_changed','unavailable']){const t=fixture('launched');t.processChecks=[{seq:1,state}];assert.equal(decision(t).action,'verify');assert.deepEqual(selectRetries(t,fixes),[])}});
test('completed side effect excluded from retry queue',()=>{const t=fixture();assert.equal(decision(t).action,'skip');assert.deepEqual(selectRetries(t,fixes),[])});
test('only failed step after a task-specific verified fix',()=>{const t=failed();assert.equal(decision(t).action,'retry_after_fix');assert.deepEqual(selectRetries(t,new Map()),[]);assert.deepEqual(selectRetries(t,fixes),[1]);t.taskId='other';assert.deepEqual(selectRetries(t,fixes),[])});
test('failed command with partial outputs requires review',()=>{const t=failed();t.checkpoints[1].fileIds=['a'];t.fileChecks=file().fileChecks;assert.equal(decision(t).reason,'partial_outputs');assert.deepEqual(selectRetries(t,fixes),[])});
test('uncertain outcomes stay blocked',()=>{for(const status of ['unknown','cancelled','skipped','failed'])assert.equal(decision(fixture(status)).action,'verify')});
test('incomplete or inconsistent evidence',()=>{for(const change of [{incomplete:true},{round:2},{status:'completed'}]){const t=failed();Object.assign(t.checkpoints[1],change);assert.deepEqual(selectRetries(t,fixes),[])}});
test('missing start or operation prevents execution',()=>{const t=failed();t.tools=3;assert.equal(plan(t).steps[1].through,3);assert.deepEqual(selectRetries(t,fixes),[]);t.tools=1;t.checkpoints.shift();assert.equal(plan(t).blockedBy,'missing_start')});
test('active, cancelled and completed tasks are never replayed',()=>{const t=failed();for(const status of ['running','cancelled','completed'])assert.deepEqual(selectRetries({...t,status},fixes),[]);assert.deepEqual(selectRetries({...t,cloudOperation:{}},fixes),[])});
test('mixed queue: verified fix cannot enqueue an earlier successful step',()=>{
  const t=file(),failure=failed();t.tools=2;
  t.operations.push({...failure.operations[0],seq:2});
  t.checkpoints.push({...failure.checkpoints[1],seq:2});
  assert.deepEqual(selectRetries(t,fixes),[2]);
  t.fileChecks[0].state='changed';
  assert.deepEqual(selectRetries(t,fixes),[]);
});
