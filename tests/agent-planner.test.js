'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs');
const {copyApp,seed,startServer,rm}=require('../test/helpers');
const planner=require('../agent-planner');
const init={title:'Релиз',items:[{text:'Сохранить файл',kind:'change'},{text:'Запустить тесты',kind:'run'}]};
const change=(id,status='completed')=>({id,status});
function fresh(){const root=copyApp();seed(root,{users:['a','b'].map(id=>({id,login:'user'+id,plan:'pro',until:Date.now()+1e10})),sessions:{one:'a',two:'b'}});return root;}
function fixture(t){
 const d=fresh(),before=new Set(process.listeners('exit')),store=require(d+'/db');const cleanup=process.listeners('exit').filter(x=>!before.has(x));t.after(()=>{store.db.close();for(const f of cleanup)process.off('exit',f);rm(d);});const s=store.tasks,p=planner.create(store.db);s.start('a','t','m');let seq=0;
 const call=(tool,args={},res={},incomplete=false)=>{
  s.record('a','t',{tools:++seq});const op={seq,round:seq,tool,status:'completed',startedAt:1,finishedAt:1,durationMs:0,cid:null,exitCode:null,signal:null,reason:null,...res};
  const c=planner.NAMES.has(tool)?p.prepare('a','t',seq,tool,args):null;
  assert(s.operation('a','t',op,()=>{c?.commit();return !incomplete;}));return c?.snapshot;
 };
 const get=()=>p.load('a','t').workPlan,update=(id,state)=>call('plan_update',change(id,state));
 return {s,p,call,get,update,store,init:()=>call('plan_create',init)};
}
test('creation, stable ids, one active item, add, automatic advance and durable proof',t=>{
 const f=fixture(t);f.init();f.call('computer_write');const v=f.update(1);assert.deepEqual(v.items.map(x=>x.status),['completed','running']);assert.deepEqual(v.items[0].proof,{seq:2,tool:'computer_write'});
 f.call('plan_add',{items:[{text:'Проверить сайт',kind:'browser'}]});assert.equal(f.get().items.at(-1).id,3);assert(f.get().items[2].added);
 f.call('computer_run',{},{exitCode:0});f.update(2);f.call('browser_open');f.update(3);assert(f.get().items.every(x=>x.status==='completed'));f.update(2,'running');assert(!f.get().items[1].proof);assert.equal(f.update(2).items[1].status,'review');
});
test('invalid payloads, repeated creation, duplicates and item limits cannot replace previous plan',t=>{
 const f=fixture(t);assert.throws(()=>f.call('plan_create',{...init,owner:'b'}));const v=f.init();assert.throws(f.init);
 for(const obj of [{text:' ',kind:'run'},{text:'Запустить тесты',kind:'read'},{text:'Z',kind:'__proto__'},{text:'Z',kind:'run',proof:42},{text:'Z'.repeat(141),kind:'read'}])assert.throws(()=>f.call('plan_add',{items:[obj]}));
 assert.throws(()=>f.call('plan_add',{items:Array.from({length:15},(_,i)=>({kind:'read',text:String(i)}))}));
 assert.throws(()=>f.update(0));assert.throws(()=>f.update(2));assert.throws(()=>f.update(1,'ok'));assert.deepEqual(f.get(),v);
});
for(const [label,tool,res,partial] of [['no exit','computer_run',{}],['failed','computer_run',{status:'failed',exitCode:7}],['background','computer_run',{status:'launched'}],['skipped','computer_run',{status:'skipped'}],['cancelled','computer_run',{status:'cancelled'}],['wrong tool','computer_read',{}],['checkpoint incomplete','run_python',{exitCode:0},true],['conflicting code','run_python',{exitCode:2}]])test('no checkmark: '+label,t=>{
 const f=fixture(t);f.init();f.update(2,'running');f.call('computer_run',{},{exitCode:0});f.call(tool,{},res,partial);const item=f.update(2).items[1];assert.equal(item.status,'review');assert(!item.proof);
});
test('paused, skipped, failed and interrupted steps are distinct; ownership and cascade',t=>{
 const f=fixture(t);f.init();f.update(1,'failed');f.update(1,'waiting');assert.equal(f.get().items[0].status,'waiting');f.update(1,'skipped');assert.equal(f.get().items[1].status,'running');
 assert.equal(f.p.load('b','t'),null);assert.throws(()=>f.p.prepare('b','t',4,'plan_update',change(1)));
 f.s.record('a','t',{},'cancelled');assert.equal(f.get().items[1].status,'review');assert.throws(()=>f.p.prepare('a','t',4,'plan_update',change(2)));f.store.users.remove('a');assert.equal(f.store.db.prepare('SELECT count(*) n FROM chat_task_plans').get().n,0);
});
test('HTTP: streamed snapshots, failed test, retry, no fake timeline ops, restart and private reads',{timeout:30000},async t=>{
 const dir=fresh(),seen=[];let app;
 const rounds=[[['plan_create',init],['computer_write',{path:'~/demo.txt',content:'hello'}]],[['plan_update',change(1)],['computer_run',{command:'exit 2'}]],[['plan_update',change(2)]],[['plan_update',change(2,'running')],['computer_run',{command:'printf ok'}]],[['plan_update',change(2)]]];
 const mock=http.createServer(async(req,res)=>{let str='';for await(const c of req)str+=c;const body=JSON.parse(str);if(!body.stream)return res.end(JSON.stringify({choices:[{message:{content:'ok'}}]}));const calls=rounds[seen.length];seen.push(body);const delta=calls?{tool_calls:calls.map(([name,args],index)=>({index,id:'t'+seen.length+'_'+index,type:'function',function:{name,arguments:JSON.stringify(args)}}))}:{content:'Finished.'};res.writeHead(200,{'Content-Type':'text/event-stream'});res.end('data: '+JSON.stringify({choices:[{delta,finish_reason:calls?'tool_calls':'stop'}]})+'\n\ndata: [DONE]\n\n');});
 await new Promise(r=>mock.listen(0,'127.0.0.1',r));t.after(async()=>{if(app)await app.stop();mock.closeAllConnections();mock.close();rm(dir);});
 fs.writeFileSync(dir+'/data/models.json',JSON.stringify([{id:'m',name:'Mock',modelId:'mock',baseUrl:`http://127.0.0.1:${mock.address().port}`,apiKey:'dummy'}]));fs.writeFileSync(dir+'/data/settings.json',JSON.stringify({browser:false,selfcheck:false,code:false}));
 const boot=()=>startServer(dir,{CLOUD_RUNNER:'local',PROBE_MODELS:'off'});app=await boot();const body={mid:'m1',model:'m',cloud:true,timeline:1,planner:1,messages:[{role:'user',content:'Подготовь файл и проверь его'}]};
 const r=await app.req('POST','/api/chat',{token:'one',body});assert.equal(r.status,200);const events=r.text.split('\n').filter(x=>x.startsWith('{')).map(x=>JSON.parse(x));
 assert(seen[0].tools.some(t=>t.function.name==='plan_create'));assert.match(seen[0].messages[0].content,/ЖИВОЙ ПЛАН/);
 const plans=events.map(x=>x.workPlan).filter(Boolean);assert.deepEqual(plans.map(x=>x.items[1].status),['pending','running','review','running','completed'],r.text.slice(-1800));assert.deepEqual(events.filter(x=>x.tl?.tool).map(x=>x.tl.tool),['computer_write','computer_run','computer_run']);
 const task=r.headers.get('x-premier-task-id'),url='/api/chat/task?workPlan=1&taskId='+task;
 assert.equal((await app.req('GET',url,{token:'two'})).status,404);assert.equal((await app.req('GET',url)).status,401);
 const saved=async()=>{const a=await app.req('GET',url,{token:'one'});assert.match(a.headers.get('cache-control'),/no-store/);assert.deepEqual(a.json.workPlan,plans.at(-1));assert.equal(a.json.mid,'m1');};await saved();
 const replay=await app.req('GET','/api/chat/resume?g=m1&from=0&taskId='+task,{token:'one'});assert.match(replay.text,/workPlan/);
 await app.stop();app=await boot();await saved();
 await app.req('POST','/api/chat',{token:'one',body:{...body,mid:'legacy',planner:0}});assert(!seen.at(-1).tools.some(t=>t.function.name.startsWith('plan_')));
});

