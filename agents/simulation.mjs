import { createHash, randomUUID } from 'node:crypto';
import { planBusinessInvestigation } from './task-planner.mjs';
import { advanceAgentRun } from './orchestrator.mjs';
import { createEvidenceQaAgent, createSpecialistRegistry } from './specialist-agents.mjs';
import { AGENT_REGISTRY } from './agent-registry.mjs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SIMULATION_SCENARIOS = Object.freeze([
  {
    id: 'happy_path',
    label: 'Discovered business → full dispatch',
    description: 'Verifies end-to-end transition from discovery intake and research queue through all 7 agents, QA pass, and dry-run Gmail dispatch.',
    expectedDispatch: 'dispatched',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'passed'
  },
  {
    id: 'checkpoint_resume',
    label: 'Research checkpoint & auto-resume',
    description: 'Pauses business_research on a durable checkpoint mid-crawl and verifies the orchestrator resumes cleanly without stalling or losing attempts.',
    expectedDispatch: 'dispatched',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'passed'
  },
  {
    id: 'transient_retry',
    label: 'Transient 429 retry recovery',
    description: 'Injects a temporary error in competitor_intelligence, verifies retry backoff scheduling, and confirms the run finishes 7/7 complete and dispatches.',
    expectedDispatch: 'dispatched',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'passed'
  },
  {
    id: 'missing_email',
    label: 'Safety gate: missing recipient email',
    description: 'Tests a discovered business with no valid contact email; verifies Research Queue holds at review, QA flags recipientValid=false, and dispatch is blocked.',
    expectedDispatch: 'blocked',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'needs_review'
  },
  {
    id: 'suppressed_lead',
    label: 'Safety gate: opted-out / prior outreach',
    description: 'Tests a business already marked declined or previously contacted; verifies the pre-dispatch gate stops the email before sending.',
    expectedDispatch: 'blocked',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'passed'
  },
  {
    id: 'invalid_citation',
    label: 'Safety gate: unverified draft citation',
    description: 'Produces an outreach draft referencing a missing source ID; verifies real QA returns needs_review and prevents dispatch.',
    expectedDispatch: 'blocked',
    expectedRunStatus: 'complete',
    expectedQaStatus: 'needs_review'
  }
]);

const DEFAULT_SIM_BUSINESS = Object.freeze({
  id: 'sim-lead-northstar',
  name: 'Northstar Dental Studio',
  website: 'https://northstardental.example',
  city: 'Austin, TX',
  industry: 'Dental clinic',
  email: 'hello@northstardental.example'
});

function fingerprintFor(business) {
  const key = String(business.website || business.name || 'sandbox-business').trim().toLowerCase();
  return `sim-${createHash('sha256').update(key).digest('hex').slice(0, 16)}`;
}

function normalizeSimBusiness(input = {}, scenarioId) {
  const rawName = String(input?.name || '').trim().slice(0, 160);
  const rawWebsite = String(input?.website || '').trim().slice(0, 500);
  const rawCity = String(input?.city || '').trim().slice(0, 100);
  const rawIndustry = String(input?.industry || '').trim().slice(0, 120);
  const rawEmail = String(input?.email || '').trim().toLowerCase().slice(0, 200);

  const base = rawName || rawWebsite
    ? {
        id: String(input?.id || `sim-${randomUUID().slice(0, 8)}`),
        name: rawName || rawWebsite.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0],
        website: rawWebsite || 'https://example-business.example',
        city: rawCity || 'Austin, TX',
        industry: rawIndustry || 'Local services',
        email: EMAIL_RE.test(rawEmail) ? rawEmail : DEFAULT_SIM_BUSINESS.email,
        classification: String(input?.classification || '').toLowerCase(),
        threads: Array.isArray(input?.threads) ? input.threads : [],
        suppressed: Array.isArray(input?.suppressed) ? input.suppressed : []
      }
    : { ...DEFAULT_SIM_BUSINESS, classification: '', threads: [], suppressed: [] };

  if (scenarioId === 'missing_email') {
    return { ...base, email: '' };
  }
  if (scenarioId === 'suppressed_lead') {
    return {
      ...base,
      email: base.email || DEFAULT_SIM_BUSINESS.email,
      classification: 'declined',
      suppressed: [base.email || DEFAULT_SIM_BUSINESS.email],
      threads: [{ id: 'sim-prior-thread', subject: 'Previous outreach', time: Date.now() - 86_400_000 }]
    };
  }
  return base;
}

