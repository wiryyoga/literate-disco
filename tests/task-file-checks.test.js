'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs');
const {copyApp,seed,rm}=require('../test/helpers');
function fixture(t){
  const root=copyApp();seed(root);const {db,tasks}=require(root+'/db');
  t.after(()=>{db.close();rm(root);});
  const home=root+'/data/cloud/u1/',file=home+'out';fs.mkdirSync(home,{recursive:true});
  tasks.start('u1','t','m');let seq=0;
  function add(tool='computer_write',name='out',move,complete=true){
    tasks.record('u1','t',{tools:++seq});
    const op={seq,round:1,tool,status:'completed',startedAt:1,finishedAt:2,durationMs:1,cid:null,exitCode:null,reason:null,signal:null};
    tasks.operation('u1','t',op,()=>{
      assert.ok(tasks.files.register('u1','t',seq,'cloud',name,move));return complete;
    });
  }
  fs.writeFileSync(file,'old');add();
  const read=()=>tasks.get('u1','t');
  async function rename(){
    await tasks.files.execute('u1','t','computer_move',{from:'~/out',to:'~/new'},async()=>{
      fs.renameSync(file,home+'new');return {text:'Готово: moved'};
    },(name,move)=>add('computer_move',name,move),assert.fail);
  }
  return {home,file,db,tasks,add,read,rename,check:()=>read().fileChecks[0]};
}
test('fresh result, private metadata, read-only checks',t=>{
  const {read,check,tasks,home}=fixture(t);const before=read();
  assert.equal(check().state,'unchanged');assert.ok(check().reusable);assert.deepEqual(read(),before);
  assert.equal(tasks.get('u2','t'),null);assert.ok(!JSON.stringify(check()).includes(home));
});
test('edit supersedes original without losing references',t=>{
  const {file,add,check}=fixture(t);const id=check().fileId;fs.writeFileSync(file,'fixed');add('computer_edit');
  assert.equal(check().fileId,id);assert.deepEqual(check().steps,[1,2]);assert.deepEqual(check().editedAt,[2]);assert.ok(check().reusable);
});
test('verified move then edit retains identity and resolves current download',async t=>{
  const {home,rename,read,check,add}=fixture(t);const id=check().fileId;await rename();
  assert.equal(read().files.length,1);assert.match(read().files[0].url,/new$/);assert.equal(check().fileId,id);
  fs.writeFileSync(home+'new','edited');add('computer_edit','new');
  assert.deepEqual(check().movedAt,[2]);assert.deepEqual(check().editedAt,[3]);assert.ok(check().reusable);
});
test('unobserved rename is not inferred by name or content',t=>{
  const {file,home,check}=fixture(t);fs.renameSync(file,home+'other');assert.equal(check().state,'missing');assert.ok(!check().reusable);
});
test('changed source is not joined to a later move',async t=>{
  const {file,rename,read}=fixture(t);fs.writeFileSync(file,'other');await rename();
  assert.deepEqual(read().fileChecks.map(c=>c.steps),[[1],[2]]);
});
test('same-size substitution keeps historical success but blocks reuse',t=>{
  const {file,home,read,check}=fixture(t);fs.writeFileSync(home+'tmp','new');fs.renameSync(home+'tmp',file);
  assert.equal(check().state,'changed');assert.ok(!check().reusable);assert.equal(read().files[0].url,null);
  assert.equal(read().progress.completedThrough,1);assert.equal(fs.readFileSync(file,'utf8'),'new');
});
test('deletion and unsafe links have distinct states',t=>{
  const {file,check}=fixture(t);fs.unlinkSync(file);assert.equal(check().state,'missing');assert.ok(!check().downloadable);
  fs.symlinkSync('absent',file);assert.equal(check().state,'unavailable');assert.ok(!check().reusable);
});
test('hard link fails closed',t=>{
  const {file,check}=fixture(t);fs.linkSync(file,file+'2');assert.equal(check().state,'unavailable');assert.ok(!check().downloadable);
});
test('direct streaming supports large files',t=>{
  const {file,add,check}=fixture(t);fs.truncateSync(file,25000001);add();assert.equal(check().reason,null);
  assert.equal(check().downloadable,true);assert.ok(check().reusable);
});
test('missing registry reference is not silently dropped',t=>{
  const {db,check}=fixture(t);db.exec('DELETE FROM chat_task_files');assert.equal(check().state,'unregistered');assert.ok(!check().reusable);
});
test('incomplete checkpoint does not authorize reuse',t=>{
  const {add,check}=fixture(t);add('computer_edit','out',null,false);assert.ok(check().downloadable);assert.ok(!check().reusable);
});
test('legacy files without checkpoints remain downloadable only',t=>{
  const {db,check}=fixture(t);db.exec('DELETE FROM chat_task_checkpoints');assert.deepEqual(check().steps,[]);assert.ok(check().downloadable);assert.ok(!check().reusable);
});