test('rollback: plan, journal and checkpoint move atomically when the checkpoint fails',t=>{
 const f=fixture(t);const first=f.init();f.call('computer_write');
 f.store.db.exec(`CREATE TRIGGER fail_capture BEFORE INSERT ON chat_task_checkpoints WHEN NEW.seq=3 BEGIN SELECT RAISE(ABORT,'fixture: capture failed'); END;`);
 assert.throws(()=>f.update(1),/capture failed/);assert.deepEqual(f.get(),first);
 const row=f.s.get('a','t');assert.equal(row.operations.at(-1).seq,2);assert.equal(row.checkpoints.at(-1).seq,2);
});
test('pre-planner database upgrades twice without changing the task journal',t=>{
 const d=fresh();let store=require(d+'/db');t.after(()=>{store.db.close();rm(d);});
 store.tasks.start('a','before','m0');store.tasks.record('a','before',{},'complete');const before=store.tasks.get('a','before');store.db.exec('DROP TABLE chat_task_plans');
 for(let i=0;i<2;i++){
  store.db.close();delete require.cache[require.resolve(d+'/db')];store=require(d+'/db');
  assert.deepEqual(store.tasks.get('a','before'),before);assert.equal(planner.create(store.db).load('a','before').workPlan,null);
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(),[]);
 }
});

test('HTML check cannot close a browser item on failure or conceal a file change',t=>{
 const f=fixture(t);f.call('plan_create',{title:'Site',items:[{kind:'change',text:'Save'},{kind:'browser',text:'Check'}]});
 f.call('computer_write');f.call('project_check',{},{status:'failed',reason:'tool_error'});assert.equal(f.update(1).items[0].proof.tool,'computer_write');
 f.call('project_check',{},{status:'failed',reason:'tool_error'});assert.equal(f.update(2).items[1].status,'review');
 f.update(2,'running');f.call('project_check');assert.equal(f.update(2).items[1].proof.tool,'project_check');
});
