'use strict';
// Only published answer fragments and selected user-visible outputs. Never
// serialize the whole stream: it also transports reasoning, prompts and code.
const TEXT_LIMIT=256*1024, OUTPUT_LIMIT=4096;
function clip(s,n) {
  if(typeof s!=='string') return '';
  return s.slice(0,n).replace(/[\uD800-\uDBFF]$/,'').replaceAll('\0','�').toWellFormed();
}
module.exports=function results(db,instance) {
  const owned=`SELECT task_id FROM chat_tasks WHERE uid=? AND task_id=? AND instance=? AND status='running'`;
  const reset=db.prepare(`DELETE FROM chat_task_results WHERE kind='text' AND task_id IN (${owned})`);
  // Append to small pages rather than rewriting the entire answer per token.
  const append=db.prepare(`INSERT INTO chat_task_results(task_id,kind,seq,body,truncated,saved_at)
    SELECT task_id,'text',?,?,?,? FROM chat_tasks WHERE uid=? AND task_id=? AND instance=? AND status='running'
    ON CONFLICT(task_id,kind,seq) DO UPDATE SET body=body||excluded.body,
      truncated=excluded.truncated,saved_at=excluded.saved_at`);
  const tool=db.prepare(`INSERT INTO chat_task_results(task_id,kind,seq,body,truncated,saved_at)
    SELECT t.task_id,?,o.seq,?,?,? FROM chat_tasks t JOIN chat_task_operations o USING(task_id)
    WHERE t.uid=? AND t.task_id=? AND t.instance=? AND o.seq=? AND o.tool=?
      AND (t.status='running' OR (t.status='cancelled' AND t.tools=o.seq))
    ON CONFLICT DO NOTHING`);
  const read=db.prepare(`SELECT kind,seq,body,truncated,saved_at AS savedAt FROM chat_task_results
    JOIN chat_tasks USING(task_id) WHERE uid=? AND task_id=? ORDER BY seq,kind`);
  return {
    // Exactly one producer per generation. Replays never call this writer.
    writer(uid,id) {
      let length=0,full=false;
      return event=>{
        if(event.reset===true){ reset.run(uid,id,instance);length=0;full=false; }
        if(full || typeof event.t!=='string' || !event.t) return;
        const part=clip(event.t,TEXT_LIMIT-length),cut=part.length<event.t.length;
        if(append.run(Math.floor(length/4096),part,+cut,Date.now(),uid,id,instance).changes){
          length+=part.length;full=cut;
        }
      };
    },
    output(uid,id,op,event){
      if(!event || !['completed','failed','launched'].includes(op.status)) return;
      const py=op.tool==='run_python';
      if(!py && (op.tool!=='computer_run' || op.reason==='executor_error')) return;
      const result=py?event.run:event.agres;
      if(!result) return;
      for(const kind of py?['out','err']:['out']){
        const raw=result[kind]; if(typeof raw!=='string'||!raw) continue;
        const body=clip(raw,OUTPUT_LIMIT);
        tool.run(kind,body,+(body.length<raw.length),Date.now(),uid,id,instance,op.seq,op.tool);
      }
    },
    get(uid,id){
      const result={text:'',textTruncated:false,outputs:[],savedAt:null};
      for(const r of read.all(uid,id)){
        result.savedAt=Math.max(result.savedAt,r.savedAt);
        if(r.kind==='text'){result.text+=r.body;result.textTruncated ||= !!r.truncated;}
        else result.outputs.push({seq:r.seq,channel:r.kind,text:r.body,truncated:!!r.truncated});
      }
      return result;
    }
  };
};
