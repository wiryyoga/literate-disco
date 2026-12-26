'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {copyApp,seed,startServer,rm}=require('../test/helpers');

test('chat library: HTTP persistence, conflict, restart, legacy chats and unpin',async t=>{
  const dir=copyApp();let app;
  t.after(async()=>{if(app)await app.stop();rm(dir);});
  const start=()=>startServer(dir,{PROBE_MODELS:'off',AGENT_CHECK:'off'});
  seed(dir);app=await start();
  async function sync(body,lang='ru') {
    const r=await app.req(body?'POST':'GET','/api/sync?since=0&lang='+lang,{token:'tok1',body});
    assert.equal(r.status,200);return r.json;
  }
  for(const page of ['/chat?lang=ru','/chat?lang=en']) {
    const r=await app.req('GET',page,{token:'tok1'});assert.equal(r.status,200);
    for(const url of ['/js/chat-library.js','/core/core-library.css']) {
      assert(r.text.includes(url+'?v='));
      assert.equal((await app.req('GET',url,{token:'tok1'})).status,200);
    }
  }
  const old={id:'c1',title:'First message',msgs:[{id:'m1',r:'u',t:'Original text'}]};
  const first=await sync({base:0,put:[old],meta:{projects:[],del:[],order:['c1']}});
  const renamed={...old,title:'Проект «Дизайн» <demo> & ✨',libraryRev:{title:[2,100,'pc']}};
  const pc=await sync({base:first.rev,put:[renamed]});
  const stale=await sync({base:first.rev,put:[{...old,pinRank:-1024}]},'en');
  assert.deepEqual(stale.conflicts,['c1']);assert.deepEqual(stale.chats[0].data,renamed);
  const pinned={...renamed,pinRank:-1024,libraryRev:{...renamed.libraryRev,pinRank:[3,101,'phone']}};
  await sync({base:pc.rev,put:[pinned]},'en');
  await app.stop();app=null;app=await start();
  const after=await sync(undefined,'en');assert.deepEqual(after.chats[0].data,pinned);
  const unpinned={...pinned,pinRank:null,libraryRev:{...pinned.libraryRev,pinRank:[4,102,'pc']}};
  await sync({base:after.rev,put:[unpinned]});
  const final=await sync();assert.deepEqual(final.chats[0].data,unpinned);
  assert.deepEqual(final.meta.order,['c1']);assert.deepEqual(final.chats[0].data.msgs,old.msgs);
});
