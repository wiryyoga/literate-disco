'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
const src=fs.readFileSync(__dirname+'/../public/js/task-card.js','utf8');
function setup(lang){
 const c={id:'c',msgs:[]},liveMap=new Map(),events={},calls=[];
 const card=vm.runInNewContext(src+'\nTaskCard',{window:{addEventListener(){}},document:{documentElement:{lang},addEventListener(k,f){events[k]=f}},cur:()=>c,stop:id=>calls.push(id),liveMap,esc:s=>String(s).replaceAll('<','&lt;'),OPEN:new Set(),logHtml:()=>'',fsHtml:()=>'',runsHtml:()=>'',outsHtml:()=>'<output/>',waitFmt:()=>'',agHtml:m=>m.agops.map(x=>x.state==='ask'?'APPROVAL':'OP').join(''),agDisplayState:(m,o)=>!m.live&&['run','ask'].includes(o.state)?'unknown':o.state});
 return {card,c,liveMap,calls,events};
}
const op=(name,state='ok',command='')=>({name:'computer_'+name,state,args:{command}});
for(const lang of ['ru','en']){
 test(lang+' group consecutive actions only, preserve errors and sequence',()=>{
 const {card}=setup(lang);const m={id:'m',agops:[op('list'),op('read'),op('run','err','cmake --build out'),op('list')],runs:[{afterOps:2,exit:0}]};m.agops[2].diagnostics={exitCode:7};const before=JSON.stringify(m);
 assert.equal(card.groups(m).map(g=>g.kind+g.n).join(','),'inspect2,python1,build1,inspect1');assert.match(card.work(m,0),lang==='ru'?/Ошибка · код 7/:/Failed · exit 7/);assert.equal(JSON.stringify(m),before);
 });
 test(lang+' approval outside details, no implicit confirmation or duplicate output',()=>{
 const {card}=setup(lang);const html=card.work({id:'m',live:true,agops:[op('read'),op('run','ask','npm test')]},0);
 assert.ok(html.indexOf('APPROVAL')>=0&&html.indexOf('APPROVAL')<html.indexOf('class="tw-tech"'));assert.equal(html.split('<output/>').length,2);assert.match(html,/data-task-stop/);
 });
 test(lang+' stop only for current live message',()=>{
 const {events,c,calls,liveMap}=setup(lang),m={id:'current',live:true};c.msgs=[m];const click=id=>events.click({target:{closest:()=>({dataset:{taskStop:0},closest:()=>({dataset:{id}})})}});click('current');liveMap.set('c',m);click('old');click('current');m.live=false;click('current');assert.deepEqual(calls,['c']);
 });
 test(lang+' background, timeout and unconfirmed runs are not successes',()=>{
 const {card}=setup(lang);const rows=card.groups({agops:[{...op('run'),diagnostics:{pid:42}},{...op('run','err'),diagnostics:{reason:'timeout'}},op('run','run')]});assert.equal(rows.map(g=>g.state).join(','),'bg,timeout,unknown');
 });
 test(lang+' Python approval is not counted twice and partial work is visible',()=>{
 const {card}=setup(lang);const m={id:'m',diag:{taskStatus:'partial'},agops:[{name:'run_python',id:'a',state:'ok'}],runs:[{exit:0,approval:'a',afterOps:1}]};assert.equal(card.groups(m).length,1);assert.match(card.work(m,0),lang==='ru'?/Работа не завершена/:/Task incomplete/);assert.ok(!card.active({t:'text'}));
 });
 test(lang+' older stages folded, ordinary shell commands not exposed by summary',()=>{
 const {card}=setup(lang),m={id:'m',agops:Array.from({length:7},(_,i)=>op(i%2?'write':'run','ok','echo <private>'))};const html=card.work(m,0);assert.match(html,/:prev/);assert.doesNotMatch(html,/private/);assert.equal(html.match(/<li /g).length,7);
 });
}
