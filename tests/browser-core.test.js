'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {create,observeScript,inspectScript}=require('../browser-session');
const allowed=require('../browser').allowed;
const A='https://a.example/', B='https://b.example/';
function fixture(t){
  const pages=[],calls=[];
  const browser={allowed,async openPage(){
    let address='about:blank';
    const page=Object.assign(new EventEmitter(),{
      url:()=>address, title:async()=>new URL(address).hostname,mainFrame:()=>page,
      goto:async url=>{address=url;page.emit('framenavigated',page);},
      reload:async()=>page.goto(address),screenshot:async()=>Buffer.from(address),
      evaluate:async fn=>fn===observeScript?{items:[],text:'Article'}:fn===inspectScript?{field:true,label:'Query'}:null,
      click:async()=>calls.push('click'),mouse:{click:async()=>calls.push('mouse')},
      keyboard:{down:async()=>{},up:async()=>{},press:async()=>{},type:async()=>calls.push('type')},focus:async()=>{},
    });
    pages.push(page);return {page,close:async()=>{page.closed=true;}};
  }};
  const s=create({browser,settleMs:1,holdWaitMs:1000});t.after(()=>s.closeAll());
  const input=(type,data={})=>s.input('me',{tab:s.status('me').active,type,...data});
  const model=(name,args={})=>s.act('me','browser_'+name,args);
  return {s,input,model,pages,calls};
}
test('start is lazy; concurrent creation never allocates a seventh tab',async t=>{
  const {s,input,pages}=fixture(t);const first=await input('start');
  assert.equal(first.hold,true);assert.equal(first.limit,6);
  const results=await Promise.allSettled(Array.from({length:10},()=>s.input('me',{type:'new'})));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,5);assert.equal(pages.length,0);
  for(const type of ['new','restore','duplicate'])await assert.rejects(input(type),/6/);
  assert.equal(s.status('me').tabs.length,6);
  assert.equal((await input('start')).tabs.length,6);
});
test('isolated pages: stale tab input, pin boundary, restore by URL, disposal',async t=>{
  const {s,input,pages,calls}=fixture(t);const first=(await input('start')).active;
  await input('navigate',{url:A});const second=(await input('new')).active;await input('navigate',{url:B});
  assert.deepEqual(s.status('me').tabs.map(t=>t.url),[A,B]);
  await assert.rejects(input('click',{tab:first,x:10,y:20}),/Вкладка/);assert.deepEqual(calls,[]);
  await input('pin',{id:second});await input('move',{id:first,index:0});assert.equal(s.status('me').tabs[0].id,second);
  await input('switch',{id:first});assert.equal((await s.frame('me')).image.toString(),A);
  await input('remove',{id:second});assert.ok(pages[1].closed);const restored=await input('restore');assert.equal(restored.url,B);assert.notEqual(restored.active,second);assert.equal(restored.canRestore,false);
  await input('remove');const last=await input('remove');assert.equal(last.tabs.length,1);assert.equal(last.url,'');assert.ok(pages.every(p=>p.closed));
  await input('close');assert.equal(s.status('me').closed,true);assert.equal((await input('start')).canRestore,false);
});
test('new and switched tabs remain scoped to their account',async t=>{
  const {s,input}=fixture(t);await input('start');await input('navigate',{url:A});const other=await s.input('other',{type:'start'});
  assert.equal(other.tabs.length,1);assert.equal(other.url,'');await assert.rejects(input('switch',{id:other.active}),/Нет такой/);
  await input('close');assert.equal(s.status('other').active,other.active);
});
for(const change of ['switch','navigate','reload','away-and-back','redirect'])test('cancel delayed model action on '+change,async t=>{
  const {input,model,calls,pages,s}=fixture(t);await model('open',{url:A});const first=s.status('me').active;
  await input('hold',{on:true});const action=change==='navigate'?'type':'click';
  const pending=model(action,{ref:1,text:'example'});
  if(change==='redirect')await pages[0].goto(B);
  else if(change==='navigate')await input('navigate',{url:B});
  else if(change==='reload')await input('reload');
  else {await input('new');if(change==='away-and-back')await input('switch',{id:first});}
  await input('hold',{on:false});const r=await pending;
  assert.equal(r.executed,false);assert.equal(r.errorKind,'gone');assert.deepEqual(calls,[]);
});
test('no stale ref from a previously observed tab, fresh observation restores control',async t=>{
  const {input,model,calls}=fixture(t);await model('open',{url:A});await input('hold',{on:true});
  await input('new');await input('navigate',{url:B});await input('hold',{on:false});
  assert.equal((await model('click',{ref:1})).executed,false);assert.deepEqual(calls,[]);
  assert.equal((await model('open',{url:B})).executed,true);assert.equal((await model('click',{ref:1})).executed,true);
  assert.deepEqual(calls,['click']);
});
test('returning control without changing the document resumes the model on the same page',async t=>{
  const {input,model,calls}=fixture(t);await model('open',{url:A});await input('hold',{on:true});const pending=model('click',{ref:1});
  await input('pin');await input('hold',{on:false});assert.equal((await pending).executed,true);assert.deepEqual(calls,['click']);
});
test('a late frame from a background tab cannot replace the active image',async t=>{
  const {s,input,pages}=fixture(t);await input('start');await input('navigate',{url:A});let finish;
  pages[0].screenshot=()=>new Promise(r=>{finish=r;});const old=s.frame('me');await input('new');finish(Buffer.from('old'));
  assert.equal(await old,null);assert.equal((await s.frame('me')).image,null);
});

