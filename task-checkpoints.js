'use strict';
// A boundary in the operation journal, not a promise that an action is safe to replay.
// seq=0 marks task creation. Only the owning store calls capture after a fresh insert.
module.exports = function checkpoints(db) {
  const insert=db.prepare(`INSERT INTO chat_task_checkpoints
    (task_id,seq,created_at,requests,file_ids,channels,text_bytes,incomplete)
    SELECT t.task_id,?,max(t.started_at,?),t.requests,
      (SELECT json_group_array(file_id) FROM chat_task_files WHERE task_id=t.task_id AND seq=?),
      (SELECT json_group_array(kind) FROM chat_task_results WHERE task_id=t.task_id AND seq=? AND kind!='text'),
      (SELECT coalesce(sum(length(CAST(body AS BLOB))),0) FROM chat_task_results WHERE task_id=t.task_id AND kind='text'),?
    FROM chat_tasks t WHERE t.task_id=?`);
  const list=db.prepare(`SELECT c.seq,c.created_at AS createdAt,c.requests,c.file_ids,c.channels,
    c.text_bytes AS textBytes,c.incomplete,o.round,o.status
    FROM chat_task_checkpoints c JOIN chat_tasks t USING(task_id)
    LEFT JOIN chat_task_operations o ON o.task_id=c.task_id AND o.seq=c.seq
    WHERE t.uid=? AND c.task_id=? ORDER BY c.seq`);
  return {
    // Synchronous, including when the caller already owns a transaction.
    atomic(fn) {
      db.exec('SAVEPOINT task_boundary');
      try {
        const result=fn();
        db.exec('RELEASE task_boundary');
        return result;
      } catch(e) {
        db.exec('ROLLBACK TO task_boundary; RELEASE task_boundary');
        throw e;
      }
    },
    capture(id,seq,incomplete=false) {
      insert.run(seq,Date.now(),seq,seq,+incomplete,id);
    },
    read(uid,id) {
      return list.all(uid,id).map(({file_ids,channels,incomplete,...row})=>({
        ...row,kind:row.seq===0?'start':'operation',fileIds:JSON.parse(file_ids),
        channels:JSON.parse(channels),incomplete:!!incomplete
      }));
    }
  };
};
