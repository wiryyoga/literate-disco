'use strict';
// Historical evidence only. Neither the last success nor the contiguous prefix
// authorizes replay. File freshness and process liveness are separate checks.
function issue(op, point) {
  if (!point) return 'missing_checkpoint';
  if (point.kind !== 'operation' || point.status !== op.status || point.round !== op.round)
    return 'checkpoint_mismatch';
  if (op.status !== 'completed') return op.status;
  if (point.incomplete !== false) return 'incomplete_checkpoint';
  if (op.tool === 'unknown' || op.signal != null || op.reason != null ||
      (op.exitCode != null && op.exitCode !== 0)) return 'conflicting_result';
  if ((op.tool === 'computer_run' || op.tool === 'run_python') && op.exitCode !== 0)
    return 'missing_exit_code';
  return null;
}

// Both journals are read in one snapshot; seq is unique and ordered by SQLite.
module.exports = function taskProgress({tools, operations, checkpoints}) {
  const bySeq = new Map(checkpoints.map(p => [p.seq, p]));
  const started = bySeq.get(0)?.kind === 'start';
  let lastSuccessfulStep = null, completedThrough = 0, firstUnconfirmedStep = null;
  if (!started) firstUnconfirmedStep = {seq:0, reason:'missing_start'};
  for (const op of operations) {
    const {seq, round, tool, finishedAt} = op;
    if (seq > tools) break;
    if (!firstUnconfirmedStep && seq !== completedThrough + 1)
      firstUnconfirmedStep = {seq:completedThrough + 1, reason:'missing_operation'};
    const reason = issue(op, bySeq.get(seq));
    if (reason) {
      firstUnconfirmedStep ??= {seq, reason};
      continue;
    }
    lastSuccessfulStep = {seq, round, tool, finishedAt};
    if (!firstUnconfirmedStep) completedThrough = seq;
  }
  if (!firstUnconfirmedStep && completedThrough < tools)
    firstUnconfirmedStep = {seq:completedThrough + 1, reason:'missing_operation'};
  return {lastSuccessfulStep, completedThrough, firstUnconfirmedStep};
};

module.exports.issue = issue;