const chromium=require('../browser');
test('Chromium: first handoff clicks on same tab; reload cancels a deferred click; six live documents', {skip:!chromium.available(),timeout:60000},async t=>{
  const html=raw=>({contentType:'text/html',body:`<title>Page ${new URL(raw).pathname}</title><a href="/next">Next</a><p>Article</p>`});
  const s=create({browser:{allowed,openPage:opts=>chromium.openPage({...opts,assetResolver:html})},settleMs:50});
  t.after(async()=>{await s.closeAll();await chromium.close();});
  const input=(type,data={})=>s.input('me',{tab:s.status('me').active,type,...data});
  const modelClick=()=>s.act('me','browser_click',{ref:1});
  const opened=await s.act('me','browser_open',{url:A});assert.ok(opened.image);assert.match(opened.text,/Next/);
  await input('hold',{on:true});const click=modelClick();await input('hold',{on:false});assert.equal((await click).page.url,A+'next');
  await input('hold',{on:true});const old=modelClick();await input('reload');await input('hold',{on:false});assert.equal((await old).errorKind,'gone');
  await input('hold',{on:true});const first=s.status('me').active;
  for(let i=1;i<6;i++){await input('new');await input('navigate',{url:B+i});}
  assert.equal(s.status('me').tabs.filter(t=>t.loaded).length,6);await assert.rejects(input('new'),/6/);
  const original=await input('switch',{id:first});assert.equal(original.url,A+'next');assert.ok((await s.frame('me')).image);
});


test('Browser Core: English controls and action errors, unchanged page titles',()=>{
  const {localizeResponse}=require('../language');
  const req={url:'/api/browser/input?lang=en',headers:{}};
  for(const error of ['Доступно до 6 вкладок','Вкладка изменилась','Слишком много действий, подождите немного','Запрос устарел','Нужен адрес HTTP или HTTPS','Сначала нажмите «Взять управление»','Интерактивный браузер недоступен']){
    const title='Вкладка изменилась';
    const result=localizeResponse(req,{error,title});
    assert.doesNotMatch(result.error,/[а-яё]/i);assert.equal(result.title,title);
    assert.equal(localizeResponse({...req,url:'/api/browser/input?lang=ru'},{error}).error,error);
  }
  const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../public/en/chat.html'),'utf8');
  const section=html.match(/<div id="pBrowser"[\s\S]+?id="brEnd"[\s\S]+?<\/button>/)[0];
  assert.doesNotMatch(section,/[а-яё]/i);assert.match(section,/aria-label="New tab"/);assert.match(section,/aria-label="Go"/);
  assert.match(html,/id="brLaunch"[^\n]+>Browser</);
});
