import { createSharedContext } from './shared-context.mjs';

const isoNow = clock => new Date(clock()).toISOString();

function nextTaskWakeAt(tasks, completed, now) {
  let next = Infinity;
  for (const task of tasks) {
    if (!(task.dependencies || []).every(key => completed.has(key))) continue;
    const due = task.status === 'running' ? task.lease_until
      : ['pending', 'retrying'].includes(task.status) ? task.available_at : null;
    const time = Date.parse(due || '');
    if (time > now) next = Math.min(next, time);
  }
  return Number.isFinite(next) ? new Date(next).toISOString() : null;
}

async function updateRunIfStatus(repository, runId, statuses, patch) {
  if (typeof repository.updateRunIfStatus === 'function') {
    return repository.updateRunIfStatus(runId, statuses, patch);
  }
  const current = await repository.getRun(runId);
  if (!current || !statuses.includes(current.status)) return null;
  return repository.updateRun(runId, patch);
}

async function updateTaskIfStatus(repository, taskId, statuses, patch, runId) {
  if (typeof repository.updateTaskIfStatus === 'function') {
    return repository.updateTaskIfStatus(taskId, statuses, patch);
  }
  const current = (await repository.listTasks(runId)).find(task => task.id === taskId);
  if (!current || !statuses.includes(current.status)) return null;
  return repository.updateTask(taskId, patch);
}

// Only tasks whose dependency chain is terminally blocked may be skipped.
// Independent branches must remain runnable, including when a peer is leased by another worker.
async function skipFailedDependencies(repository, tasks, runId, at) {
  const blocked = new Set(tasks.filter(task => ['failed', 'skipped', 'cancelled'].includes(task.status)).map(task => task.task_key));
  let changed = false;
  let propagated;
  do {
    propagated = false;
    for (const task of tasks) {
      if (blocked.has(task.task_key) || !['pending', 'retrying'].includes(task.status) ||
          !(task.dependencies || []).some(key => blocked.has(key))) continue;
      const saved = await updateTaskIfStatus(repository, task.id, ['pending', 'retrying'], {
        status: 'skipped', last_error: 'A required agent task failed.', updated_at: at, lease_until: null
      }, runId);
      if (!saved) continue;
      blocked.add(task.task_key);
      changed = propagated = true;
    }
  } while (propagated);
  return changed ? repository.listTasks(runId) : tasks;
}

function progressKey(checkpoint={}) {
  const {__resume,...data}=checkpoint || {};
  if(data.crawl) {
    const c=data.crawl;
    return JSON.stringify({pages:c.pages?.length||0,visited:c.visitedUrls?.length||0,failed:c.failedUrls?.length||0,pending:c.pendingUrls?.length||0});
  }
  return JSON.stringify(data);
}

function canRunTask(task, completed, now, forceDue) {
  return (['pending', 'retrying'].includes(task.status) ||
      (task.status === 'running' && task.lease_until && Date.parse(task.lease_until) <= now)) &&
    ((forceDue && task.status === 'retrying') || !task.available_at || Date.parse(task.available_at) <= now) &&
    (task.dependencies || []).every(key => completed.has(key));
}

async function updateClaimedTask(repository, task, patch) {
  if (typeof repository.updateClaimedTask === 'function') {
    return repository.updateClaimedTask(task.id, task.lease_until, patch);
  }
  const current = (await repository.listTasks(task.run_id)).find(item => item.id === task.id);
  if (!current || current.status !== 'running' || current.lease_until !== task.lease_until) return null;
  return repository.updateTask(task.id, patch);
}

async function getRunControlOutcome(repository, runId) {
  const current = await repository.getRun(runId);
  if (!current) return { run: null, outcome: 'missing' };
  if (current.cancellation_requested || current.status === 'cancelled') return { run: current, outcome: 'cancelled' };
  if (current.status === 'paused') return { run: current, outcome: 'paused' };
  return null;
}

