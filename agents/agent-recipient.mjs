function websiteHost(value) {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
      ? url.hostname.toLowerCase().replace(/^www\./, '') : '';
  } catch {
    return '';
  }
}

export function isVerifiedAgentRecipient(verification, address) {
  return verification?.verified === true && Boolean(verification.sourceUrl) &&
    Boolean(address) && verification.email === String(address).trim().toLowerCase();
}

export async function verifyAgentRecipient({ website, contacts = [], verifyMx }) {
  const host = websiteHost(website);
  const held = { verified: false, email: '', sourceUrl: '', reason: 'A recipient published on the business website with working mail DNS is required.' };
  if (!host) return held;
  const seen = new Set();
  const withinBusiness = name => name === host || name.endsWith('.' + host);
  for (const candidate of contacts) {
    const email = String(candidate?.email || '').trim().toLowerCase();
    const sourceUrl = String(candidate?.url || '');
    const domain = email.split('@')[1] || '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || /^(?:no[._-]?reply|do[._-]?not[._-]?reply)@/.test(email) || seen.has(domain) ||
        !withinBusiness(websiteHost(sourceUrl)) || !withinBusiness(domain)) continue;
    seen.add(domain);
    const mx = await verifyMx(email).catch(() => null);
    if (mx?.mxValid && mx.mxHost && mx.mxHost !== '.') {
      return { verified: true, email, sourceUrl, reason: '' };
    }
    // Only one DNS check per domain is useful. Bound discovery when several subdomains appear.
    if (seen.size >= 3) break;
  }
  return held;
}
