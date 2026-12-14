import { AGENT_REGISTRY } from './agent-registry.mjs';

function requireAdapter(handlers, key) {
  const handler = handlers[key];
  if (typeof handler !== 'function') throw new Error(`Agent handler is not configured: ${key}.`);
  return handler;
}

export function createSpecialistRegistry(handlers = {}) {
  return Object.fromEntries(Object.keys(AGENT_REGISTRY).map(key => [key, requireAdapter(handlers, key)]));
}

export function createEvidenceQaAgent() {
  return async ({ context }) => {
    const evidence = [
      ...(context.results.business_research?.sources || []),
      ...(context.results.website_audit?.sources || []),
      ...(context.results.competitor_intelligence?.sources || [])
    ];
    const findings = context.results.business_research?.findings || [];
    const draft = context.results.outreach?.draft || null;
    const sourceIds = new Set(evidence.map((_, index) => index));
    const invalidCitations = (draft?.claims || []).filter(claim => !(claim.sourceIds || []).some(id => sourceIds.has(id)));
    const recipientValid = Boolean(draft?.to && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.to));
    const problems = [];
    if (!evidence.length) problems.push('No source evidence was stored.');
    if (!findings.length) problems.push('No evidence-linked findings were produced.');
    if (draft && !(draft.claims || []).length) problems.push('The draft contains no individually referenced business claims.');
    if (invalidCitations.length) problems.push('The draft contains a claim without a valid source reference.');
    if (draft && !recipientValid) problems.push('The draft has no valid recipient address.');
    return {
      summary: problems.length ? 'Quality checks found items for human review.' : 'Evidence and outreach draft passed structural quality checks.',
      status: problems.length ? 'needs_review' : 'passed',
      findingsCount: findings.length,
      sourceCount: evidence.length,
      recipientValid,
      invalidCitationCount: invalidCitations.length,
      problems
    };
  };
}