function createSandboxRepository({ run, tasks, clock }) {
  const taskRows = structuredClone(tasks);
  const messages = [];
  const activity = [];
  const evidence = [];
  let currentRun = structuredClone(run);
  let draft = null;
  let audit = null;
  let dossier = null;
  let opportunities = [];

  return {
    getSnapshot() {
      return {
        run: structuredClone(currentRun),
        tasks: structuredClone(taskRows),
        messages: structuredClone(messages),
        activity: structuredClone(activity),
        evidence: structuredClone(evidence),
        draft: draft ? structuredClone(draft) : null,
        audit: audit ? structuredClone(audit) : null,
        dossier: dossier ? structuredClone(dossier) : null,
        opportunities: structuredClone(opportunities)
      };
    },
    async getRun() {
      return currentRun;
    },
    async listTasks() {
      return taskRows;
    },
    async listMessages() {
      return messages;
    },
    async updateRun(_id, patch) {
      currentRun = { ...currentRun, ...patch };
      return currentRun;
    },
    async updateTask(id, patch) {
      const idx = taskRows.findIndex(item => item.id === id);
      if (idx >= 0) taskRows[idx] = { ...taskRows[idx], ...patch };
      return taskRows[idx] || null;
    },
    async claimTask(id, lease) {
      const task = taskRows.find(item => item.id === id);
      const nowMs = clock();
      const canClaim = task && (
        ['pending', 'retrying'].includes(task.status) ||
        (task.status === 'running' && task.lease_until && Date.parse(task.lease_until) <= nowMs)
      );
      if (!canClaim) return null;
      task.status = 'running';
      task.attempts = Number(task.attempts || 0) + 1;
      task.lease_until = lease.leaseUntil;
      task.updated_at = lease.now;
      return task;
    },
    async appendMessage(_runId, message) {
      messages.push({ ...message, id: randomUUID() });
      return message;
    },
    async appendActivity(_runId, event) {
      activity.push({ ...event, id: randomUUID(), event_type: event.type || 'note' });
      return event;
    },
    async saveEvidence(_runId, _key, rows) {
      evidence.push(...rows);
      return rows;
    },
    async saveAudit(_runId, _key, value) {
      audit = value;
      return value;
    },
    async saveDossier(_runId, _key, value) {
      dossier = value;
      return value;
    },
    async saveOpportunities(_runId, _key, value) {
      opportunities = value;
      return value;
    },
    async saveDraft(_runId, _key, value) {
      draft = value;
      return value;
    }
  };
}

