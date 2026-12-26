'use strict';
const {issue}=require('./task-progress');
// Current metadata is not evidence of historical success. Report both axes;
// never replay an operation or treat an older version as still available.
module.exports=function fileChecks({operations,checkpoints,tools},{files,states}) {
  const ops=new Map(operations.map(o=>[o.seq,o]));
  const points=new Map(checkpoints.map(p=>[p.seq,p]));
  const refs=new Map(files.map(f=>[f.fileId,[]]));
  for(const p of checkpoints){
    for(const id of p.fileIds){
      if(!refs.has(id))refs.set(id,[]);
      refs.get(id).push(p.seq);
    }
  }
  const rows=new Map(files.map(f=>[f.fileId,f]));
  return Array.from(refs,([fileId,steps])=>{
    const file=rows.get(fileId),seq=file?.seq??null;
    const state=states.get(fileId)??'unregistered';
    const confirmed=n=>n>0 && n<=tools && ops.has(n) && !issue(ops.get(n),points.get(n));
    const linked=points.get(0)?.kind==='start' && seq!==null && steps.at(-1)===seq;
    const verified=linked && confirmed(seq);
    const movedAt=steps.filter((n,i)=>i>0 && confirmed(n) && ops.get(n).tool==='computer_move');
    const editedAt=steps.filter(n=>confirmed(n) && ops.get(n).tool==='computer_edit');
    return {fileId,seq,steps,movedAt,editedAt,state,downloadable:!!file?.available,
      reason:file?.reason??null,reusable:verified && state==='unchanged'};
  });
};
