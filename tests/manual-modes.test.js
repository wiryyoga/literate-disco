'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),client=require('./stage1-client');
const source=fs.readFileSync(require.resolve('../public/js/tool-modes'),'utf8');
const {choose}=require('../tool-modes');
const modes=['auto','off','on'];
function setup(lang){
  const ctx={document:{documentElement:{lang}},CFG:{search:true},S:{},AG:{mode:'auto',on:true},CL:{st:{ok:true,mode:'docker',quotaMB:100}},clOk:()=>false,save(){},agSave(){},agRender(){}};
  ctx.ui=vm.runInNewContext(source+'\ntoolModes',ctx);return ctx;
}
for(const lang of ['ru','en']){
  for(const cloudMode of modes)test(`${lang}: ${cloudMode} cloud preference survives device switch`,()=>{
    const {ui,S,AG}=setup(lang);S.cloudMode=cloudMode;AG.on=cloudMode!=='off';
    ui.target('pc');assert.equal(ui.request().cloudMode,'off');assert.equal(AG.on,true);
    AG.on=false;ui.target('cloud');assert.equal(ui.request().cloudMode,cloudMode);assert.equal(AG.on,cloudMode!=='off');
    ui.target('cloud');assert.equal(ui.request().cloudMode,cloudMode);
  });
  test(`${lang}: stale Docker status and legacy opt-out`,()=>{
    const {ui,S,AG,CL}=setup(lang);AG.on=false;S.web=false;
    ui.target('pc');ui.target('cloud');assert.equal(ui.request().cloudMode,'off');assert.equal(ui.request().webMode,'off');
    assert.ok(ui.configurable());CL.st.quotaMB=0;assert.ok(!ui.configurable());
  });
  test(`${lang}: manual matrix and automatic selection`,()=>{
    const {ui,S}=setup(lang);
    for(const webMode of modes)for(const cloudMode of modes)for(const work of [true,false]){
      Object.assign(S,{webMode,cloudMode});const b=ui.request();
      const content=work?(lang==='en'?'Search online and run tests':'Найди новости и запусти тесты'):'Hi';
      const result=choose(b,[{role:'user',content}]);
      for(const key of ['web','cloud'])assert.equal(result[key],b[key+'Mode']==='auto'?work:b[key+'Mode']==='on');
    }
  });
  test(`${lang}: switching while waiting does not restart stream or lose its result`,{timeout:5000},async()=>{
    let finish;const sent=[];const wait=new Promise(ok=>{finish=ok});
    const ui=client(lang,async(url,opts)=>{
      sent.push(JSON.parse(opts.body));await wait;
      return new Response('{"t":"OK"}\n{"fin":1}\n',{headers:{'Content-Type':'application/x-ndjson'}});
    });
    const x=setup(lang);ui.toolModes=x.ui;x.S.cloudMode=x.S.webMode='on';
    const msg={id:'message'},pending=ui.stream({id:'chat',msgs:[msg]},msg,false);
    await new Promise(ok=>setImmediate(ok));x.S.cloudMode=x.S.webMode='off';finish();await pending;
    assert.equal(sent.length,1);assert.equal(sent[0].cloudMode,'on');assert.equal(sent[0].webMode,'on');
    assert.equal(msg.t,'OK');assert.equal(x.ui.request().webMode,'off');assert.equal(x.ui.request().cloudMode,'off');
  });
}
