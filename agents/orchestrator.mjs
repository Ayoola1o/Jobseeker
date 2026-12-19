import { createSharedContext } from './shared-context.mjs';

const isoNow = clock => new Date(clock()).toISOString();

export async function advanceAgentRun({ runId, repository, registry, clock = Date.now, signal, forceDue = false }) {
  let run = await repository.getRun(runId);
  if (!run) throw new Error('Agent run not found.');
  let tasks = await repository.listTasks(runId);
  const at = isoNow(clock);

  if (run.cancellation_requested) {
    for (const task of tasks.filter(item => ['pending', 'retrying'].includes(item.status))) {
      await repository.updateTask(task.id, { status: 'cancelled', updated_at: at, lease_until: null });
    }
    run = await repository.updateRun(runId, { status: 'cancelled', updated_at: at, completed_at: at });
    await repository.appendActivity(runId, { type: 'run_cancelled', message: 'Investigation cancelled by the user.', created_at: at });
    return { run, task: null, outcome: 'cancelled' };
  }
  if (signal?.aborted) throw signal.reason || new Error('Agent run interrupted.');

  const completed = new Set(tasks.filter(task => task.status === 'complete').map(task => task.task_key));
  const failed = tasks.some(task => task.status === 'failed');
  const runnable = tasks
    .filter(task => ['pending', 'retrying'].includes(task.status) || (task.status === 'running' && task.lease_until && Date.parse(task.lease_until) <= clock()))
    .filter(task => (forceDue && task.status === 'retrying') || !task.available_at || Date.parse(task.available_at) <= clock())
    .filter(task => (task.dependencies || []).every(key => completed.has(key)))
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

  if (!runnable.length) {
    if (failed) {
      for (const task of tasks.filter(item => ['pending', 'retrying'].includes(item.status))) {
        await repository.updateTask(task.id, { status: 'skipped', last_error: 'A required agent task failed.', updated_at: at, lease_until: null });
      }
      tasks = await repository.listTasks(runId);
    }
    const allDone = tasks.every(task => ['complete', 'cancelled', 'skipped'].includes(task.status));
    const status = failed ? 'failed' : allDone ? 'complete' : 'running';
    run = await repository.updateRun(runId, {
      status,
      progress: { total: tasks.length, completed: completed.size, failed: tasks.filter(task => task.status === 'failed').length },
      updated_at: at,
      ...(allDone || failed ? { completed_at: at } : {})
    });
    return { run, task: null, outcome: status };
  }

  const candidate = runnable[0];
  if (candidate.status === 'running' && candidate.attempts >= candidate.max_attempts) {
    await repository.updateTask(candidate.id, { status: 'failed', last_error: 'Worker lease expired after the final allowed attempt.', lease_until: null, updated_at: at });
    await repository.appendActivity(runId, { type: 'task_failed', task_key: candidate.task_key, message: `${candidate.task_key} stopped after its worker lease expired.`, created_at: at });
    return { run: await repository.updateRun(runId, { status: 'running', updated_at: at }), task: candidate, outcome: 'failed' };
  }
  const claim = await repository.claimTask(candidate.id, { now: at, leaseUntil: new Date(clock() + 4 * 60_000).toISOString() });
  if (!claim) return { run, task: candidate, outcome: 'claimed_elsewhere' };

  const claimed = { ...candidate, ...claim, attempts: Number(claim.attempts) || candidate.attempts + 1, status: 'running' };
  const claimedTasks = tasks.map(task => task.id === claimed.id ? claimed : task);
  const messages = await repository.listMessages(runId);
  const context = createSharedContext(run, claimedTasks, messages);
  const agent = registry[claimed.agent_key];
  if (typeof agent !== 'function') {
    await repository.updateTask(claimed.id, { status: 'failed', last_error: `No implementation registered for ${claimed.agent_key}.`, lease_until: null, updated_at: at });
    await repository.appendActivity(runId, { type: 'task_failed', task_key: claimed.task_key, message: 'No specialist implementation is registered.', created_at: at });
    return { run: await repository.updateRun(runId, { status: 'running', updated_at: at }), task: claimed, outcome: 'failed' };
  }

  run = await repository.updateRun(runId, { status: 'running', started_at: run.started_at || at, updated_at: at });
  try {
    const output = await agent({ context, task: claimed, checkpoint: claimed.checkpoint, signal });
    if (!output || typeof output !== 'object' || Array.isArray(output)) throw new Error('Agent returned an invalid structured result.');
    if (output.__checkpoint === true) {
      const checkpointAt = isoNow(clock);
      await repository.updateTask(claimed.id, {
        status: 'retrying',
        checkpoint: output.checkpoint || {},
        available_at: output.availableAt || new Date(clock() + 60_000).toISOString(),
        lease_until: null,
        updated_at: checkpointAt
      });
      await repository.appendActivity(runId, {
        type: 'task_checkpointed',
        task_key: claimed.task_key,
        message: String(output.message || `${claimed.task_key} saved a checkpoint and will resume.`).slice(0, 500),
        created_at: checkpointAt
      });
      return { run: await repository.updateRun(runId, { status: 'running', updated_at: checkpointAt }), task: claimed, outcome: 'checkpointed' };
    }
    const doneAt = isoNow(clock);
    await repository.updateTask(claimed.id, { status: 'complete', output, checkpoint: null, lease_until: null, last_error: null, updated_at: doneAt, completed_at: doneAt });
    await repository.appendMessage(runId, {
      user_id: run.user_id,
      task_id: claimed.id,
      task_key: claimed.task_key,
      agent_key: claimed.agent_key,
      message_type: 'result',
      content: { summary: String(output.summary || `${claimed.task_key} completed.`).slice(0, 1000), resultKeys: Object.keys(output).slice(0, 30) },
      created_at: doneAt
    });
    await repository.appendActivity(runId, { type: 'task_completed', task_key: claimed.task_key, message: `${claimed.task_key} completed.`, created_at: doneAt });
    const updatedTasks = await repository.listTasks(runId);
    const doneCount = updatedTasks.filter(task => task.status === 'complete').length;
    const failedCount = updatedTasks.filter(task => task.status === 'failed').length;
    const allDone = updatedTasks.every(task => ['complete', 'cancelled', 'skipped'].includes(task.status));
    const nextRunStatus = allDone ? (failedCount ? 'failed' : 'complete') : 'running';
    run = await repository.updateRun(runId, {
      status: nextRunStatus,
      progress: { total: updatedTasks.length, completed: doneCount, failed: failedCount },
      updated_at: doneAt,
      ...(allDone ? { completed_at: doneAt } : {})
    });
    return { run, task: { ...claimed, output }, outcome: 'completed' };
  } catch (error) {
    const failedAt = isoNow(clock);
    const retry = claimed.attempts < claimed.max_attempts;
    const safeError = String(error?.message || 'Agent task failed.').slice(0, 500);
    await repository.updateTask(claimed.id, {
      status: retry ? 'retrying' : 'failed',
      last_error: safeError,
      lease_until: null,
      available_at: retry ? new Date(clock() + Math.min(60, 2 ** claimed.attempts) * 60_000).toISOString() : failedAt,
      updated_at: failedAt
    });
    await repository.appendMessage(runId, {
      user_id: run.user_id,
      task_id: claimed.id,
      task_key: claimed.task_key,
      agent_key: claimed.agent_key,
      message_type: retry ? 'retry' : 'error',
      content: { message: safeError, attempt: claimed.attempts, retrying: retry },
      created_at: failedAt
    });
    await repository.appendActivity(runId, { type: retry ? 'task_retry' : 'task_failed', task_key: claimed.task_key, message: retry ? `${claimed.task_key} failed; retry scheduled.` : `${claimed.task_key} exhausted its retries.`, created_at: failedAt });
    return { run: await repository.updateRun(runId, { status: 'running', updated_at: failedAt }), task: claimed, outcome: retry ? 'retrying' : 'failed' };
  }
}

export async function cancelAgentRun(runId, repository) {
  const run = await repository.getRun(runId);
  if (!run) return null;
  if (['complete', 'failed', 'cancelled'].includes(run.status)) return run;
  return repository.updateRun(runId, { cancellation_requested: true, updated_at: new Date().toISOString() });
}

