'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {Readable}=require('node:stream');
const {create,config,clean,address,filename}=require('../browser-cloud');
const {copyApp,rm,seed,startServer}=require('../test/helpers');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function make(options={}){
 const map=new Map(),saves=[];
 const kv={get:k=>structuredClone(map.get(k)),set:(k,v)=>map.set(k,structuredClone(v)),del:k=>map.delete(k)};
 const vault=create({kv,policy:()=>({...config({mb:1}),limit:2}),quota:()=>100,
  fetchFile:async()=>Object.assign(Readable.from([Buffer.from('abc')]),{headers:{'content-length':'3'}}),
  cloud:{async upload(id,q,o,body){let size=0;for await(const buf of body)size+=buf.length;saves.push({id,q,o,size});return {name:o.name,path:o.dir+'/'+o.name};}},...options});
 return {vault,map,saves};
}
function state(url){const t={id:'t',url,doc:1,pinned:true};return {uid:'a',tabs:[t],current:t,revision:1,hold:true};}
test('history is opt-in, bounded, segregated by account and clearable',()=>{
 const {vault}=make(),id='a',s=state('https://a.example/');vault.record(id,s);assert.deepEqual(vault.list(id).history,[]);
 vault.update(id,{op:'remember',on:true});
 for(let i=0;i<85;i++){s.current.url='https://a.example/'+i+'?q=omit#fragment';vault.record(id,s);}
 const d=vault.list(id);assert.equal(d.history.length,80);assert.equal(d.history[0].url,'https://a.example/84');assert.equal(d.tabs[0].pinned,true);assert(!JSON.stringify(d).includes('omit'));assert.equal(vault.list('b').history.length,0);
 vault.update(id,{op:'clear'});assert.equal(vault.list(id).tabs.length,0);assert.equal(vault.list(id).history.length,0);
});
test('private navigation never replaces the previous list',()=>{
 const {vault}=make(),s=state('https://a.example/notes');vault.update('a',{op:'remember',on:true});vault.record('a',s);s.private=true;s.current.url='https://b.example/';vault.record('a',s);
 assert.equal(vault.list('a',true).history.length,0);assert.equal(vault.list('a').tabs[0].url,'https://a.example/notes');
});
test('bookmarks reorder, settings are separate and account deletion removes saved data',()=>{
 const {vault,map}=make();for(const url of ['https://one.example','https://two.example'])vault.update('a',{op:'star',url});vault.update('a',{op:'pin',url:'https://one.example/'});
 vault.update('a',{op:'search',engine:'Bing'});assert.equal(vault.list('a').stars[0],'https://one.example/');assert.equal(vault.list('b').engine,'DuckDuckGo');
 assert.throws(()=>vault.update('a',{op:'search',engine:'unknown'}));vault.remove('a');assert.equal(map.size,0);
});
test('address policy, filename normalization and clamps',()=>{
 assert.equal(clean('https://a.example/docs?q=one#abc'),'https://a.example/docs');assert.throws(()=>address('file:///not-a-site'));assert.throws(()=>address('http://localhost/'));assert(!filename('folder/file.csv').includes('/'));assert.equal(config({mb:999}).mb,120);assert.equal(config({free:2}).free,2);
});
test('download uses existing quota-aware cloud upload and unique names',async()=>{
 const {vault,saves}=make();vault.start('a','https://files.example/test.csv?x=yes');await sleep(40);
 assert.equal(saves.length,1);assert.deepEqual(saves[0],{id:'a',q:100,o:{name:'test.csv',dir:'~/Downloads',uniq:true,length:3},size:3});assert.equal(vault.list('a').jobs[0].status,'done');assert.equal(vault.list('b').jobs.length,0);assert.equal(vault.stats().bytes,3);assert(!JSON.stringify(vault.stats()).includes('test.csv'));
});
test('unknown file length still obeys streaming cap',async()=>{
 const {vault,saves}=make({fetchFile:async()=>Object.assign(Readable.from([Buffer.alloc(1048577)]),{headers:{}})});vault.start('a','https://files.example/test');await sleep(45);
 assert.equal(saves.length,0);assert.equal(vault.list('a').jobs[0].reason,'size');
});
test('no quota, concurrency and cancel',async()=>{
 assert.throws(()=>make({quota:()=>0}).vault.start('a','https://files.example/file'));
 const {vault}=make({fetchFile:(_,signal)=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancel'))))});const id=vault.start('a','https://files.example/file');assert.throws(()=>vault.start('a','https://files.example/file'));vault.update('a',{op:'cancel',id});await sleep(20);assert.equal(vault.list('a').jobs[0].status,'cancelled');
});
test('file transfer requires explicit confirmation and the same document',async()=>{
 const {vault}=make(),s=state('https://a.example/'),t=s.current;let count=0;
 t.page={url:()=>t.url,evaluate:async()=>1,$:async()=>({dispose:async()=>{},evaluate:async()=>{count++;return true;}})};
 const b={origin:'https://a.example',size:3,name:'doc',tab:'t',doc:1,revision:1,data:'YWJj'};b.token=(await vault.prepare(s,b)).token;
 await assert.rejects(vault.send(s,b));b.confirm=true;b.token=(await vault.prepare(s,b)).token;t.doc++;await assert.rejects(vault.send(s,b));assert.equal(count,0);
 b.doc=2;b.token=(await vault.prepare(s,b)).token;await vault.send(s,b);await assert.rejects(vault.send(s,b));assert.equal(count,1);s.shared=true;await assert.rejects(vault.prepare(s,b));
});
test('HTTP settings survive restart; admin ceilings apply to interactive tabs',async t=>{
 const dir=copyApp();seed(dir);let app;t.after(async()=>{await app?.stop();rm(dir);});
 const boot=()=>startServer(dir,{CLOUD_RUNNER:'off',PROBE_MODELS:'off',AGENT_CHECK:'off',NODE_PATH:process.env.NODE_PATH||''});app=await boot();
 const login=await app.req('POST','/api/admin/login',{body:{password:'Test-Admin-Pass-2026'}});const headers={Authorization:'Bearer '+login.json.token};
 const token='tok1',lib='/api/browser/library',admin='/api/admin/browser';
 assert.equal((await app.req('GET',lib)).status,401);
 assert.equal((await app.req('POST',admin,{headers,body:{browser:true,act:true,cloudPolicy:{free:2,mb:4}}})).status,200);
 const data=(await app.req('GET',admin,{headers})).json;assert.equal(data.cloudPolicy.free,2);assert.equal(data.metrics.tabs,0);
 const installed=data.installed;
 if(!installed){t.diagnostic('Browser adapter not available; checked settings only');return;}
 const change=body=>app.req('POST',lib,{token,body});
 assert.equal((await change({op:'search',engine:'Yandex'})).status,200);assert.equal((await change({op:'star',url:'https://notes.example/'})).status,200);
 const input=type=>app.req('POST','/api/browser/input',{token,body:{type}});assert.equal((await input('start')).json.limit,2);assert.equal((await input('new')).status,200);assert.equal((await input('new')).status,409);
 await app.stop();app=await boot();const saved=(await app.req('GET',lib,{token})).json;assert.equal(saved.engine,'Yandex');assert.deepEqual(saved.stars,['https://notes.example/']);assert.equal(saved.policy.limit,2);
});

test('incomplete and interrupted downloads never appear as completed',async()=>{
 for(const interrupted of [false,true]){
  const src=Readable.from((async function*(){yield Buffer.from('ab');if(interrupted)throw Error('offline');})());
  const {vault,saves}=make({fetchFile:async()=>Object.assign(src,{headers:{'content-length':'12'}})});
  vault.start('a','https://files.example/test.txt');
  for(let i=0;i<100&&vault.stats().running;i++)await sleep(10);
  const job=vault.list('a').jobs[0];assert.equal(job.status,'failed');assert.equal(job.path,undefined);
  assert.equal(vault.stats().completed,0);assert.equal(saves.length,0);
 }
});
test('Chromium: persistent pinned tabs can be reopened after server restart by clean URL', {skip:!require('../browser').available(),timeout:60000},async t=>{
 const dir=copyApp();seed(dir);let app;t.after(async()=>{await app?.stop();rm(dir);});
 const env={CLOUD_RUNNER:'off',PROBE_MODELS:'off',AGENT_CHECK:'off',NODE_OPTIONS:'--require="'+require.resolve('./fixtures/browser-core.cjs')+'"'};
 for(const k of ['NODE_PATH','LD_LIBRARY_PATH','CHROMIUM_PATH','BROWSER_NO_SANDBOX','TMPDIR','HOME'])if(process.env[k])env[k]=process.env[k];
 const token='tok1',base='/api/browser/',boot=()=>startServer(dir,env);
 const req=async(path,body)=>{const r=await app.req(body?'POST':'GET',base+path,{token,body});assert.equal(r.status,200,r.text.slice(0,125));return r.json;};
 const act=(type,opts={})=>req('input',{type,...opts});app=await boot();
 await req('library',{op:'remember',on:true});await act('start');
 await act('navigate',{url:'https://a.example/next?omitted=on#anchor'});await act('pin');await act('new');
 await act('navigate',{url:'https://b.example/'});await act('close');await app.stop();app=await boot();
 const list=(await req('library')).tabs;assert.deepEqual(list,[{url:'https://a.example/next',pinned:true,active:false},{url:'https://b.example/',pinned:false,active:true}]);
 assert.equal((await req('state')).closed,true);await act('start');
 for(const [i,item] of list.entries()){if(i)await act('new');await act('navigate',{url:item.url});if(item.pinned)await act('pin');}
 const state=await req('state');assert.deepEqual(state.tabs.map(({url,pinned,id})=>({url,pinned,active:id===state.active})),list);await act('close');
});
