'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {copyApp,seed,rm}=require('../test/helpers');
function fixture(t){
  const root=copyApp();seed(root,{users:['a','b'].map(id=>({id,login:'user'+id,email:id+'@example.org'}))});
  const store=require(root+'/db');
  t.after(()=>{store.db.close();rm(root);});
  store.tasks.start('a','t','m');
  store.tasks.record('a','t',{tools:1,requests:1});
  return {...store,root,points:()=>store.tasks.get('a','t').checkpoints};
}
const op={seq:1,round:1,tool:'computer_run',cid:null,status:'completed',reason:null,exitCode:0,signal:null,startedAt:1,finishedAt:2,durationMs:1};
test('start is not an executed step; snapshot counts UTF-8 without copying response or output',t=>{
  const {tasks,points}=fixture(t);
  assert.deepEqual(points().map(c=>[c.seq,c.kind,c.status,c.requests]),[[0,'start',null,0]]);
  const write=tasks.results.writer('a','t');write({t:'секрет 🌍'});
  tasks.operation('a','t',op,()=>tasks.results.output('a','t',op,{agres:{out:'private'}}));
  const p=points()[1];assert.equal(p.textBytes,Buffer.byteLength('секрет 🌍'));
  assert.deepEqual(p.channels,['out']);assert.equal(p.requests,1);assert.equal(p.round,1);
  assert.doesNotMatch(JSON.stringify(p),/секрет|private/);
  write({reset:true});write({t:'new'});assert.deepEqual(points()[1],p);
});
test('owner, worker, duplicate and late writes cannot forge boundaries',t=>{
  const {tasks,db,points}=fixture(t);
  assert.equal(tasks.get('b','t'),null);
  assert.equal(tasks.operation('b','t',op),false);
  assert.equal(require('../task-store')(db).operation('a','t',op),false);
  assert.equal(tasks.operation('a','t',op),true);
  assert.equal(tasks.operation('a','t',op,()=>assert.fail()),false);
  tasks.record('a','t',{tools:2},'complete');
  assert.equal(tasks.operation('a','t',{...op,seq:2}),false);assert.equal(points().length,2);
});
test('output failure rolls back the operation and preview; fallback marks incomplete',t=>{
  const {tasks,points}=fixture(t);
  assert.throws(()=>tasks.operation('a','t',op,()=>{
    tasks.results.output('a','t',op,{agres:{out:'lost'}});throw Error('rollback');
  }),/rollback/);
  const row=tasks.get('a','t');assert.deepEqual(row.operations,[]);assert.deepEqual(row.results.outputs,[]);
  assert.equal(points().length,1);tasks.operation('a','t',op,()=>false);assert.equal(points()[1].incomplete,true);
});
test('outer transaction rollback leaves no phantom checkpoint',t=>{
  const {tx,tasks,points}=fixture(t);
  assert.throws(()=>tx(()=>{tasks.operation('a','t',op);throw Error('abort');}),/abort/);
  assert.equal(points().length,1);assert.equal(tasks.operation('a','t',op),true);
});
test('non-success statuses are retained, including background launch and gaps',t=>{
  const {tasks,points}=fixture(t);
  const states=['launched','failed','unknown','skipped','cancelled'];tasks.record('a','t',{tools:6});
  states.forEach((status,i)=>tasks.operation('a','t',{...op,seq:i+2,status,exitCode:null}));
  assert.deepEqual(points().slice(1).map(p=>p.status),states);
  assert.equal(points()[1].seq,2);
});
test('late final cancelled operation remains cancelled',t=>{
  const {tasks,points}=fixture(t);tasks.record('a','t',{},'cancelled');
  tasks.operation('a','t',{...op,status:'cancelled',exitCode:null});
  assert.equal(points()[1].status,'cancelled');assert.equal(tasks.get('a','t').status,'cancelled');
});
test('owner removal cascades to checkpoint history',t=>{
  const {tasks,users,db}=fixture(t);tasks.operation('a','t',op);users.remove('a');
  assert.equal(db.prepare('SELECT count(*) n FROM chat_task_checkpoints').get().n,0);
});
test('upgrade preserves older operations without inventing historical checkpoints',t=>{
  const {root,db,tasks}=fixture(t);tasks.operation('a','t',op);tasks.record('a','t',{},'complete');
  db.exec('DROP TABLE chat_task_checkpoints');delete require.cache[require.resolve(root+'/db')];
  const next=require(root+'/db');try {
    const old=next.tasks.get('a','t');assert.deepEqual(old.checkpoints,[]);assert.equal(old.operations.length,1);
    next.tasks.start('a','new','m');assert.equal(next.tasks.get('a','new').checkpoints.length,1);
    assert.deepEqual(next.db.prepare('PRAGMA foreign_key_check').all(),[]);
  } finally {next.db.close();}
});
