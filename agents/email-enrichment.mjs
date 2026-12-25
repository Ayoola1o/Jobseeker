const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function mergePythonEmailResearch(enrichment = {}, research = {}) {
  if (!enrichment || typeof enrichment !== 'object' || !research || typeof research !== 'object') return enrichment;
  const candidates = (Array.isArray(research.candidateContacts) ? research.candidateContacts : [])
    .filter(item => item && typeof item === 'object')
    .map(item => ({
      email: String(item.email || '').trim().toLowerCase(),
      url: String(item.url || '').trim().slice(0, 2000),
      domainMatch: item.domainMatch === true
    }))
    .filter(item => EMAIL_PATTERN.test(item.email) && item.domainMatch)
    .slice(0, 20);
  const allEmails = [...new Set([
    ...(Array.isArray(enrichment.emails) ? enrichment.emails : []),
    ...candidates.map(item => item.email)
  ].map(email => String(email || '').trim().toLowerCase()).filter(email => EMAIL_PATTERN.test(email)))];
  const emailSources = { ...(enrichment.emailSources && typeof enrichment.emailSources === 'object' ? enrichment.emailSources : {}) };
  for (const candidate of candidates) {
    if (candidate.url && !emailSources[candidate.email]) emailSources[candidate.email] = candidate.url;
  }

  return {
    ...enrichment,
    email: String(enrichment.email || '').trim() || candidates[0]?.email || '',
    emails: allEmails,
    emailSources,
    ...(enrichment.aboutSummary || !research.summary ? {} : { aboutSummary: String(research.summary).slice(0, 1500) }),
    emailResearch: {
      provider: 'python-worker',
      researchedAt: new Date().toISOString(),
      summary: String(research.summary || '').slice(0, 1000),
      reason: String(research.reason || '').slice(0, 500),
      candidateContacts: candidates,
      sources: (Array.isArray(research.sources) ? research.sources : []).slice(0, 12).map(source => ({
        url: String(source?.url || '').slice(0, 2000),
        title: String(source?.title || '').slice(0, 240),
        kind: String(source?.kind || '').slice(0, 40)
      })).filter(source => source.url)
    }
  };
}
