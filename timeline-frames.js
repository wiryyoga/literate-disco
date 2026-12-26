'use strict';
// Short-lived, owner-scoped previews. Only opaque IDs travel with the transcript.
const {randomUUID}=require('node:crypto');
module.exports=function frames({ttl=20*60e3,limit=24*1024*1024,perUser=24,now=Date.now}={}){
  const data=new Map(); let bytes=0;
  function drop(id){const item=data.get(id);if(item){bytes-=item.body.length;data.delete(id);}}
  function sweep(){const t=now();for(const [id,f] of data){if(f.until>t)break;drop(id);}}
  const timer=setInterval(sweep,60000); timer.unref?.();
  function add(uid,base64){
    if(!uid||typeof base64!=='string'||base64.length>900000||!base64.startsWith('/9j/'))return null;
    const body=Buffer.from(base64,'base64');if(body.length>limit||body.length<8||body.readUInt16BE(body.length-2)!==0xffd9)return null;
    sweep();const owned=[];for(const [key,f] of data)if(f.uid===uid)owned.push(key);
    if(owned.length>=perUser)drop(owned[0]);
    while(data.size && bytes+body.length>limit)drop(data.keys().next().value);
    const id=randomUUID(),until=now()+ttl;data.set(id,{uid,body,until});bytes+=body.length;return {id,until};
  }
  function read(uid,id){sweep();const f=data.get(id);return f&&f.uid===uid?f.body:null;}
  return {add,read,close(){clearInterval(timer);data.clear();bytes=0;}};
};
