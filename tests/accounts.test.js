'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const demo=require('./fixtures/profile-provider.cjs');
const path=require('node:path');
const {hotp,b32dec}=require('../admin/auth');
async function setup(t){
 const f=await demo(),store=require(path.join(f.dir,'db'));
 t.after(async()=>{store.db.close();await f.close();});
 const jar=new Map();
 let uid='';
 const req=async(method,url,body,headers={})=>{
   const r=await f.srv.req(method,url,{body,headers:{Origin:f.srv.base,Cookie:[...jar].map(([k,v])=>k+'='+v).join('; '),...(uid?{'X-Premier-Owner':uid}:{}),...headers}});
   for(const entry of r.headers.getSetCookie()){
     const [k,v]=entry.split(';')[0].split('=');if(v)jar.set(k,v);else jar.delete(k);
   }
   return r;
 };
 const list=async()=> (await req('GET','/api/auth/accounts')).json.accounts;
 const post=(action,id)=>req('POST','/api/auth/accounts',{action,id,provider:'github'});
 const login=async(n,second=false)=>{
   const start=uid?await post('add'):await req('GET','/api/auth/github');
   assert.ok([302,200].includes(start.status),start.text);
   const state=new URL(start.json?.location||start.headers.get('location')).searchParams.get('state');
   const cb=await req('GET',`/api/auth/github/callback?code=${n}&state=${state}`);
   const dest=cb.headers.get('location');
   assert.equal(dest,second?'/login?step=2fa&add=1':'/chat');
   if(!second)uid='u'+n;
   return cb;
 };
 await login(1);
 return {f,req,login,list,post,store,as:id=>{uid=id;}};
}
test('Up to four profiles, no duplicate, fifth rejected server-side, survives restart',async t=>{
 const a=await setup(t);
 assert.equal((await a.list()).length,1);
 await a.login(2);await a.login(1);assert.equal((await a.list()).length,2);
 await a.login(3);await a.login(4);
 assert.equal((await a.post('add')).status,409);
 await a.f.restart();const list=await a.list();assert.equal(list.length,4);assert.equal(list[0].id,'u4');
 assert.deepEqual(Object.keys(list[0]).sort(),['current','id','login','name']);
 assert.equal((await a.post('switch','u5')).status,404);
 assert.equal((await a.post('remove','u2')).status,200);
 await a.login(5);assert.deepEqual((await a.list()).map(r=>r.id).sort(),['u1','u3','u4','u5']);
});
test('Account switch isolates sync, stale tab cannot send; remove current and sign out all',async t=>{
 const a=await setup(t);
 const write={base:0,put:[{id:'my-chat',title:'Original',msgs:[]}]};
 assert.equal((await a.req('POST','/api/sync',write)).status,200);
 await a.login(2);assert.equal((await a.req('GET','/api/sync')).json.chats.length,0);
 const stale=await a.req('POST','/api/sync',write,{'X-Premier-Owner':'u1'});assert.equal(stale.status,409);
 assert.equal((await a.req('GET','/api/sync')).json.chats.length,0);
 assert.equal((await a.post('switch','u1')).json.active,'u1');a.as('u1');
 assert.equal((await a.req('GET','/api/sync')).json.chats[0].data.title,'Original');
 assert.equal((await a.post('remove','u1')).json.active,'u2');a.as('u2');
 assert.equal((await a.list()).length,1);assert.equal(a.store.sessions.count('u1'),0);
 await a.login(3);assert.equal((await a.post('all')).json.signedOut,true);a.as('');
 assert.equal((await a.req('GET','/api/auth/me')).json.user,null);
 assert.equal(a.store.sessions.count('u2')+a.store.sessions.count('u3'),0);
 assert.equal(a.store.users.count(),5);
});
test('Adding a 2FA profile only completes after the existing second factor',async t=>{
 const a=await setup(t),two=require(path.join(a.f.dir,'twofa'));
 const u=a.store.users.get('u2'),secret=two.setup(u).secret;
 const enabled=two.enable(u,hotp(b32dec(secret),Math.floor(Date.now()/30000)));
 await a.login(2,true);assert.equal((await a.list()).length,1);
 const page=await a.req('GET','/login?step=2fa&add=1');assert.equal(page.status,200);assert.match(page.text,/STEP2/);
 const r=await a.req('POST','/api/auth/2fa',{code:enabled.codes[0]});assert.equal(r.status,200,r.text);
 a.as('u2');assert.equal((await a.list())[0].id,'u2');assert.equal((await a.list()).length,2);
});
test('Revoked inactive profile disappears, normal logout removes remaining slots on this device',async t=>{
 const a=await setup(t);await a.login(2);await a.login(3);
 a.store.sessions.delOthers('u1','');assert.deepEqual((await a.list()).map(r=>r.id),['u3','u2']);
 assert.equal((await a.post('switch','u1')).status,404);
 await a.req('POST','/api/auth/logout',{});assert.equal(a.store.sessions.count('u2'),0);assert.equal(a.store.sessions.count('u3'),0);
});
