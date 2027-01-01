import { AGENT_REGISTRY } from './agent-registry.mjs';

const REPLY_CLASSIFICATIONS = new Set([
  'interested',
  'declined',
  'unsubscribe',
  'bounced',
  'followup',
  'objection',
  'reconnect',
  'referral',
  'opt_out',
  'other'
]);

const TERMINAL_RUN_STATUSES = new Set(['complete', 'failed', 'cancelled']);
const ACTIVE_RUN_STATUSES = new Set(['queued', 'running']);

function parseTime(value) {
  if (!value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function durationBetween(startVal, endVal) {
  const start = parseTime(startVal);
  const end = parseTime(endVal);
  if (start === null || end === null || end < start) return null;
  return end - start;
}

function avg(values) {
  if (!values.length) return null;
  return Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function percent(numerator, denominator) {
  if (!denominator || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function classifyLogCategory(eventType = '', source = 'activity') {
  const type = String(eventType).toLowerCase();
  if (type.includes('error') || type.includes('fail') || type.includes('cancel')) return 'error';
  if (type.includes('retry') || type.includes('checkpoint')) return 'retry';
  if (
    type.includes('start') ||
    type.includes('complete') ||
    type.includes('restart') ||
    type.includes('queue') ||
    type.includes('progress')
  ) {
    return 'transition';
  }
  return source === 'message' ? 'result' : 'info';
}

function normalizeBusinessKey(business) {
  const website = String(business?.website || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  if (website) return `w:${website}`;
  const name = String(business?.name || '').trim().toLowerCase();
  if (name) return `n:${name}`;
  return '';
}

function buildLeadLookup(leads = []) {
  const byId = new Map();
  const byKey = new Map();
  for (const lead of leads) {
    if (!lead || typeof lead !== 'object') continue;
    if (lead.id) byId.set(String(lead.id), lead);
    const key = normalizeBusinessKey(lead);
    if (key && !byKey.has(key)) byKey.set(key, lead);
  }
  return { byId, byKey };
}

function findMatchingLead(run, lookup) {
  const businessId = run?.business?.id ? String(run.business.id) : '';
  if (businessId && lookup.byId.has(businessId)) return lookup.byId.get(businessId);
  const key = normalizeBusinessKey(run?.business || {});
  if (key && lookup.byKey.has(key)) return lookup.byKey.get(key);
  return null;
}

function classifyLeadReply(lead) {
  if (!lead) return null;
  const cls = String(lead.classification || '').trim().toLowerCase();
  if (!cls || cls === 'none' || cls === 'new' || cls === 'sent' || cls === 'contacted') return null;
  if (REPLY_CLASSIFICATIONS.has(cls)) return cls;
  return null;
}

export function computeAgentStudioMetrics({
  runs = [],
  tasks = [],
  activity = [],
  messages = [],
  drafts = [],
  leads = [],
  nowMs = Date.now(),
  agentRegistry = AGENT_REGISTRY
} = {}) {
  const runById = new Map();
  for (const run of runs) {
    if (run?.id) runById.set(run.id, run);
  }

  const tasksByRun = new Map();
  for (const task of tasks) {
    if (!task?.run_id) continue;
    if (!tasksByRun.has(task.run_id)) tasksByRun.set(task.run_id, []);
    tasksByRun.get(task.run_id).push(task);
  }
  for (const list of tasksByRun.values()) {
    list.sort((a, b) => (Number(a.sequence) || 0) - (Number(b.sequence) || 0));
  }

  const draftByRun = new Map();
  for (const draft of drafts) {
    if (draft?.run_id && !draftByRun.has(draft.run_id)) draftByRun.set(draft.run_id, draft);
  }

  const leadLookup = buildLeadLookup(leads);

  let activeRuns = 0;
  let completedRuns = 0;
  let partialRuns = 0;
  let failedRuns = 0;
  let cancelledRuns = 0;
  let draftReadyRuns = 0;
  let sentCount = 0;
  let interestedCount = 0;
  let declinedCount = 0;
  let bouncedCount = 0;
  let otherRepliesCount = 0;
  const runDurations = [];

  const discoveredKeys = new Set();
  const analyzedKeys = new Set();
  const draftReadyKeys = new Set();
  const sentKeys = new Set();
  const bouncedKeys = new Set();
  const repliedKeys = new Set();
  const interestedKeys = new Set();

  for (const lead of leads) {
    if (!lead || typeof lead !== 'object') continue;
    const key = normalizeBusinessKey(lead) || (lead.id ? `id:${lead.id}` : '');
    if (!key) continue;
    discoveredKeys.add(key);
    const hasThread = Array.isArray(lead.threads) && lead.threads.length > 0;
    const replyStatus = classifyLeadReply(lead);
    if (hasThread) sentKeys.add(key);
    if (replyStatus === 'bounced') {
      sentKeys.add(key);
      bouncedKeys.add(key);
    } else if (replyStatus) {
      repliedKeys.add(key);
      if (replyStatus === 'interested') interestedKeys.add(key);
    }
  }

  const anomalies = [];
  const runSummaries = [];

  for (const run of runs) {
    const businessName = String(run.business?.name || run.business?.website || 'Business').slice(0, 120);
    const status = String(run.status || 'queued');
    if (ACTIVE_RUN_STATUSES.has(status)) activeRuns++;
    else if (status === 'complete' && run.progress?.partial) partialRuns++;
    else if (status === 'complete') completedRuns++;
    else if (status === 'failed') failedRuns++;
    else if (status === 'cancelled') cancelledRuns++;

    const startRef = run.started_at || run.created_at;
    const durationMs = TERMINAL_RUN_STATUSES.has(status)
      ? durationBetween(startRef, run.completed_at || run.updated_at)
      : null;
    if (durationMs !== null && (status === 'complete' || status === 'failed')) {
      runDurations.push(durationMs);
    }

    const runTasks = tasksByRun.get(run.id) || [];
    const statusByTaskKey = new Map(runTasks.map(t => [t.task_key, t.status]));
    let completedTasks = 0;
    let failedTasks = 0;
    let retryCount = 0;
    let runAnomalyCount = 0;

    for (const task of runTasks) {
      const attempts = Math.max(0, Number(task.attempts) || 0);
      if (attempts > 1) retryCount += attempts - 1;
      if (task.status === 'complete') completedTasks++;
      if (task.status === 'failed') failedTasks++;

      if (task.status === 'running') {
        const leaseMs = parseTime(task.lease_until);
        if (leaseMs !== null && leaseMs <= nowMs) {
          runAnomalyCount++;
          anomalies.push({
            severity: 'error',
            code: 'expired_lease',
            runId: run.id,
            businessName,
            taskKey: task.task_key,
            message: `${task.task_key} worker lease expired and is ready to reclaim.`,
            timestamp: task.lease_until
          });
        }
      }

      if (task.status === 'retrying') {
        const availMs = parseTime(task.available_at);
        if (availMs !== null && availMs > nowMs) {
          const waitSec = Math.max(1, Math.round((availMs - nowMs) / 1000));
          runAnomalyCount++;
          anomalies.push({
            severity: 'info',
            code: 'retry_backoff',
            runId: run.id,
            businessName,
            taskKey: task.task_key,
            message: `${task.task_key} waiting ${waitSec}s before next attempt (${attempts}/${task.max_attempts || 3}).`,
            timestamp: task.available_at
          });
        }
      }

      if (task.status === 'failed' || (task.status !== 'complete' && task.status !== 'cancelled' && task.status !== 'skipped' && attempts >= (Number(task.max_attempts) || 3))) {
        runAnomalyCount++;
        anomalies.push({
          severity: 'error',
          code: 'attempts_exhausted',
          runId: run.id,
          businessName,
          taskKey: task.task_key,
          message: task.last_error || `${task.task_key} stopped after ${attempts}/${task.max_attempts || 3} attempts.`,
          timestamp: task.updated_at || run.updated_at
        });
      }

      if (task.status === 'pending' && Array.isArray(task.dependencies)) {
        const badDeps = task.dependencies.filter(dep => ['failed', 'cancelled', 'skipped'].includes(statusByTaskKey.get(dep)));
        if (badDeps.length) {
          runAnomalyCount++;
          anomalies.push({
            severity: 'warn',
            code: 'blocked_dependency',
            runId: run.id,
            businessName,
            taskKey: task.task_key,
            message: `${task.task_key} is blocked by ${badDeps.join(', ')}.`,
            timestamp: task.updated_at || run.updated_at
          });
        }
      }
    }

    if (ACTIVE_RUN_STATUSES.has(status)) {
      const updatedMs = parseTime(run.updated_at || run.created_at);
      if (updatedMs !== null && nowMs - updatedMs > 15 * 60_000) {
        const idleMin = Math.round((nowMs - updatedMs) / 60_000);
        runAnomalyCount++;
        anomalies.push({
          severity: 'warn',
          code: 'stalled_run',
          runId: run.id,
          businessName,
          taskKey: '',
          message: `No state transition recorded for ${idleMin} min while ${status}.`,
          timestamp: run.updated_at || run.created_at
        });
      }
    }

    const draft = draftByRun.get(run.id) || null;
    const lead = findMatchingLead(run, leadLookup);
    const bizKey = normalizeBusinessKey(lead || run.business || {}) || (lead?.id ? `id:${lead.id}` : `run:${run.id}`);
    discoveredKeys.add(bizKey);
    if (status === 'complete' && !run.progress?.partial) analyzedKeys.add(bizKey);

    const hasLeadThread = Boolean(lead && Array.isArray(lead.threads) && lead.threads.length > 0);
    const isSent = draft?.status === 'sent' || hasLeadThread;
    const hasDraft = Boolean(draft) || isSent;
    if (hasDraft) {
      draftReadyRuns++;
      draftReadyKeys.add(bizKey);
    }
    if (isSent) {
      sentCount++;
      sentKeys.add(bizKey);
    }

    const replyStatus = classifyLeadReply(lead);
    if (replyStatus === 'interested') {
      interestedCount++;
      repliedKeys.add(bizKey);
      interestedKeys.add(bizKey);
    } else if (replyStatus === 'declined' || replyStatus === 'unsubscribe' || replyStatus === 'opt_out') {
      declinedCount++;
      repliedKeys.add(bizKey);
    } else if (replyStatus === 'bounced') {
      bouncedCount++;
      sentKeys.add(bizKey);
      bouncedKeys.add(bizKey);
    } else if (replyStatus) {
      otherRepliesCount++;
      repliedKeys.add(bizKey);
    }

    if (runSummaries.length < 30) {
      runSummaries.push({
        id: run.id,
        businessName,
        businessKey: run.business_key || '',
        status,
        createdAt: run.created_at || null,
        startedAt: run.started_at || null,
        completedAt: run.completed_at || null,
        durationMs,
        completedTasks,
        totalTasks: runTasks.length || Number(run.progress?.total) || 0,
        failedTasks,
        retryCount,
        draftStatus: draft?.status || null,
        sent: isSent,
        replyStatus: replyStatus || null,
        anomalyCount: runAnomalyCount
      });
    }
  }

  const totalReplies = interestedCount + declinedCount + otherRepliesCount;
  const deliveredCount = Math.max(0, sentCount - bouncedCount);
  const deliveryRate = percent(deliveredCount, sentCount);
  const interestedRate = percent(interestedCount, sentCount);
  const positiveReplyShare = percent(interestedCount, totalReplies);

  const pipelineSent = sentKeys.size;
  const pipelineBounced = bouncedKeys.size;
  const pipelineDelivered = Math.max(0, pipelineSent - pipelineBounced);
  const pipelineReplied = repliedKeys.size;
  const pipelineInterested = interestedKeys.size;

  function buildFunnelStages(rawStages) {
    const startCount = rawStages[0]?.count || 0;
    return rawStages.map((stage, idx) => {
      const prevCount = idx === 0 ? null : rawStages[idx - 1].count;
      const conversionFromPrev = idx === 0 ? 100 : percent(stage.count, prevCount);
      const conversionFromStart = startCount > 0 ? percent(stage.count, startCount) : null;
      const dropOffCount = idx === 0 ? 0 : Math.max(0, prevCount - stage.count);
      return {
        key: stage.key,
        label: stage.label,
        count: stage.count,
        detail: stage.detail,
        conversionFromPrev,
        conversionFromStart,
        dropOffCount
      };
    });
  }

  const pipelineStages = buildFunnelStages([
    {
      key: 'discovered',
      label: 'Discovered',
      count: discoveredKeys.size,
      detail: `${leads.length} saved lead${leads.length === 1 ? '' : 's'} · ${runs.length} agent run${runs.length === 1 ? '' : 's'}`
    },
    {
      key: 'analyzed',
      label: 'Analyzed',
      count: analyzedKeys.size,
      detail: `${completedRuns} completed · ${partialRuns} partial · ${activeRuns} active · ${failedRuns} failed`
    },
    {
      key: 'drafts',
      label: 'Draft ready',
      count: draftReadyKeys.size,
      detail: `${drafts.length} saved draft${drafts.length === 1 ? '' : 's'} awaiting review or sent`
    },
    {
      key: 'delivered',
      label: 'Delivered',
      count: pipelineDelivered,
      detail: `${pipelineSent} sent · ${pipelineBounced} bounced (${percent(pipelineDelivered, pipelineSent) ?? '—'}% delivery)`
    },
    {
      key: 'replied',
      label: 'Replied',
      count: pipelineReplied,
      detail: `${percent(pipelineReplied, pipelineDelivered) ?? '—'}% of delivered · ${percent(pipelineReplied, pipelineSent) ?? '—'}% of sent`
    },
    {
      key: 'interested',
      label: 'Interested',
      count: pipelineInterested,
      detail: `${percent(pipelineInterested, pipelineReplied) ?? '—'}% of replies positive`
    }
  ]);

  const agentRunStages = buildFunnelStages([
    {
      key: 'discovered',
      label: 'Investigated',
      count: runs.length,
      detail: `${activeRuns} active · ${cancelledRuns} cancelled`
    },
    {
      key: 'analyzed',
      label: 'Completed',
      count: completedRuns,
      detail: `${failedRuns} failed · ${percent(completedRuns, completedRuns + partialRuns + failedRuns) ?? '—'}% run success`
    },
    {
      key: 'drafts',
      label: 'Draft ready',
      count: draftReadyRuns,
      detail: `${drafts.length} outreach draft${drafts.length === 1 ? '' : 's'} created`
    },
    {
      key: 'delivered',
      label: 'Delivered',
      count: deliveredCount,
      detail: `${sentCount} sent · ${bouncedCount} bounced (${deliveryRate ?? '—'}% delivery)`
    },
    {
      key: 'replied',
      label: 'Replied',
      count: totalReplies,
      detail: `${percent(totalReplies, deliveredCount) ?? '—'}% of delivered · ${percent(totalReplies, sentCount) ?? '—'}% of sent`
    },
    {
      key: 'interested',
      label: 'Interested',
      count: interestedCount,
      detail: `${positiveReplyShare ?? '—'}% of replies positive`
    }
  ]);

  const funnel = {
    defaultScope: discoveredKeys.size > 0 ? 'pipeline' : 'agentRuns',
    scopes: {
      pipeline: {
        label: 'Full pipeline',
        description: 'Unique businesses tracked from discovery and Agent Studio analysis through email delivery and reply outcomes.',
        sentCount: pipelineSent,
        bouncedCount: pipelineBounced,
        deliveredCount: pipelineDelivered,
        deliveryRate: percent(pipelineDelivered, pipelineSent),
        replyRate: percent(pipelineReplied, pipelineDelivered),
        replyRateOfSent: percent(pipelineReplied, pipelineSent),
        interestedRate: percent(pipelineInterested, pipelineSent),
        positiveReplyShare: percent(pipelineInterested, pipelineReplied),
        stages: pipelineStages
      },
      agentRuns: {
        label: 'Agent runs',
        description: 'Cohort of Agent Studio investigations from start through completion, draft generation, delivery, and replies.',
        sentCount,
        bouncedCount,
        deliveredCount,
        deliveryRate,
        replyRate: percent(totalReplies, deliveredCount),
        replyRateOfSent: percent(totalReplies, sentCount),
        interestedRate,
        positiveReplyShare,
        stages: agentRunStages
      }
    },
    stages: pipelineStages
  };

  // Per-agent task stats
  const agentBuckets = new Map();
  for (const [key, meta] of Object.entries(agentRegistry)) {
    agentBuckets.set(key, {
      agentKey: key,
      label: meta.label || key,
      total: 0,
      complete: 0,
      failed: 0,
      retrying: 0,
      running: 0,
      pending: 0,
      skipped: 0,
      cancelled: 0,
      attemptsList: [],
      durations: [],
      lastError: '',
      lastErrorAt: null
    });
  }

  let totalRetries = 0;
  let pendingTasks = 0;
  let runningTasks = 0;
  let staleLeases = 0;
  let providerErrors = 0;
  const taskDurations = [];
  for (const task of tasks) {
    const attempts = Math.max(0, Number(task.attempts) || 0);
    if (attempts > 1) totalRetries += attempts - 1;
    if (task.status === 'pending' || task.status === 'retrying') pendingTasks++;
    if (task.status === 'running') {
      runningTasks++;
      if (parseTime(task.lease_until) !== null && parseTime(task.lease_until) <= nowMs) staleLeases++;
    }
    if (/gemini|resource_exhausted|quota|temporar|overload|rate.?limit/i.test(String(task.last_error || ''))) providerErrors++;
    const key = task.agent_key || task.task_key;
    if (!agentBuckets.has(key)) {
      agentBuckets.set(key, {
        agentKey: key,
        label: key.replaceAll('_', ' '),
        total: 0,
        complete: 0,
        failed: 0,
        retrying: 0,
        running: 0,
        pending: 0,
        skipped: 0,
        cancelled: 0,
        attemptsList: [],
        durations: [],
        lastError: '',
        lastErrorAt: null
      });
    }
    const bucket = agentBuckets.get(key);
    bucket.total++;
    if (Object.hasOwn(bucket, task.status)) bucket[task.status]++;
    if (attempts > 0) bucket.attemptsList.push(attempts);
    if (task.status === 'complete' || task.status === 'failed') {
      const dur = durationBetween(task.created_at, task.completed_at || task.updated_at);
      if (dur !== null) { bucket.durations.push(dur); taskDurations.push(dur); }
    }
    if (task.last_error) {
      const errMs = parseTime(task.updated_at) || 0;
      if (!bucket.lastErrorAt || errMs >= bucket.lastErrorAt) {
        bucket.lastError = String(task.last_error).slice(0, 220);
        bucket.lastErrorAt = errMs;
      }
    }
  }

  const agents = [...agentBuckets.values()].map(b => ({
    agentKey: b.agentKey,
    label: b.label,
    total: b.total,
    complete: b.complete,
    failed: b.failed,
    retrying: b.retrying,
    running: b.running,
    pending: b.pending,
    skipped: b.skipped,
    cancelled: b.cancelled,
    successRate: percent(b.complete, b.complete + b.failed),
    avgAttempts: b.attemptsList.length
      ? Math.round((b.attemptsList.reduce((s, v) => s + v, 0) / b.attemptsList.length) * 10) / 10
      : null,
    avgDurationMs: avg(b.durations),
    lastError: b.lastError || ''
  }));

  // Combined execution logs from activity + messages
  const executionLogs = [];
  for (const row of activity) {
    const run = runById.get(row.run_id);
    const eventType = String(row.event_type || 'activity');
    executionLogs.push({
      id: `act-${row.id ?? `${row.run_id}-${row.created_at}-${eventType}`}`,
      source: 'activity',
      runId: row.run_id || '',
      businessName: String(run?.business?.name || run?.business?.website || '').slice(0, 100),
      taskKey: String(row.task_key || ''),
      agentKey: String(row.task_key || ''),
      eventType,
      category: classifyLogCategory(eventType, 'activity'),
      message: String(row.message || eventType).slice(0, 500),
      timestamp: row.created_at || null,
      details: row.details && typeof row.details === 'object' ? row.details : null
    });
  }
  for (const msg of messages) {
    const run = runById.get(msg.run_id);
    const msgType = String(msg.message_type || 'note');
    const summaryText = msg.content?.summary || msg.content?.message || msg.content?.text || msgType;
    executionLogs.push({
      id: `msg-${msg.id ?? `${msg.run_id}-${msg.created_at}-${msgType}`}`,
      source: 'message',
      runId: msg.run_id || '',
      businessName: String(run?.business?.name || run?.business?.website || '').slice(0, 100),
      taskKey: String(msg.task_key || ''),
      agentKey: String(msg.agent_key || ''),
      eventType: `message:${msgType}`,
      category: classifyLogCategory(msgType, 'message'),
      message: String(summaryText).slice(0, 500),
      timestamp: msg.created_at || null,
      details: msg.content && typeof msg.content === 'object' ? msg.content : null
    });
  }
  executionLogs.sort((a, b) => (parseTime(b.timestamp) || 0) - (parseTime(a.timestamp) || 0));

  anomalies.sort((a, b) => {
    const rank = { error: 0, warn: 1, info: 2 };
    return (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3);
  });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    summary: {
      totalRuns: runs.length,
      activeRuns,
      completedRuns,
      partialRuns,
      failedRuns,
      cancelledRuns,
      successRate: percent(completedRuns, completedRuns + partialRuns + failedRuns),
      avgDurationMs: avg(runDurations),
      medianDurationMs: median(runDurations),
      maxDurationMs: runDurations.length ? Math.max(...runDurations) : null,
      totalRetries,
      pendingTasks,
      runningTasks,
      staleLeases,
      providerErrors,
      avgTaskDurationMs: avg(taskDurations),
      p95TaskDurationMs: taskDurations.length ? taskDurations.sort((a, b) => a - b)[Math.min(taskDurations.length - 1, Math.ceil(taskDurations.length * 0.95) - 1)] : null,
      draftsCount: drafts.length,
      sentCount,
      deliveredCount,
      deliveryRate,
      replyCount: totalReplies,
      interestedCount,
      interestedRate,
      positiveReplyShare,
      declinedCount,
      bouncedCount,
      otherRepliesCount,
      replyRate: percent(totalReplies, sentCount)
    },
    funnel,
    agents,
    runSummaries,
    anomalies: anomalies.slice(0, 60),
    executionLogs: executionLogs.slice(0, 120)
  };
}
