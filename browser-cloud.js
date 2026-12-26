'use strict';
const {assertPublic,safeLookup,isPrivate}=require('./web');
const {isIP}=require('node:net');
const {Readable}=require('node:stream');
const fs=require('node:fs');
const {randomUUID}=require('node:crypto');
const MB=1048576, engines=['DuckDuckGo','Google','Yandex','Bing'];
const clamp=(n,max,d)=>Number.isInteger(n)&&n>0?Math.min(n,max):d;
function config(v={}){return {history:v.history!==false,downloads:v.downloads!==false,uploads:v.uploads!==false,mb:clamp(v.mb,120,32),free:clamp(v.free,6,6),paid:clamp(v.paid,6,6)};}
function address(raw){
 const u=new URL(String(raw));const h=u.hostname.replace(/^\[|\]$/g,'');
 if(!/^https?:$/.test(u.protocol)||u.username||u.password||u.port||u.href.length>3000||/(^|\.)(local|localhost|internal)\.?$/i.test(h)||(isIP(h)&&isPrivate(h)))throw Error('HTTP(S) · public URL required');return u;
}
// Store paths, not search terms, titles, fragments or signed query strings.
function clean(raw){try{const u=address(raw);return (u.origin+u.pathname).length<=900?u.origin+u.pathname:'';}catch{return '';}}
function filename(raw){const s=String(raw||'').normalize('NFC').replace(/[\x00-\x1f\x7f\\/:*?"<>|\u202a-\u202e\u2066-\u2069]/g,'_').trim().replace(/^\.+/,'').slice(0,80);return s||'download.bin';}
async function request(url,signal){
 let u=address(url);
 for(let i=0;i<5;i++){
  await assertPublic(u);signal.throwIfAborted();
  const r=await new Promise((yes,no)=>require(u.protocol==='https:'?'node:https':'node:http').get(u,{agent:false,lookup:safeLookup,signal,headers:{'Accept-Encoding':'identity'}},yes).on('error',no));
  r.on('error',()=>{});
  if([301,302,303,307,308].includes(r.statusCode)&&r.headers.location){r.destroy();u=address(new URL(r.headers.location,u));continue;}
  if(r.statusCode!==200){r.destroy();throw Error('HTTP '+r.statusCode);}
  return r;
 }throw Error('Redirect limit');
}
function create({kv,policy,cloud,quota,fetchFile=request}){
 const jobs=new Map(),last=new Map(),pending=new Map();let completed=0,failed=0,bytes=0,sent=0;
 const key=id=>'browserCloud:'+id;
 const read=id=>({engine:engines[0],remember:false,stars:[],history:[],tabs:[],...kv.get(key(id),{})});
 function record(id,s){
  if(!s||s.dead||s.private||!s.current||!policy(id).history)return;
  const active=clean(s.current.url),tabs=s.tabs.map(t=>({url:clean(t.url),pinned:!!t.pinned,active:t===s.current})).filter(t=>t.url);
  const stamp=JSON.stringify([s.current.id,s.current.doc,tabs]);if(stamp===last.get(id))return;last.set(id,stamp);
  const data=read(id);if(!data.remember||!tabs.length)return;
  if(active && data.history[0]?.url!==active)data.history=[{url:active,at:Date.now()},...data.history.filter(x=>x.url!==active)].slice(0,80);
  data.tabs=tabs;kv.set(key(id),data);
 }
 function end(id){last.delete(id);pending.delete(id);}
 function list(id,privateMode=false){
  const p=policy(id),d=read(id),history=p.history&&!privateMode;
  return {...d,history:history?d.history:[],tabs:history?d.tabs:[],stars:privateMode?[]:d.stars,policy:p,cloud:!!quota(id),jobs:(privateMode?[]:jobs.get(id)||[]).map(({abort,...v})=>v)};
 }
 function update(id,b,priv){
  const d=read(id);
  if(priv&& !['cancel','dismiss','clear','search'].includes(b.op))throw Error('Private session');
  if(b.op==='search'&&engines.includes(b.engine))d.engine=b.engine;
  else if(b.op==='clear'||b.op==='remember'){
   if(b.op==='remember')d.remember=!!b.on&&policy(id).history;
   if(!d.remember||b.op==='clear'){d.history=[];d.tabs=[];}
  }else if(b.op==='star'&&!priv){
   const url=clean(b.url);if(!url)throw Error('URL');
   if(d.stars.includes(url))d.stars=d.stars.filter(u=>u!==url);
   else {if(d.stars.length>=40)throw Error('40 / 40');d.stars.unshift(url);}
  }else if(b.op==='pin'&&!priv&&d.stars.includes(b.url))d.stars=[b.url,...d.stars.filter(u=>u!==b.url)];
  else if(b.op==='cancel'){const j=jobs.get(id)?.find(x=>x.id===b.id);j?.abort?.abort();return;}
  else if(b.op==='dismiss'){jobs.set(id,(jobs.get(id)||[]).filter(j=>j.abort));return;}
  else throw Error('Unavailable');
  kv.set(key(id),d);
 }
 function start(id,url){
  const p=policy(id),q=quota(id);if(!p.downloads||!q)throw Error('Cloud unavailable');
  const u=address(url),rows=jobs.get(id)||[];
  if(rows.some(j=>j.abort)||[...jobs.values()].filter(a=>a.some(j=>j.abort)).length>=6)throw Error('Download busy');
  let name=u.pathname.split('/').at(-1);try{name=decodeURIComponent(name);}catch{}
  const abort=new AbortController(),j={name:filename(name),id:randomUUID(),at:Date.now(),received:0,total:0,status:'running',abort};jobs.set(id,[j,...rows.slice(0,14)]);
  const max=p.mb*MB,signal=AbortSignal.any([abort.signal,AbortSignal.timeout(120000)]);
  (async()=>{
   let src,body;
   try{
    src=await fetchFile(u.href,signal);src.on('error',()=>{});
    const len=Number(src.headers['content-length']);if(len>max)throw Error('size');j.total=len>0?len:0;
    body=Readable.from((async function*(){for await(const chunk of src){signal.throwIfAborted();j.received+=chunk.length;if(j.received>max)throw Error('size');yield chunk;}signal.throwIfAborted();if(j.total&&j.total!==j.received)throw Error('incomplete');})());
    const result=await cloud.upload(id,q,{name:j.name,dir:'~/Downloads',uniq:true,length:j.total||max},body);
    j.status='done';j.path=result.path;j.name=result.name;completed++;bytes+=j.received;
   }catch(e){j.status=abort.signal.aborted?'cancelled':'failed';j.reason=e.status===413||e.message==='size'||j.received>max?'size':e.status===507?'quota':'network';failed++;}
   finally{src?.destroy();body?.destroy();delete j.abort;}
  })();return j.id;
 }
 function check(s,b){const t=s?.current;
  if(!s||s.dead||!s.hold||s.shared||!t?.page||b.tab!==t.id||b.doc!==t.doc||b.revision!==s.revision||address(t.page.url()).origin!==b.origin||!policy(s.uid).uploads)throw Error('Page changed or unavailable');return t;
 }
 async function prepare(s,b){
  const t=check(s,b),uid=s.uid,token=randomUUID();pending.delete(uid);
  const field=await t.page.$('input[type=file]:not([disabled])');if(!field)throw Error('No file input');
  try{
   const count=await t.page.evaluate(()=>document.querySelectorAll('input[type=file]:not([disabled])').length);
   if(count!==1)throw Error('Select a page with exactly one file input');
   const path=b.path?String(b.path):'';let size=b.size,name=filename(b.name),mtime;
   if(path){const f=quota(uid)&&cloud.openFile(uid,path);if(!f)throw Error('File unavailable');fs.closeSync(f.fd);size=f.size;mtime=f.mtime;name=filename(f.name);}
   if(!Number.isSafeInteger(size)||size<0||size>Math.min(policy(uid).mb,5)*MB)throw Error('Upload limit');
   check(s,b);pending.set(uid,{token,name,size,path,mtime,origin:b.origin,t,doc:t.doc,revision:s.revision,at:Date.now()});return {token,name,size,origin:b.origin};
  }finally{await field.dispose();}
 }
 async function send(s,b){
  const t=check(s,b),uid=s.uid,r=pending.get(uid);pending.delete(uid);
  if(!r||b.confirm!==true||b.token!==r.token||r.t!==t||r.doc!==t.doc||r.revision!==s.revision||r.origin!==b.origin||Date.now()-r.at>60000||r.size>Math.min(policy(uid).mb,5)*MB)throw Error('Confirmation expired');
  let buffer;
  if(r.path){const f=quota(uid)&&cloud.openFile(uid,r.path);if(!f)throw Error('File unavailable');
   try{if(f.mtime!==r.mtime||f.size!==r.size)throw Error('File changed');buffer=Buffer.alloc(r.size);if(fs.readSync(f.fd,buffer,0,r.size,0)!==r.size)throw Error('File changed');}finally{fs.closeSync(f.fd);}
  }else{buffer=Buffer.from(String(b.data||''),'base64');if(buffer.length!==r.size)throw Error('File changed');}
  const field=await t.page.$('input[type=file]:not([disabled])');if(!field)throw Error('No file input');
  try{check(s,b);
   const ok=await field.evaluate((el,{name,data,origin})=>{
    if(location.origin!==origin||!el.isConnected||el.disabled||el.type!=='file'||document.querySelectorAll('input[type=file]:not([disabled])').length!==1)return false;
    const dt=new DataTransfer();dt.items.add(new File([Uint8Array.from(atob(data),x=>x.charCodeAt(0))],name));el.files=dt.files;
    for(const event of ['input','change'])el.dispatchEvent(new Event(event,{bubbles:true}));return true;
   },{name:r.name,data:buffer.toString('base64'),origin:r.origin});if(!ok)throw Error('Page changed');sent++;return {sent:true};
  }finally{await field.dispose().catch(()=>{});}
 }
 const timer=setInterval(()=>{for(const [id,p]of pending)if(Date.now()-p.at>60000)pending.delete(id);for(const [id,rows]of jobs)if(rows.every(x=>!x.abort&&Date.now()-x.at>3600000))jobs.delete(id);},60000);timer.unref();
 return {policy,list,record,update,start,prepare,send,end,remove(id){end(id);for(const j of jobs.get(id)||[])j.abort?.abort();jobs.delete(id);kv.del(key(id));},stats:()=>({completed,failed,bytes,sent,running:[...jobs.values()].flat().filter(x=>x.abort).length,rss:process.memoryUsage().rss})};
}
module.exports={create,config,address,clean,filename};
