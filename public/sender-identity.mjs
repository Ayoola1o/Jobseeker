const NAME_PLACEHOLDER_RE = /\[\s*(?:your|my|sender|full)\s+name\s*\]|\[\s*name\s*\]|\{\{\s*(?:your_name|sender_name|name)\s*\}\}/gi;
const COMPANY_PLACEHOLDER_RE = /\[\s*(?:your|my|sender)?\s*(?:company|business|agency|brand|firm)(?:\s+name)?\s*\]|\{\{\s*(?:your_company|company_name|business_name|your_business|company)\s*\}\}/gi;
const SERVICE_PLACEHOLDER_RE = /\[\s*(?:your\s+)?(?:service|offer)(?:\s+offered)?\s*\]|\{\{\s*(?:your_service|service)\s*\}\}/gi;
const SIGN_OFF_RE = /^(?:best(?:\s+regards)?|kind\s+regards|warm(?:est)?\s+regards|regards|thanks(?:\s+(?:a\s+lot|again|so\s+much))?|thank\s+you|sincerely|cheers|talk\s+soon|respectfully)[,!]?\s*$/i;

function cleanPart(value = '', max = 120) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, max);
}

/**
 * Resolve the user's sender identity (name, company/business name, service)
 * from workspace settings and account record.
 */
export function resolveSenderIdentity({ settings = {}, account = {} } = {}) {
  const name = cleanPart(settings?.senderName || account?.name || '', 120);
  const company = cleanPart(
    settings?.senderCompany ||
    settings?.companyName ||
    settings?.businessName ||
    account?.company ||
    account?.businessName ||
    '',
    120
  );
  const service = cleanPart(settings?.senderService || '', 300);
  const signatureLines = [name, company].filter(Boolean);
  return {
    name,
    company,
    service,
    signature: signatureLines.join('\n')
  };
}

/**
 * Replace sender placeholders and ensure sign-off includes the user's name
 * and business/company name when available.
 */
export function applySenderIdentityToText(rawText = '', identity = {}, { appendSignOffCompany = true } = {}) {
  const source = String(rawText ?? '');
  if (!source) return '';
  const name = cleanPart(identity?.name, 120);
  const company = cleanPart(identity?.company, 120);
  const service = cleanPart(identity?.service, 300);

  let text = source;
  text = text.replace(NAME_PLACEHOLDER_RE, name || '');
  if (company) {
    text = text.replace(COMPANY_PLACEHOLDER_RE, company);
  } else {
    text = text.replace(/(?:[ \t]+(?:at|from|with|—|-|\|))?[ \t]*(?:\[\s*(?:your|my|sender)?\s*(?:company|business|agency|brand|firm)(?:\s+name)?\s*\]|\{\{\s*(?:your_company|company_name|business_name|your_business|company)\s*\}\})[ \t]*,?(?=[.,!?\r\n]|$)/gi, '');
    text = text.replace(COMPANY_PLACEHOLDER_RE, '');
  }
  text = text.replace(SERVICE_PLACEHOLDER_RE, service || '');

  text = text.replace(/[ \t]{2,}/g, ' ');
  text = text.replace(/[ \t]+([.,!?])/g, '$1');
  text = text.replace(/[ \t]+(\r?\n)/g, '$1');
  text = text.replace(/\n{3,}/g, '\n\n');

  if (!appendSignOffCompany) return text.trim();

  const lines = text.trimEnd().split(/\r?\n/);
  // Inspect trailing lines for sign-off handling
  const nonEmptyIndexes = [];
  for (let i = lines.length - 1; i >= 0 && nonEmptyIndexes.length < 4; i--) {
    if (lines[i].trim()) nonEmptyIndexes.push(i);
  }

  if (nonEmptyIndexes.length > 0) {
    const lastIdx = nonEmptyIndexes[0];
    const lastLine = lines[lastIdx].trim();
    const prevIdx = nonEmptyIndexes[1];
    const prevLine = prevIdx !== undefined ? lines[prevIdx].trim() : '';

    // Case 1: ends with a bare sign-off like "Best," with no name below it
    if (SIGN_OFF_RE.test(lastLine) && (name || company)) {
      if (name) lines.push(name);
      if (company) lines.push(company);
      return lines.join('\n').trim();
    }

    // Case 2: has sign-off + name (or name already replaced), ensure company appears below if set
    const tailText = nonEmptyIndexes.map(i => lines[i].trim()).join(' ').toLowerCase();
    const companyPresentInTail = company ? tailText.includes(company.toLowerCase()) : true;
    const namePresentAtEnd = name
      ? lastLine.toLowerCase().includes(name.toLowerCase())
      : false;
    const looksLikeSignOffBlock = namePresentAtEnd || (prevLine && SIGN_OFF_RE.test(prevLine));

    if (company && !companyPresentInTail && looksLikeSignOffBlock) {
      lines.push(company);
      return lines.join('\n').trim();
    }
  }

  return text.trim();
}

export function applySenderIdentityToDraft(draft, identity = {}) {
  if (!draft || typeof draft !== 'object') return draft;
  const hasNested = Boolean(draft.outreach_drafts && typeof draft.outreach_drafts === 'object');
  const inner = hasNested ? draft.outreach_drafts : draft;
  const nextInner = {
    ...inner,
    subject: applySenderIdentityToText(inner.subject || '', identity, { appendSignOffCompany: false }).replace(/[\r\n]+/g, ' ').slice(0, 150),
    body: applySenderIdentityToText(inner.body || '', identity, { appendSignOffCompany: true }).slice(0, 6000)
  };
  return hasNested ? { ...draft, outreach_drafts: nextInner } : nextInner;
}
