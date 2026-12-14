import { randomUUID } from 'node:crypto';

export const AGENT_TASK_DEFINITIONS = Object.freeze([
  { key: 'business_research', agent: 'business_research', dependencies: [] },
  { key: 'website_audit', agent: 'website_audit', dependencies: [] },
  { key: 'marketing_intelligence', agent: 'marketing_intelligence', dependencies: ['website_audit'] },
  { key: 'competitor_intelligence', agent: 'competitor_intelligence', dependencies: ['business_research'] },
  { key: 'business_strategy', agent: 'business_strategy', dependencies: ['business_research', 'website_audit', 'marketing_intelligence', 'competitor_intelligence'] },
  { key: 'outreach', agent: 'outreach', dependencies: ['business_strategy'] },
  { key: 'quality_assurance', agent: 'quality_assurance', dependencies: ['outreach', 'business_research', 'website_audit'] }
]);

export function planBusinessInvestigation({ runId = randomUUID(), userId, business, now = new Date().toISOString(), maxAttempts = 3 }) {
  if (!userId) throw new TypeError('A workspace owner is required to plan an investigation.');
  if (!business || typeof business !== 'object' || !String(business.name || business.website || '').trim()) {
    throw new TypeError('A business name or website is required to plan an investigation.');
  }
  const tasks = AGENT_TASK_DEFINITIONS.map((definition, index) => ({
    id: randomUUID(),
    run_id: runId,
    user_id: userId,
    task_key: definition.key,
    agent_key: definition.agent,
    dependencies: definition.dependencies,
    sequence: index,
    status: 'pending',
    attempts: 0,
    max_attempts: Math.max(1, Math.min(8, Math.round(Number(maxAttempts) || 3))),
    input: {},
    output: null,
    checkpoint: null,
    available_at: now,
    lease_until: null,
    last_error: null,
    created_at: now,
    updated_at: now
  }));
  const run = {
    id: runId,
    user_id: userId,
    business_key: String(business.website || business.name).trim().toLowerCase().slice(0, 512),
    business,
    status: 'queued',
    cancellation_requested: false,
    progress: { total: tasks.length, completed: 0, failed: 0 },
    created_at: now,
    updated_at: now,
    completed_at: null
  };
  return { run, tasks };
}
