export const AGENT_REGISTRY = Object.freeze({
  business_research: { label: 'Business Research', description: 'Collects sourced business background and public evidence.' },
  website_audit: { label: 'Website Audit', description: 'Inspects public website health, structure, conversion paths, and technology.' },
  marketing_intelligence: { label: 'Marketing Intelligence', description: 'Summarizes observable marketing, search, and conversion signals.' },
  competitor_intelligence: { label: 'Competitor Intelligence', description: 'Finds relevant competitors and records attributable public evidence.' },
  business_strategy: { label: 'Business Strategy', description: 'Turns evidence into ranked commercial opportunities and practical solutions.' },
  outreach: { label: 'Outreach', description: 'Prepares an editable, evidence-linked first-touch draft.' },
  quality_assurance: { label: 'Quality Assurance', description: 'Checks source support, recipient validity, and draft safety.' }
});

export function getAgentDefinition(agentKey) {
  return AGENT_REGISTRY[agentKey] || null;
}