function buildSandboxHandlers({ scenario, business, researchJob, clock, counters }) {
  const realQa = createEvidenceQaAgent();
  const baseUrl = business.website.replace(/\/+$/, '');
  const researchSources = [
    { kind: 'website', url: baseUrl, title: `${business.name} — Homepage` },
    { kind: 'website', url: `${baseUrl}/services`, title: `${business.name} — Services` },
    { kind: 'web', url: `https://directory.example/${encodeURIComponent(business.name.toLowerCase().replace(/\s+/g, '-'))}`, title: 'Local Business Directory Profile' }
  ];

  return {
    business_research: async ({ checkpoint }) => {
      researchJob.stage = 'researching';
      if (scenario.id === 'checkpoint_resume' && !checkpoint?.resumedOnce) {
        researchJob.evidencePasses = 1;
        return {
          __checkpoint: true,
          message: 'Saved pass 1 research evidence; pausing before pass 2.',
          checkpoint: { resumedOnce: true, pagesCrawled: 3 },
          availableAt: new Date(clock() + 2_000).toISOString()
        };
      }
      researchJob.evidencePasses = checkpoint?.resumedOnce ? 2 : 1;
      researchJob.sourcesCount = researchSources.length;
      researchJob.stage = business.email ? 'ready' : 'review';
      researchJob.updatedAt = new Date(clock()).toISOString();
      return {
        summary: `Verified ${researchSources.length} public sources for ${business.name} (${business.industry}).`,
        fingerprint: researchJob.fingerprint,
        resumedFromCheckpoint: Boolean(checkpoint?.resumedOnce),
        sources: researchSources,
        findings: [
          `${business.name} highlights ${business.industry.toLowerCase()} services in ${business.city}.`,
          'Primary homepage conversion path lacks an instant booking confirmation.'
        ]
      };
    },
    website_audit: async () => ({
      summary: 'Inspected homepage structure, mobile viewport, and contact funnel.',
      sources: [{ kind: 'website', url: baseUrl, title: 'Homepage DOM Audit' }],
      auditReport: {
        overallScore: 68,
        findings: ['Missing schema.org LocalBusiness markup', 'Contact form below the fold on mobile']
      }
    }),
    marketing_intelligence: async () => ({
      summary: 'Evaluated observable search visibility and conversion signals.',
      gaps: ['No clear landing page CTA above the fold', 'No automated follow-up offer detected']
    }),
    competitor_intelligence: async () => {
      counters.competitorCalls += 1;
      if (scenario.id === 'transient_retry' && counters.competitorCalls === 1) {
        throw new Error('429 Too Many Requests: Simulated transient quota limit.');
      }
      return {
        summary: 'Compared 2 local peers with faster quote-request flows.',
        sources: [{ kind: 'web', url: 'https://competitor-peer.example', title: 'Local Peer Benchmark' }],
        competitors: [
          { name: `${business.city} Premier ${business.industry}`, note: 'Offers instant online scheduling.' }
        ]
      };
    },
    business_strategy: async ({ context }) => ({
      summary: `Synthesized ${context.results.business_research?.findings?.length || 0} findings into ranked outreach opportunities.`,
      opportunities: [
        {
          title: 'Mobile conversion lift',
          problem: 'Key booking action sits below the fold on mobile.',
          solution: 'Add a clear sticky CTA and streamlined inquiry form.'
        }
      ]
    }),
    outreach: async ({ context }) => {
      const targetEmail = business.email || '';
      const validSourceId = 0;
      const citedSourceId = scenario.id === 'invalid_citation' ? 999 : validSourceId;
      const subject = `Quick conversion idea for ${business.name}`;
      const body = [
        `Hi ${business.name} team,`,
        '',
        `While reviewing your website (${baseUrl}), I noticed the main booking action sits below the fold on mobile.`,
        'I put together a short 2-step improvement outline that typically lifts inquiries without a full redesign.',
        '',
        'Happy to send it over if helpful.'
      ].join('\n');
      return {
        summary: targetEmail
          ? `Prepared personalized first-touch draft for ${targetEmail}.`
          : 'Prepared draft without a verified recipient; requires review.',
        recipientVerification: targetEmail ? { verified: true, email: targetEmail, sourceUrl: baseUrl } : null,
        draft: {
          id: `sim-draft-${randomUUID().slice(0, 8)}`,
          to: targetEmail,
          subject,
          body,
          claims: [
            {
              text: `${business.name} highlights ${business.industry.toLowerCase()} services in ${business.city}.`,
              sourceIds: [citedSourceId]
            }
          ],
          researchFingerprint: context.results.business_research?.fingerprint || researchJob.fingerprint
        }
      };
    },
    quality_assurance: realQa
  };
}