export async function advanceAgentRun({
  runId, repository, registry, clock = Date.now, signal, forceDue = false,
  maxParallel = 1, deadline = Number.POSITIVE_INFINITY, minimumTaskBudgetMs = 0, taskTimeoutMs = 25_000
}) {
  let run = await repository.getRun(runId);
  if (!run) throw new Error('Agent run not found.');
  let tasks = await repository.listTasks(runId);
  const at = isoNow(clock);

  if (run.cancellation_requested || run.status === 'cancelled') {
    const alreadyCancelled = run.status === 'cancelled';
    for (const task of tasks.filter(item => ['pending', 'retrying', 'running'].includes(item.status))) {
      await repository.updateTask(task.id, { status: 'cancelled', updated_at: at, lease_until: null });
    }
    if (!alreadyCancelled) {
      run = await repository.updateRun(runId, { status: 'cancelled', cancellation_requested: true, updated_at: at, completed_at: run.completed_at || at });
      await repository.appendActivity(runId, { type: 'run_cancelled', message: 'Investigation stopped by the user.', created_at: at });
    }
    return { run, task: null, outcome: 'cancelled' };
  }
  if (run.status === 'paused') {
    return { run, task: null, outcome: 'paused' };
  }
  if (signal?.aborted) throw signal.reason || new Error('Agent run interrupted.');
  if (deadline - clock() < minimumTaskBudgetMs) return { run, task: null, outcome: 'deferred_budget' };

  const completed = new Set(tasks.filter(task => task.status === 'complete').map(task => task.task_key));
  const runnable = tasks
    .filter(task => canRunTask(task, completed, clock(), forceDue))
    .sort((a, b) => (a.sequence || 0) - (b.sequence || 0));

  if (!runnable.length) {
    tasks = await skipFailedDependencies(repository, tasks, runId, at);
    const currentCompleted = new Set(tasks.filter(task => task.status === 'complete').map(task => task.task_key));
    const failed = tasks.filter(task => task.status === 'failed').length;
    const allDone = tasks.every(task => ['complete', 'failed', 'cancelled', 'skipped'].includes(task.status));
    const status = allDone ? (failed ? 'failed' : 'complete') : 'running';
    const updated = await updateRunIfStatus(repository, runId, ['queued', 'running'], {
      status,
      progress: { total: tasks.length, completed: currentCompleted.size, failed, ...(tasks.some(t=>t.task_key==='website_audit' && t.output?.partial) ? {partial:true} : {}) },
      updated_at: at,
      ...(allDone ? { completed_at: at } : {})
    });
    if (!updated) {
      const controlled = await getRunControlOutcome(repository, runId);
      run = controlled?.run || await repository.getRun(runId);
      return { run, task: null, outcome: controlled?.outcome || run?.status || 'superseded', hasRunnable: false };
    }
    return { run: updated, task: null, outcome: status,
      hasRunnable: !allDone && tasks.some(task => canRunTask(task, currentCompleted, clock(), forceDue)),
      nextWakeAt: !allDone ? nextTaskWakeAt(tasks, currentCompleted, clock()) : null };
  }

  const claimedEntries = [];
  let expiredFinalAttempt = false;
  const candidates = runnable.slice(0, Math.max(1, Math.min(4, Math.round(Number(maxParallel) || 1))));
  for (const candidate of candidates) {
    if (deadline - clock() < minimumTaskBudgetMs) break;
    if (candidate.status === 'running' && candidate.attempts >= candidate.max_attempts) {
      const saved = await updateClaimedTask(repository, candidate, { status: 'failed', last_error: 'Worker lease expired after the final allowed attempt.', lease_until: null, updated_at: at });
      if (!saved) continue;
      await repository.appendActivity(runId, { type: 'task_failed', task_key: candidate.task_key, message: `${candidate.task_key} stopped after its worker lease expired.`, created_at: at });
      expiredFinalAttempt = true;
      continue;
    }
    // Older successful checkpoint yields consumed claim attempts. Recover only a
    // due, retrying checkpoint with no actual error; never reset failed retries.
    if (candidate.status==='retrying' && candidate.checkpoint && !candidate.last_error && Number(candidate.attempts)>=Number(candidate.max_attempts)) {
      const reset = await updateTaskIfStatus(repository,candidate.id,['retrying'],{attempts:Math.max(0,Number(candidate.max_attempts)-1),updated_at:at},runId);
      if (!reset) continue;
    }
    const claim = await repository.claimTask(candidate.id, { now: isoNow(clock), leaseUntil: new Date(clock() + 90_000).toISOString() });
    if (claim) claimedEntries.push({ candidate, claimed: { ...candidate, ...claim, attempts: Number(claim.attempts) || candidate.attempts + 1, status: 'running' } });
  }
  if (!claimedEntries.length) {
    tasks = await repository.listTasks(runId);
    return { run: await repository.getRun(runId) || run, task: null, outcome: 'claimed_elsewhere', hasRunnable: expiredFinalAttempt,
      nextWakeAt: nextTaskWakeAt(tasks, completed, clock()) };
  }

  run = await updateRunIfStatus(repository, runId, ['queued', 'running'], {
    status: 'running', started_at: run.started_at || at, updated_at: at
  });
  if (!run) {
    const controlled = await getRunControlOutcome(repository, runId);
    return { run: controlled?.run || await repository.getRun(runId), task: null, outcome: controlled?.outcome || 'claimed_elsewhere', hasRunnable: false };
  }
  const claimedTasks = tasks.map(task => claimedEntries.find(entry => entry.claimed.id === task.id)?.claimed || task);
  const outcomes = await Promise.all(claimedEntries.map(async ({ claimed }) => {
    const agent = registry[claimed.agent_key];
    if (typeof agent !== 'function') {
      const failedAt = isoNow(clock);
      const saved = await updateClaimedTask(repository, claimed, { status: 'failed', last_error: `No implementation registered for ${claimed.agent_key}.`, lease_until: null, updated_at: failedAt });
      if (!saved) return { task: claimed, outcome: (await getRunControlOutcome(repository, runId))?.outcome || 'superseded' };
      await repository.appendActivity(runId, { type: 'task_failed', task_key: claimed.task_key, message: 'No specialist implementation is registered.', created_at: failedAt });
      return { task: claimed, outcome: 'failed' };
    }
    const context = createSharedContext(run, claimedTasks, []);
    const taskDeadline = Math.min(deadline, clock() + Math.max(1000, Number(taskTimeoutMs) || 25_000));
    const taskSignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(Math.max(1000, taskDeadline - clock()))])
      : AbortSignal.timeout(Math.max(1000, taskDeadline - clock()));
    try {
      const output = await agent({ context, task: claimed, checkpoint: claimed.checkpoint, signal: taskSignal, deadline: taskDeadline });
      if (!output || typeof output !== 'object' || Array.isArray(output)) throw new Error('Agent returned an invalid structured result.');
      const controlled = await getRunControlOutcome(repository, runId);
      if (controlled) return { task: claimed, outcome: controlled.outcome };
      if (output.__checkpoint === true) {
        const checkpointAt = isoNow(clock);
        const checkpoint=output.checkpoint || {};
        const priorResume=claimed.checkpoint?.__resume || {};
        const count=(Number(priorResume.count)||0)+1;
        const stagnant=progressKey(claimed.checkpoint)===progressKey(checkpoint) ? (Number(priorResume.stagnant)||0)+1 : 0;
        if (count>40 || stagnant>=4) throw new Error('Research stopped after repeated checkpoints without progress. Existing evidence was retained.');
        const saved = await updateClaimedTask(repository, claimed, {
          status: 'retrying', checkpoint: {...checkpoint,__resume:{count,stagnant}},
          attempts:Math.max(0,Number(claimed.attempts)-1),last_error:null,
          available_at: output.availableAt || new Date(clock() + 60_000).toISOString(),
          lease_until: null, updated_at: checkpointAt
        });
        if (!saved) return { task: claimed, outcome: (await getRunControlOutcome(repository, runId))?.outcome || 'superseded' };
        await repository.appendActivity(runId, {
          type: 'task_checkpointed', task_key: claimed.task_key,
          message: String(output.message || `${claimed.task_key} saved a checkpoint and will resume.`).slice(0, 500),
          created_at: checkpointAt
        });
        return { task: claimed, outcome: 'checkpointed' };
      }
      const doneAt = isoNow(clock);
      const saved = await updateClaimedTask(repository, claimed, { status: 'complete', output, checkpoint: null, lease_until: null, last_error: null, updated_at: doneAt, completed_at: doneAt });
      if (!saved) return { task: claimed, outcome: (await getRunControlOutcome(repository, runId))?.outcome || 'superseded' };
      await repository.appendMessage(runId, {
        user_id: run.user_id, task_id: claimed.id, task_key: claimed.task_key, agent_key: claimed.agent_key,
        message_type: 'result',
        content: { summary: String(output.summary || `${claimed.task_key} completed.`).slice(0, 1000), resultKeys: Object.keys(output).slice(0, 30) },
        created_at: doneAt
      });
      await repository.appendActivity(runId, { type: 'task_completed', task_key: claimed.task_key, message: `${claimed.task_key} completed.`, created_at: doneAt });
      return { task: { ...claimed, output }, outcome: 'completed' };
    } catch (error) {
      const controlled = await getRunControlOutcome(repository, runId);
      if (controlled) return { task: claimed, outcome: controlled.outcome };
      const failedAt = isoNow(clock);
      const retry = claimed.attempts < claimed.max_attempts;
      const safeError = String(error?.message || 'Agent task failed.').slice(0, 500);
      const baseDelayMs = Math.min(60, 2 ** claimed.attempts) * 60_000;
      const retryAfterMs = Math.max(0, Number(error?.retryAfterMs) || 0);
      const retryDelayMs = Math.max(retryAfterMs, Math.round(baseDelayMs * (0.8 + Math.random() * 0.4)));
      const saved = await updateClaimedTask(repository, claimed, {
        status: retry ? 'retrying' : 'failed', last_error: safeError, lease_until: null,
        available_at: retry ? new Date(clock() + retryDelayMs).toISOString() : failedAt,
        updated_at: failedAt
      });
      if (!saved) return { task: claimed, outcome: (await getRunControlOutcome(repository, runId))?.outcome || 'superseded' };
      await repository.appendMessage(runId, {
        user_id: run.user_id, task_id: claimed.id, task_key: claimed.task_key, agent_key: claimed.agent_key,
        message_type: retry ? 'retry' : 'error',
        content: { message: safeError, attempt: claimed.attempts, retrying: retry }, created_at: failedAt
      });
      await repository.appendActivity(runId, { type: retry ? 'task_retry' : 'task_failed', task_key: claimed.task_key, message: retry ? `${claimed.task_key} failed; retry scheduled.` : `${claimed.task_key} exhausted its retries.`, created_at: failedAt });
      return { task: claimed, outcome: retry ? 'retrying' : 'failed', error: safeError, status: Number(error?.status) || null, retryAfterMs };
    }
  }));

  const updatedTasks = await skipFailedDependencies(repository, await repository.listTasks(runId), runId, isoNow(clock));
  const doneTaskKeys = new Set(updatedTasks.filter(task => task.status === 'complete').map(task => task.task_key));
  const hasRunnable = updatedTasks.some(task => canRunTask(task, doneTaskKeys, clock(), forceDue));
  const allDone = updatedTasks.every(task => ['complete', 'failed', 'cancelled', 'skipped'].includes(task.status));
  const failedCount = updatedTasks.filter(task => task.status === 'failed').length;
  const doneCount = updatedTasks.filter(task => task.status === 'complete').length;
  const finalAt = isoNow(clock);
  run = await updateRunIfStatus(repository, runId, ['queued', 'running'], {
    status: allDone ? (failedCount ? 'failed' : 'complete') : 'running',
    progress: { total: updatedTasks.length, completed: doneCount, failed: failedCount, ...(updatedTasks.some(t=>t.task_key==='website_audit' && t.output?.partial) ? {partial:true} : {}) },
    updated_at: finalAt,
    ...(allDone ? { completed_at: finalAt } : {})
  });
  if (!run) {
    const controlled = await getRunControlOutcome(repository, runId);
    run = controlled?.run || await repository.getRun(runId);
    return { run, task: outcomes[0]?.task || null, outcome: controlled?.outcome || 'superseded', tasks: outcomes.map(item => item.task), taskOutcomes: outcomes, hasRunnable: false };
  }
  return { run, task: outcomes[0]?.task || null, outcome: outcomes.length === 1 ? outcomes[0].outcome : 'batch_completed', tasks: outcomes.map(item => item.task), taskOutcomes: outcomes, hasRunnable,
    nextWakeAt: allDone ? null : nextTaskWakeAt(updatedTasks, doneTaskKeys, clock()) };
}

