'use strict';
const {test}=require('node:test'), assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(__dirname+'/../public/js/task-card.js','utf8');
const taskId='ad15eb3b-1339-4b14-b93b-6109865b1190';
const file={fileId:'one',name:'<script>.txt',size:3,available:true,url:'/api/cloud/file?path=~%2Ftest.txt',registeredAt:1};
const tick=()=>new Promise(ok=>setImmediate(ok));
function setup(lang){
  const m={id:'m',r:'a',err:'offline',taskId},c={id:'c',msgs:[m]},downloads=[],requests=[],resumeMap=new Map();
  const box={dataset:{taskSlot:'0'},isConnected:true,replaceChildren(){this.innerHTML=''},setAttribute(){},removeAttribute(){}};
  const row={mid:'m',taskId,status:'interrupted',files:[file]};
  const x={row,box,m,downloads,requests,resumeMap,ok:true};
  const card=vm.runInNewContext(src+'\nTaskCard',{cur:()=>c,resumeMap,AbortController,clearTimeout,
    setTimeout:f=>{x.next=f;},toast(){},esc:s=>s.replaceAll('<','&lt;'),window:{addEventListener(){}},
    document:{documentElement:{lang},addEventListener(){},createElement:()=>({click(){downloads.push(this.href)}})},
    fetch:async(url,opts)=>{requests.push([url,opts.method||'GET']);return {ok:x.ok,json:async()=>x.row}}});
  x.slot=()=>card.slot(m,0);x.mount=async()=>{card.mount(c,{querySelectorAll:()=>[box]});await tick()};
  x.click=async()=>{box.onclick({target:{closest:()=>({dataset:{file:'0'}})},stopPropagation(){}});await tick()};return x;
}
for(const lang of ['ru','en']){
  test(lang+' interrupted: escape names, recheck before download, no generation',async()=>{
    const x=setup(lang);assert.ok(x.slot());await x.mount();await x.mount();assert.equal(x.requests.length,1);
    assert.match(x.box.innerHTML,lang==='ru'?/Скачать/:/Download/);assert.doesNotMatch(x.box.innerHTML,/<script>/);
    await x.click();assert.deepEqual(x.downloads,[file.url]);assert.deepEqual(x.requests,Array(2).fill(['/api/chat/task?taskId='+taskId,'GET']));
    assert.equal(x.m.err,'offline');assert.ok(!JSON.stringify(x.m).includes(file.url));
  });
  test(lang+' changed, missing and external URLs cannot download',async()=>{
    const x=setup(lang);await x.mount();x.row.files=[{...file,available:false,reason:'changed'},{...file,available:false,reason:'missing_or_unsafe'},{...file,url:'https://invalid.example'}];
    await x.click();assert.deepEqual(x.downloads,[]);assert.doesNotMatch(x.box.innerHTML,/data-file=/);
  });
  test(lang+' mismatched message or task and forbidden response',async()=>{
    for(const patch of [{mid:'other'},{taskId:'other'},null]){const x=setup(lang);if(!patch)x.ok=false;else Object.assign(x.row,patch);await x.mount();assert.doesNotMatch(x.box.innerHTML,/data-file=/);assert.match(x.box.innerHTML,/data-refresh/)}
  });
  test(lang+' running task gets late files',async()=>{
    const x=setup(lang);x.row.files=[];x.row.status='running';await x.mount();assert.equal(x.box.hidden,false);
    x.row.status='cancelled';x.row.files=[file];await x.next();assert.match(x.box.innerHTML,/data-file=/);
  });
  test(lang+' no card for success or legacy; partial and reconnect supported',()=>{
    const x=setup(lang);delete x.m.err;assert.equal(x.slot(),'');x.m.diag={outcome:'no_progress'};assert.ok(x.slot());
    x.m.live=true;assert.equal(x.slot(),'');x.resumeMap.set('c',true);assert.ok(x.slot());delete x.m.taskId;assert.equal(x.slot(),'');
  });
  test(lang+' stale reply ignored after regeneration',async()=>{
    const x=setup(lang);const p=x.mount();delete x.m.taskId;await p;assert.equal(x.box.innerHTML,'');assert.equal(x.box.hidden,true);
  });
  test(lang+' no registered files: no misleading card',async()=>{
    const x=setup(lang);x.row.files=[];await x.mount();assert.equal(x.box.hidden,true);
  });
}
for(const lang of ['ru','en'])test(`${lang}: task with exhausted steps uses the task card`,()=>{
 const x=setup(lang);delete x.m.err;x.m.more=1;assert.ok(x.slot());delete x.m.taskId;assert.equal(x.slot(),'');
});
