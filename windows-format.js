'use strict';
// Structural check only. Never execute a user file. Bounded positional reads.
const fs=require('node:fs');
function windows(input){
  try {
    const memory=Buffer.isBuffer(input), size=memory?input.length:fs.fstatSync(input).size;
    function read(pos,n){
      if(pos<0 || pos+n>size)throw Error('short');
      if(memory)return input.subarray(pos,pos+n);
      const buf=Buffer.alloc(n);
      if(fs.readSync(input,buf,0,n,pos)!==n)throw Error('short');
      return buf;
    }
    const dos=read(0,64), off=dos.readUInt32LE(60);
    if(dos.readUInt16LE(0)!==0x5a4d || off<64)return false;
    const h=read(off,24), cpu=h.readUInt16LE(4), count=h.readUInt16LE(6), opt=h.readUInt16LE(20), flags=h.readUInt16LE(22);
    if(h.readUInt32LE(0)!==0x4550 || !count || count>96 || (flags&0x2002)!==2)return false;
    const wide=[0x8664,0xaa64,0xa641,0xa64e].includes(cpu);
    if((!wide && ![0x14c,0x1c4].includes(cpu)) || opt<(wide?112:96))return false;
    const o=read(off+24,72), entry=o.readUInt32LE(16), headers=o.readUInt32LE(60);
    if(o.readUInt16LE(0)!==(wide?523:267) || ![2,3].includes(o.readUInt16LE(68)) || !entry || headers<off+24+opt+40*count || headers>size)return false;
    const sections=read(off+24+opt,40*count);
    let code=false;
    for(let i=0;i<sections.length;i+=40){
      const addr=sections.readUInt32LE(i+12),len=sections.readUInt32LE(i+16),ptr=sections.readUInt32LE(i+20);
      if(len && (ptr<headers || ptr+len>size))return false;
      if(entry>=addr && entry<addr+len && (sections.readUInt32LE(i+36)&0x20000000))code=true;
    }
    return code;
  }catch{return false;}
}
const exe=name=>/\.exe$/i.test(name);
module.exports={windows,exe};
