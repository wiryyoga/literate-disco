'use strict';
const {issue}=require('./task-progress');
const fileTools=new Set(['computer_write','computer_edit','computer_move']);
const retryTools=new Set(['computer_run','run_python']);
const resumable=new Set(['interrupted','partial','failed']);

// A decision concerns a specific historical step, never every call of a tool.
// No saved arguments are executed. A conditional retry is not authorization.
function plan(task,verifiedFixes=new Map()){
  const points=new Map(task.checkpoints.map(p=>[p.seq,p]));
  const processes=new Map(task.processChecks.map(p=>[p.seq,p]));
  const files=new Map(task.fileChecks.map(f=>[f.fileId,f]));
  const started=points.get(0)?.kind==='start';
  const steps=[];
  function decide(op){
    const {seq,tool,status}=op,p=points.get(seq);
    const result=(action,reason)=>({seq,tool,action,reason});
    const hold=reason=>result('verify',reason);
    if(!started)return hold('missing_start');
    if(seq>task.tools)return hold('counter_mismatch');
    if(!p || p.kind!=='operation' || p.round!==op.round || p.status!==status || p.incomplete!==false)
      return hold(!p?'missing_checkpoint':p.incomplete?'incomplete_checkpoint':'checkpoint_mismatch');
    if(status==='launched'){
      const state=processes.get(seq)?.state || 'unknown';
      return result(['running','paused'].includes(state)?'skip':'verify','process_'+state);
    }
    const refs=p.fileIds.map(id=>files.get(id));
    if(refs.some(f=>!f || !f.steps.includes(seq)))return hold('missing_link');
    if(refs.some(f=>f.state==='changed'))return result('protect','file_changed');
    const stale=refs.find(f=>f.state!=='unchanged');
    if(stale)return hold('file_'+stale.state);
    if(status==='failed' && retryTools.has(tool) && op.reason==='exit' && !op.signal &&
       Number.isInteger(op.exitCode) && op.exitCode!==0){
      if(refs.length)return hold('partial_outputs');
      return result('retry_after_fix','nonzero_exit');
    }
    if(status==='skipped' && op.reason==='replay_guard' && !refs.length)return result('skip','not_dispatched');
    const problem=issue(op,p);
    if(problem)return hold(problem);
    if(fileTools.has(tool) && !refs.length)return hold('missing_file_evidence');
    if(refs.some(f=>!f.reusable))return hold('unconfirmed_file');
    return result('skip',refs.length?'verified_files':'already_completed');
  }
  // Represent gaps compactly, including a tool started just before a crash.
  let next=1;
  function gap(end){if(next<=end)steps.push({seq:next,through:end,action:'verify',reason:'missing_operation'});}
  for(const op of task.operations){gap(op.seq-1);steps.push(decide(op));next=op.seq+1;}
  gap(task.tools);
  let blockedBy=null;
  if(task.cloudOperation || task.status==='running')blockedBy='active_task';
  else if(!resumable.has(task.status))blockedBy='task_'+task.status;
  else if(!started)blockedBy='missing_start';
  else if(steps.some(s=>s.action==='protect'||s.action==='verify'))blockedBy='review_required';
  const retryQueue=blockedBy?[]:eligible(steps,verifiedFixes.get(task.taskId));
  return {blockedBy,steps,retryQueue};
}

// Internal filter for the continuation executor. Only server-verified changes
// for this task and step may qualify. Never accept a client plan or flags.
function eligible(steps,fixed){
  return steps.filter(s=>s.action==='retry_after_fix' && fixed?.has(s.seq)).map(s=>s.seq);
}
module.exports={plan};
