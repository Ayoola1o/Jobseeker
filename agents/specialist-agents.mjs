import { AGENT_REGISTRY } from './agent-registry.mjs';
import { isVerifiedAgentRecipient } from './agent-recipient.mjs';

export async function runAgentAnalysis(model, request, fallback) {
  try {
    const result = await model.generateJson(request);
    if (result && typeof result === 'object' && !Array.isArray(result)) return result;
  } catch {
    // Evidence is already collected. Return a reviewable result if generation failed.
  }
  return { ...fallback, analysisStatus: 'unavailable' };
}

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
    const recipientVerification = context.results.outreach?.recipientVerification;
    const recipientValid = isVerifiedAgentRecipient(recipientVerification, draft?.to);
    const problems = [];
    if (!evidence.length) problems.push('No source evidence was stored.');
    if (!findings.length) problems.push('No evidence-linked findings were produced.');
    if (draft && !(draft.claims || []).length) problems.push('The draft contains no individually referenced business claims.');
    if (invalidCitations.length) problems.push('The draft contains a claim without a valid source reference.');
    if (draft && !recipientValid) problems.push('The draft has no verified recipient address.');
    if (['business_research', 'competitor_intelligence', 'business_strategy', 'outreach'].some(key =>
      context.results[key]?.analysisStatus === 'unavailable')) {
      problems.push('Model analysis was unavailable. Collected evidence needs review.');
    }
    if (!draft) problems.push('No outreach draft is ready to send.');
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