export async function runPipelineSimulation({
  scenarioId = 'happy_path',
  business: rawBusiness = {},
  autoSendAfterQa = true,
  gmailConnected = true,
  userId = 'sim-user'
} = {}) {
  const startedWallMs = Date.now();
  const scenario = SIMULATION_SCENARIOS.find(item => item.id === scenarioId) || SIMULATION_SCENARIOS[0];
  let clockMs = Date.now();
  const clock = () => clockMs;

  const business = normalizeSimBusiness(rawBusiness, scenario.id);
  const fingerprint = fingerprintFor(business);
  const researchJob = {
    fingerprint,
    businessKey: String(business.website || business.name).trim().toLowerCase(),
    stage: 'queued',
    researchMode: 'deep',
    evidencePasses: 0,
    sourcesCount: 0,
    createdAt: new Date(clock()).toISOString(),
    updatedAt: new Date(clock()).toISOString()
  };

  const timeline = [];
  const pushEvent = (phase, status, detail, meta = {}) => {
    timeline.push({
      index: timeline.length + 1,
      phase,
      status,
      detail,
      timestamp: new Date(clock()).toISOString(),
      ...meta
    });
  };

  // Stage 1: Discovery Intake
  pushEvent('discovery_intake', 'ok', `Normalized discovered business "${business.name}" and computed fingerprint ${fingerprint}.`, {
    hasEmail: Boolean(business.email),
    classification: business.classification || 'new'
  });

  // Stage 2: Research Queue Inspection
  pushEvent('research_queue', 'ok', `Enqueued sandbox research job at stage "queued" (fingerprint ${fingerprint}).`, {
    stage: researchJob.stage
  });

  // Stage 3: Plan 7-step Agent DAG
  const { run, tasks } = planBusinessInvestigation({
    userId,
    business,
    now: new Date(clock()).toISOString(),
    maxAttempts: 3
  });
  pushEvent('agent_plan', 'ok', `Planned ${tasks.length} dependency-ordered tasks for run ${run.id.slice(0, 8)}.`, {
    taskCount: tasks.length
  });

  // Stage 4: Execute Real Orchestrator Against In-Memory Sandbox Repository
  const repo = createSandboxRepository({ run, tasks, clock });
  const counters = { competitorCalls: 0 };
  const registry = createSpecialistRegistry(buildSandboxHandlers({ scenario, business, researchJob, clock, counters }));

  const transitions = [];
  let guard = 0;
  let checkpointResumes = 0;
  let retryEvents = 0;
  let terminalOutcome = 'running';

  while (guard < 25) {
    guard += 1;
    const result = await advanceAgentRun({ runId: run.id, repository: repo, registry, clock });
    const stepKey = result.task?.task_key || null;

    if (stepKey) {
      const taskRow = (await repo.listTasks(run.id)).find(item => item.task_key === stepKey);
      transitions.push({
        step: stepKey,
        label: AGENT_REGISTRY[stepKey]?.label || stepKey,
        outcome: result.outcome,
        status: taskRow?.status || result.outcome,
        attempts: taskRow?.attempts || 0,
        error: taskRow?.last_error || ''
      });
      pushEvent('orchestrator', result.outcome === 'retrying' ? 'warn' : result.outcome === 'failed' ? 'error' : 'ok',
        `${AGENT_REGISTRY[stepKey]?.label || stepKey} → ${result.outcome} (attempt ${taskRow?.attempts || 1}).`,
        { taskKey: stepKey, outcome: result.outcome }
      );
    }

    if (result.outcome === 'checkpointed') {
      checkpointResumes += 1;
      // Advance synthetic clock past checkpoint available_at so next tick resumes immediately
      const dueTask = (await repo.listTasks(run.id)).find(item => item.id === result.task?.id);
      const dueAt = Date.parse(dueTask?.available_at || '');
      if (Number.isFinite(dueAt) && dueAt > clockMs) clockMs = dueAt;
      continue;
    }

    if (result.outcome === 'retrying') {
      retryEvents += 1;
      const retryTask = (await repo.listTasks(run.id)).find(item => item.id === result.task?.id);
      const dueAt = Date.parse(retryTask?.available_at || '');
      if (Number.isFinite(dueAt) && dueAt > clockMs) clockMs = dueAt;
      continue;
    }

    if (result.outcome === 'completed') {
      clockMs += 250;
      if (['complete', 'failed', 'cancelled'].includes(result.run.status)) {
        terminalOutcome = result.run.status;
        break;
      }
      continue;
    }

    if (['complete', 'failed', 'cancelled'].includes(result.outcome)) {
      terminalOutcome = result.outcome;
      break;
    }
    break;
  }

  const snapshot = repo.getSnapshot();
  const researchTask = snapshot.tasks.find(item => item.task_key === 'business_research');
  const outreachTask = snapshot.tasks.find(item => item.task_key === 'outreach');
  const qaTask = snapshot.tasks.find(item => item.task_key === 'quality_assurance');
  const qaOutput = qaTask?.output || {};
  const draft = outreachTask?.output?.draft || null;

  pushEvent('research_queue', researchJob.stage === 'ready' ? 'ok' : 'warn',
    `Research queue stage moved to "${researchJob.stage}" (${researchJob.evidencePasses} pass${researchJob.evidencePasses === 1 ? '' : 'es'}, ${researchJob.sourcesCount} sources).`,
    { stage: researchJob.stage }
  );

  // Stage 5: Save draft in sandbox + evaluate real pre-dispatch safety gates
  const recipient = String(draft?.to || '').trim().toLowerCase();
  const subject = String(draft?.subject || '').trim();
  const body = String(draft?.body || '').trim();
  const researchFingerprint = String(researchTask?.output?.fingerprint || '');

  if (draft && EMAIL_RE.test(recipient)) {
    await repo.saveDraft(run.id, run.business_key, {
      id: run.id,
      to: recipient,
      subject,
      body,
      claims: draft.claims || [],
      status: 'draft',
      researchFingerprint
    });
  }

  const alreadyContacted = Boolean(
    (Array.isArray(business.threads) && business.threads.length > 0) ||
    ['unsubscribe', 'declined', 'bounced'].includes(business.classification) ||
    (Array.isArray(business.suppressed) && business.suppressed.some(addr => String(addr).trim().toLowerCase() === recipient))
  );

  const gateChecks = [
    {
      id: 'run_complete',
      label: 'Agent pipeline completed (7/7)',
      passed: snapshot.run.status === 'complete' && snapshot.tasks.every(item => item.status === 'complete'),
      detail: `${snapshot.tasks.filter(item => item.status === 'complete').length}/${snapshot.tasks.length} steps complete · run status "${snapshot.run.status}".`
    },
    {
      id: 'qa_passed',
      label: 'Quality Assurance passed',
      passed: qaOutput.status === 'passed',
      detail: qaOutput.summary || `QA status: ${qaOutput.status || 'missing'}.`
    },
    {
      id: 'recipient_valid',
      label: 'Recipient email valid',
      passed: EMAIL_RE.test(recipient),
      detail: EMAIL_RE.test(recipient) ? recipient : 'No valid recipient address on draft.'
    },
    {
      id: 'research_linked',
      label: 'Research Queue fingerprint linked',
      passed: Boolean(researchFingerprint && researchFingerprint === researchJob.fingerprint),
      detail: researchFingerprint ? `Linked to ${researchFingerprint}` : 'Missing research job fingerprint.'
    },
    {
      id: 'not_suppressed',
      label: 'Lead not contacted or suppressed',
      passed: !alreadyContacted,
      detail: alreadyContacted ? `Blocked: classification="${business.classification || 'active'}", prior threads=${business.threads?.length || 0}.` : 'Eligible for first-touch outreach.'
    },
    {
      id: 'content_complete',
      label: 'Draft subject & body complete',
      passed: Boolean(subject && body),
      detail: subject && body ? `${subject.length}-char subject, ${body.length}-char body.` : 'Missing subject or body.'
    },
    {
      id: 'dispatch_enabled',
      label: 'Auto-send & Gmail sender ready',
      passed: Boolean(autoSendAfterQa && gmailConnected),
      detail: !autoSendAfterQa
        ? 'Auto-send toggle is off (would hold for manual approval).'
        : !gmailConnected
          ? 'Gmail is not connected in this tab (would hold for manual send).'
          : 'Auto-send on & Gmail sender ready (dry-run).'
    }
  ];

  const blockingGate = gateChecks.find(item => !item.passed) || null;
  let dispatchStatus = 'dispatched';
  let dispatchSummary = '';
  let dispatchPayload = null;

  if (blockingGate) {
    dispatchStatus = 'blocked';
    dispatchSummary = `Dispatch held by "${blockingGate.label}": ${blockingGate.detail}`;
    pushEvent('outreach_dispatch', 'warn', dispatchSummary, { blockedBy: blockingGate.id });
  } else {
    researchJob.stage = 'sent';
    researchJob.updatedAt = new Date(clock()).toISOString();
    dispatchPayload = {
      dryRun: true,
      requestId: `agent-${run.id}`,
      threadId: `sim-thread-${run.id.slice(0, 8)}`,
      to: recipient,
      subject,
      researchFingerprint,
      dispatchedAt: new Date(clock()).toISOString()
    };
    dispatchSummary = `Dry-run Gmail dispatch confirmed for ${recipient} (requestId: ${dispatchPayload.requestId}). Research job marked "sent".`;
    pushEvent('outreach_dispatch', 'ok', dispatchSummary, { requestId: dispatchPayload.requestId });
  }

  // Stage 6: Assertions against expected scenario behavior
  const expectedDispatchWhenEnabled = scenario.expectedDispatch === 'dispatched' && (!autoSendAfterQa || !gmailConnected)
    ? 'blocked'
    : scenario.expectedDispatch;

  const assertions = [
    {
      id: 'assert_run_status',
      label: `Run reaches "${scenario.expectedRunStatus}" (no stuck running state)`,
      passed: snapshot.run.status === scenario.expectedRunStatus && terminalOutcome === scenario.expectedRunStatus,
      detail: `Actual run status: ${snapshot.run.status} (${snapshot.run.progress?.completed || 0}/${snapshot.run.progress?.total || 0}).`
    },
    {
      id: 'assert_qa_status',
      label: `QA verdict equals "${scenario.expectedQaStatus}"`,
      passed: qaOutput.status === scenario.expectedQaStatus,
      detail: `Actual QA status: ${qaOutput.status || 'missing'}${qaOutput.problems?.length ? ` (${qaOutput.problems.join(' ')})` : ''}.`
    },
    {
      id: 'assert_dispatch_outcome',
      label: `Outreach dispatch equals "${expectedDispatchWhenEnabled}"`,
      passed: dispatchStatus === expectedDispatchWhenEnabled,
      detail: `Actual dispatch: ${dispatchStatus}. ${dispatchSummary}`
    }
  ];

  if (scenario.id === 'checkpoint_resume') {
    assertions.push({
      id: 'assert_checkpoint_resumed',
      label: 'Checkpoint paused and resumed cleanly',
      passed: checkpointResumes >= 1 && researchJob.evidencePasses === 2,
      detail: `Observed ${checkpointResumes} checkpoint pause(s) and ${researchJob.evidencePasses} research pass(es).`
    });
  }
  if (scenario.id === 'transient_retry') {
    assertions.push({
      id: 'assert_retry_recovered',
      label: 'Transient failure retried and recovered',
      passed: retryEvents >= 1 && counters.competitorCalls === 2,
      detail: `Observed ${retryEvents} retry event(s) across ${counters.competitorCalls} competitor_intelligence call(s).`
    });
  }

  const passed = assertions.every(item => item.passed);
  const durationMs = Math.max(1, Date.now() - startedWallMs);

  return {
    id: run.id,
    scenario: {
      id: scenario.id,
      label: scenario.label,
      description: scenario.description
    },
    sandbox: true,
    passed,
    durationMs,
    business: {
      name: business.name,
      website: business.website,
      city: business.city,
      industry: business.industry,
      email: business.email || '—'
    },
    researchJob,
    runStatus: snapshot.run.status,
    progress: snapshot.run.progress,
    qaStatus: qaOutput.status || 'missing',
    qaProblems: qaOutput.problems || [],
    dispatchStatus,
    dispatchSummary,
    dispatchPayload,
    checkpointResumes,
    retryEvents,
    gateChecks,
    assertions,
    transitions,
    timeline,
    draftPreview: draft ? { to: recipient, subject, body, claimsCount: (draft.claims || []).length } : null,
    ranAt: new Date().toISOString()
  };
}

export async function runAllPipelineSimulations(options = {}) {
  const results = [];
  for (const scenario of SIMULATION_SCENARIOS) {
    results.push(await runPipelineSimulation({ ...options, scenarioId: scenario.id }));
  }
  const passedCount = results.filter(item => item.passed).length;
  return {
    sandbox: true,
    total: results.length,
    passedCount,
    failedCount: results.length - passedCount,
    allPassed: passedCount === results.length,
    durationMs: results.reduce((sum, item) => sum + item.durationMs, 0),
    results,
    ranAt: new Date().toISOString()
  };
}
