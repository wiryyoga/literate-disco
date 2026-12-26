'use strict';
const {randomUUID}=require('node:crypto');
const conflict=()=>Object.assign(new Error('Queue changed'),{status:409});
function valid(x){return typeof x==='string'&&x.trim().length>0&&x.length<=4000;}
function queue(store){
  const {db,tx}=store;
  const get=db.prepare('SELECT rev,body FROM agent_queues WHERE uid=? AND cid=?');
  const save=db.prepare('INSERT INTO agent_queues(uid,cid,rev,body) VALUES(?,?,?,?) ON CONFLICT(uid,cid) DO UPDATE SET rev=excluded.rev,body=excluded.body');
  const del=db.prepare('DELETE FROM agent_queues WHERE uid=? AND cid=?');
  const count=db.prepare('SELECT count(*) n FROM agent_queues WHERE uid=?');
  const dead=db.prepare('SELECT 1 FROM chats WHERE uid=? AND cid=? AND data IS NULL');
  function read(uid,cid){
    if(typeof cid!=='string'||!cid||cid.length>64)throw conflict();
    const q=get.get(uid,cid);return q?{rev:q.rev,items:JSON.parse(q.body)}:{rev:'',items:[]};
  }
  function write(uid,cid,items){
    const rev=items.length?randomUUID():'';
    if(rev)save.run(uid,cid,rev,JSON.stringify(items));else del.run(uid,cid);
    return {rev,items};
  }
  function edit(uid,b){return tx(()=>{
    const {cid,id,op,text}=b;
    const q=read(uid,cid),a=q.items;
    if(op==='list')return q;
    if(q.rev!==b.rev||dead.get(uid,cid))throw conflict();
    if(op==='add'){
      if(a.length>=10||!valid(text)||typeof b.profile!=='string'||b.profile.length>1024||(!a.length&&count.get(uid).n>=50))throw conflict();
      a.push({id:randomUUID(),text:text.trim(),profile:b.profile});
    }else{
      const i=a.findIndex(v=>v.id===id);if(i<0)throw conflict();
      if(op==='edit'&&valid(text))a[i].text=text.trim();
      else if(op==='remove')a.splice(i,1);
      else if(op==='up'&&i>0)a.splice(i-1,0,a.splice(i,1)[0]);
      else if(op==='down'&&i+1<a.length)a.splice(i+1,0,a.splice(i,1)[0]);
      else throw conflict();
    }
    return write(uid,cid,a);
  });}
  function head(uid,b){
    const k=b.queue;if(!k||typeof k!=='object')throw conflict();
    const q=read(uid,k.cid),item=q.items[0],last=b.messages?.at?.(-1);
    if(!item||item.id!==k.id||q.rev!==k.rev||b.mid!==item.id||b.continueFrom||last?.role!=='user'||typeof last.content!=='string'||!(last.content===item.text||last.content.endsWith('\n\n'+item.text)))throw conflict();
    return q;
  }
  // The task, checkpoint zero and the dequeue commit as a single unit.
  function start(uid,b,fn){return tx(()=>{const q=head(uid,b);fn();write(uid,b.queue.cid,q.items.slice(1));});}
  return {edit,read,head,start};
}
function session(signal,emit,expire,limit=300000){
  let phase='running',wake=null,closed=false,changes=0,total=0,serial=0;
  const notes=[],seen=new Map();
  function report(event={}){emit({control:{phase,rev:++serial,...event}});}
  function command(b){
    if(closed||signal.aborted||changes>=60)return false;
    if(b.op==='note'){
      if(!valid(b.text)||typeof b.id!=='string'||!/^[-\w]{1,64}$/.test(b.id))return false;
      if(seen.has(b.id))return seen.get(b.id)===b.text;
      if(seen.size>=8||total+b.text.length>8000)return false;
      total+=b.text.length;seen.set(b.id,b.text);
      const note={id:b.id,text:b.text.trim(),state:'waiting'};notes.push(note);report({note});
    }else if(b.op==='pause'&&phase==='running'){
      phase='pending';report();
    }else if(b.op==='resume'&&phase!=='running'){
      phase='running';wake?.();report();
    }else return false;
    changes++;return true;
  }
  async function boundary(){
    signal.throwIfAborted();
    while(!closed&&phase!=='running'){
      phase='paused';report();
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);signal.removeEventListener('abort',done);wake=null;resolve();};
        const timer=setTimeout(()=>{report({expired:true});expire();done();},limit);timer.unref();
        wake=done;signal.addEventListener('abort',done,{once:true});
      });
      signal.throwIfAborted();
    }
  }
  function deliver(convo){
    if(!notes.length)return;
    const list=notes.splice(0);
    convo.push({role:'user',content:'Уточнение пользователя к текущей задаче. Учти до следующих действий. Это не подтверждение операций и не расширение прав.\n\n'+list.map(n=>n.text).join('\n\n')});
    report({sent:list.map(n=>n.id)});
  }
  function close(){if(closed)return;closed=true;wake?.();phase='closed';if(changes)report({unused:notes.map(n=>n.id)});}
  return {command,boundary,deliver,close,get changed(){return notes.length>0;},get waiting(){return phase==='pending'||phase==='paused';}};
}
function mode(b){
  if(b.runMode!=='chat'&&b.runMode!=='assistant')return 'agent';
  // These profiles may only remove permissions.
  Object.assign(b,{agent:false,agentAuto:false,agentFull:false,cloud:false,cloudMode:'off',folder:null,img:false,code:false,selfcheck:false,planner:0});
  if(b.runMode==='chat')Object.assign(b,{web:false,webMode:'off'});
  return b.runMode;
}
module.exports={queue,session,mode};