export async function pauseAgentRun(runId, repository, clock = Date.now) {
  const run = await repository.getRun(runId);
  if (!run) return null;
  if (['complete', 'failed', 'cancelled'].includes(run.status)) return run;
  if (run.status === 'paused') return run;
  const at = isoNow(clock);
  const updated = await updateRunIfStatus(repository, runId, ['queued', 'running'], { status: 'paused', cancellation_requested: false, updated_at: at });
  if (!updated) return await repository.getRun(runId) || run;
  const tasks = typeof repository.listTasks === 'function' ? await repository.listTasks(runId) : [];
  for (const task of tasks) {
    if (task.status === 'running') {
      await updateTaskIfStatus(repository, task.id, ['running'], { status: 'pending', lease_until: null, updated_at: at }, runId);
    } else if (task.lease_until) {
      await updateTaskIfStatus(repository, task.id, ['pending', 'retrying'], { lease_until: null, updated_at: at }, runId);
    }
  }
  if (typeof repository.appendActivity === 'function') {
    await repository.appendActivity(runId, {
      type: 'run_paused',
      message: 'Investigation paused by the user. Saved progress and checkpoints are preserved.',
      created_at: at
    });
  }
  return updated;
}

export async function cancelAgentRun(runId, repository, clock = Date.now) {
  const run = await repository.getRun(runId);
  if (!run) return null;
  if (['complete', 'failed', 'cancelled'].includes(run.status)) return run;
  const at = isoNow(clock);
  const updated = await updateRunIfStatus(repository, runId, ['queued', 'running', 'paused'], {
    status: 'cancelled', cancellation_requested: true, updated_at: at, completed_at: at
  });
  if (!updated) return await repository.getRun(runId) || run;
  const tasks = typeof repository.listTasks === 'function' ? await repository.listTasks(runId) : [];
  for (const task of tasks.filter(item => ['pending', 'retrying', 'running'].includes(item.status))) {
    await updateTaskIfStatus(repository, task.id, ['pending', 'retrying', 'running'], { status: 'cancelled', updated_at: at, lease_until: null }, runId);
  }
  if (typeof repository.appendActivity === 'function') {
    await repository.appendActivity(runId, {
      type: 'run_cancelled',
      message: 'Investigation stopped by the user.',
      created_at: at
    });
  }
  return updated;
}

