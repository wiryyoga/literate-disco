'use strict';
// A launch is not a successful exit. Never use a bare PID, command output,
// or client-provided selectors to identify a process. No probes on normal reads.
function valid(ref){
  if(!ref || typeof ref.identity!=='string')return false;
  if(ref.runner==='desktop')return /^[a-f0-9]{18}$/.test(ref.identity);
  return ['local','docker'].includes(ref.runner) && Number.isSafeInteger(ref.pid) && ref.pid>0 &&
    /^\d{1,20}:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}:pid:\[\d{1,20}\]$/.test(ref.identity);
}
function classify(value,runner){
  if(runner==='desktop'){
    if(/^signal:SIG[A-Z0-9]{1,12}$/.test(value))return {state:'signalled',signal:value.slice(7)};
    if(/^exit:-?\d{1,10}$/.test(value))return {state:'exited',exitCode:Number(value.slice(5))};
    if(!['running','exited','unavailable'].includes(value))return {state:'unknown'};
  }
  return {state:['running','paused','exited','pid_reused','environment_changed','unavailable'].includes(value)?value:'unknown'};
}
module.exports=function processes(db){
  const insert=db.prepare('INSERT INTO chat_task_processes(task_id,seq,runner,pid,identity) VALUES(?,?,?,?,?)');
  const list=db.prepare(`SELECT o.seq,p.runner,p.pid,p.identity FROM chat_tasks t
    JOIN chat_task_operations o USING(task_id) LEFT JOIN chat_task_processes p USING(task_id,seq)
    WHERE t.uid=? AND t.task_id=? AND o.tool='computer_run' AND o.status='launched' ORDER BY o.seq DESC`);
  const pending=new Map();
  async function inspect(uid,id){
    const rows=list.all(uid,id),signal=AbortSignal.timeout(4000);
    const results=rows.map(({seq,runner})=>({seq,runner,state:'unknown',reason:'missing_identity'}));
    let cursor=0;
    async function worker(){
      while(cursor<rows.length){
        const i=cursor++,ref=rows[i];
        if(!valid(ref))continue;
        const item=results[i];
        if(i>=16 || signal.aborted){item.reason='probe_limit';continue;}
        delete item.reason;
        try {
          const provider=ref.runner==='desktop'?require('./agent'):require('./cloud');
          if(typeof provider.checkSaved!=='function'){item.state='unavailable';continue;}
          const value=await provider.checkSaved(uid,ref,signal);
          Object.assign(item,classify(value,ref.runner));
        }catch{item.state='unavailable';}
      }
    }
    await Promise.all(Array.from({length:Math.min(3,rows.length)},worker));
    return results.reverse();
  }
  return {
    save(id,seq,ref){if(valid(ref))insert.run(id,seq,ref.runner,ref.pid??null,ref.identity);},
    check(uid,id){
      const key=JSON.stringify([uid,id]);
      if(!pending.has(key)){
        if(pending.size>=8)return Promise.resolve(list.all(uid,id).map(({seq,runner})=>({seq,runner,state:'unknown',reason:'busy'})));
        pending.set(key,inspect(uid,id).finally(()=>pending.delete(key)));
      }
      return pending.get(key);
    }
  };
};
