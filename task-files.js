'use strict';
// Register references, not copies. A task never inherits another user's paths.
const fs=require('node:fs'), path=require('node:path'), {randomUUID}=require('node:crypto');
// Load the runner only for cloud access, not when opening the database.
const cloud=()=>require('./cloud');
const data=path.join(__dirname,'data');
const MAX_FILES=256, MAX_ENTRIES=2048, DOWNLOAD_LIMIT=25e6; // sandbox/pc-tool.js GET_MAX
const ignored=new Set(['node_modules','__pycache__','venv']);
// The December server streams directly; only the sandbox fallback has GET_MAX.
function canStream(uid,rel){
  const f=cloud().openFile(uid,'~/'+rel);
  if(!f)return false;
  fs.closeSync(f.fd);return true;
}
function validExe(uid,source,loc){
  let fd;
  try {
    fd=source==='cloud'?cloud().openFile(uid,'~/'+loc)?.fd:fs.openSync(path.join(data,'files',uid,loc),'r');
    return fd!=null && require('./windows-format').windows(fd);
  }catch{return false;}finally{if(fd!=null)fs.closeSync(fd);}
}
function valid(rel){
  return typeof rel==='string' && rel.length<=2048 && !/[\\\x00-\x1f]/.test(rel) &&
    rel.split('/').every(p=>p && p!=='.' && p!=='..' && p===p.trim());
}
function inspect(root,rel,check){
  if(!valid(rel))return null;
  try {
    const file=path.join(root,rel);
    // Never classify a dangling link as an ordinary missing file.
    if(check){
      let current=root;
      try { if(fs.realpathSync(root)!==root)return null; } catch { return null; }
      for(const part of rel.split('/')){
        current=path.join(current,part);
        if(fs.lstatSync(current).isSymbolicLink())return null;
      }
    }
    if(fs.realpathSync(file)!==file)return null;
    const st=fs.lstatSync(file,{bigint:true});
    if(!st.isFile() || st.nlink!==1n)return null;
    fs.accessSync(file,fs.constants.R_OK);
    return {size:Number(st.size),stamp:[st.dev,st.ino,st.size,st.mtimeNs,st.ctimeNs].join(':')};
  }catch(e){if(check && e.code==='ENOENT')check.state='missing';return null;}
}
// Bounded discovery for shell outputs. Do not infer new files from an incomplete baseline.
async function snapshot(home,dir){
  const found=new Map(),queue=[dir];let left=MAX_ENTRIES;
  while(queue.length){
    const here=queue.shift();
    try {
      if(await fs.promises.realpath(here)!==here)return null;
      for await(const entry of await fs.promises.opendir(here)){
        if(--left<0)return null;
        if(entry.name.startsWith('.') || ignored.has(entry.name))continue;
        const file=path.join(here,entry.name),rel=path.relative(home,file).split(path.sep).join('/');
        if(!valid(rel))continue;
        if(entry.isDirectory())queue.push(file);
        else if(entry.isFile())found.set(rel,inspect(home,rel)?.stamp);
      }
    }catch(e){if(e.code==='ENOENT' && here===dir && here===home)return found;return null;}
  }
  return found;
}
module.exports=function taskFiles(db,instance){
  const rows=db.prepare(`SELECT f.* FROM chat_task_files f JOIN chat_tasks t USING(task_id)
    WHERE t.uid=? AND f.task_id=? ORDER BY f.seq,f.rowid LIMIT ${MAX_FILES}`);
  const put=db.prepare(`INSERT INTO chat_task_files(file_id,task_id,seq,source,locator,size,stamp,registered_at)
    SELECT ?,task_id,?,?,?,?,?,? FROM chat_tasks t WHERE uid=? AND task_id=? AND instance=?
    AND (status='running' OR (status='cancelled' AND tools=?)) AND tools>=?
    AND (?=0 OR EXISTS(SELECT 1 FROM chat_task_operations o WHERE o.task_id=t.task_id AND o.seq=?))
    AND ((SELECT count(*) FROM chat_task_files WHERE task_id=t.task_id)<${MAX_FILES}
      OR EXISTS(SELECT 1 FROM chat_task_files WHERE task_id=t.task_id AND source=? AND locator=?))
    ON CONFLICT(task_id,source,locator) DO UPDATE SET seq=excluded.seq,size=excluded.size,
    stamp=excluded.stamp,registered_at=excluded.registered_at WHERE excluded.seq>chat_task_files.seq`);
  const overlap=db.prepare(`SELECT 1 FROM chat_tasks WHERE uid=? AND task_id<>? AND (finished_at IS NULL OR finished_at>=?) LIMIT 1`);
  function locate(uid,source,loc,check){
    if(!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,59}$/.test(uid) || !valid(loc))return null;
    if(source==='cloud')return inspect(cloud().hostPath(uid,'~'),loc,check);
    if(source==='asset'){
      if(!/^[a-f0-9]{32}$/.test(loc) || !require('./assets').manifest(uid,loc))return null;
      return inspect(path.join(data,'assets',loc),'model.glb',check);
    }
    if(!['python','image'].includes(source) || !/^[a-f0-9]{16}\/[^/]+$/.test(loc))return null;
    return inspect(path.join(data,'files',uid),loc,check);
  }
  // Preserve identity only for an observed rename of the registered version.
  // The operation, relocation and checkpoint share the caller's savepoint.
  const relocate=db.prepare(`UPDATE chat_task_files SET locator=?,seq=?,size=?,stamp=?,registered_at=?
    WHERE task_id=? AND source='cloud' AND locator=? AND stamp=? AND seq<?
    AND NOT EXISTS(SELECT 1 FROM chat_task_files WHERE task_id=? AND source='cloud' AND locator=?)
    AND EXISTS(SELECT 1 FROM chat_tasks t JOIN chat_task_operations o USING(task_id)
      WHERE t.uid=? AND t.task_id=? AND t.instance=? AND t.status='running' AND t.tools>=?
      AND o.seq=? AND o.tool='computer_move' AND o.status='completed')`);
  function register(uid,id,seq,source,loc,move){
    const stat=locate(uid,source,loc);if(!stat)return false;
    if(source==='cloud' && move && move.from!==loc &&
       move.stamp.split(':',4).join(':')===stat.stamp.split(':',4).join(':') &&
       relocate.run(loc,seq,stat.size,stat.stamp,Date.now(),id,move.from,move.stamp,seq,id,loc,
         uid,id,instance,seq,seq).changes)return true;
    return put.run(randomUUID(),seq,source,loc,stat.size,stat.stamp,Date.now(),uid,id,instance,
      seq,seq,seq,seq,source,loc).changes===1;
  }
  const read=(uid,id)=>rows.all(uid,id);
  function list(uid,id){return verify(uid,read(uid,id)).files;}
  function verify(uid,records){
    const states=new Map();
    const files=records.map(row=>{
      const {source,locator:loc,stamp,size,seq}=row;
      const check={state:'unavailable'};
      let now;
      try { now=locate(uid,source,loc,check); } catch { now=null; }
      const name=source==='asset'?'model.glb':path.posix.basename(loc);
      const reason=!now?'missing_or_unsafe':now.stamp!==stamp?'changed':source==='cloud' && size>DOWNLOAD_LIMIT && !canStream(uid,loc)?'too_large':
        source==='cloud' && cloud().MODE==='off'?'cloud_off':/\.exe$/i.test(name) && !validExe(uid,source,loc)?'invalid_exe':null;
      states.set(row.file_id,!now?check.state:reason==='changed'?'changed':
        ['cloud_off','invalid_exe'].includes(reason)?'unavailable':'unchanged');
      const url=reason?null:source==='cloud'?'/api/cloud/file?path='+encodeURIComponent('~/'+loc):
        source==='asset'?`/a/${loc}/model.glb`:`/api/files/${loc.split('/')[0]}/${encodeURIComponent(name)}?dl=1`;
      return {fileId:row.file_id,seq:seq||null,source,name,size,registeredAt:row.registered_at,available:!reason,reason,url};
    });
    return {files,states};
  }
  function saved(uid,id,seq,source,file){
    if(source==='asset')return register(uid,id,seq,source,file.id);
    const hit=/^\/api\/files\/([a-f0-9]{16})\/([^/]+)$/.exec(file.url);
    if(!hit || encodeURIComponent(file.name)!==hit[2])return false;
    return register(uid,id,seq,source,hit[1]+'/'+file.name);
  }
  async function execute(uid,id,name,args,run,collect,onError){
    let home,dir,before,move;const start=Date.now();
    try {
      home=cloud().hostPath(uid,'~');
      if(name==='computer_move'){
        const src=cloud().hostPath(uid,args.from);
        if(src){
          const from=path.relative(home,src).split(path.sep).join('/');
          const stat=inspect(home,from);
          if(stat)move={from,stamp:stat.stamp};
        }
      }
      if(name==='computer_run'){
        dir=cloud().hostPath(uid,args.cwd||'~');
        if(dir && !overlap.get(uid,id,start))before=await snapshot(home,dir);
      }
    }catch(e){onError(e);}
    const result=await run();
    try {
      if(before){
        const after=await snapshot(home,dir);
        if(after && !overlap.get(uid,id,start)){
          let left=MAX_FILES;
          for(const [rel,stamp] of after){
            if(!stamp || before.get(rel)===stamp)continue;
            if(!left--)break;
            collect(rel);
          }
        }
      }else if(['computer_write','computer_edit','computer_move'].includes(name) && /^Готово:/.test(result.text)){
        let dest=cloud().hostPath(uid,name==='computer_move'?args.to:args.path);
        if(dest && name==='computer_move' && fs.lstatSync(dest).isDirectory())dest=path.join(dest,path.basename(args.from));
        if(dest)collect(path.relative(home,dest).split(path.sep).join('/'),move);
      }
    }catch(e){onError(e);}
    return result;
  }
  return {list,read,verify,saved,execute,register};
};
