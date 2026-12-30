import { resolveCanonicalDomain } from './discovery.mjs';

const columns = {
  business_name: 'name', email: 'email', phone_number: 'phone', website: 'website',
  about_business: 'about', industry: 'industry', address: 'address', city: 'city',
  source: 'source', follow_up_date: 'due', status: 'classification',
  open_hours: 'openHours', rating: 'rating',
  facebook: 'facebook', instagram: 'instagram', twitter: 'twitter', linkedin: 'linkedin', youtube: 'youtube',
  tiktok: 'tiktok', platform: 'platform', folder: 'folder', notes: 'notes', search_rank: 'searchRank', rating_info: 'ratingInfo'
};
const aliases = {
  name: 'business_name', business: 'business_name', title: 'business_name',
  phone: 'phone_number', tel: 'phone_number',
  description: 'about_business', about: 'about_business',
  email_address: 'email', emails: 'email',
  category: 'industry', type: 'industry',
  bing_maps_url: 'source', listing_url: 'source', url: 'website',
  follow_up: 'follow_up_date', due: 'follow_up_date', classification: 'status',
  hours: 'open_hours', company: 'business_name', company_name: 'business_name', organization: 'business_name',
  organisation: 'business_name', contact_email: 'email', primary_email: 'email', mobile: 'phone_number',
  telephone: 'phone_number', domain: 'website', company_website: 'website', business_website: 'website',
  location: 'address', lead_status: 'status', lead_source: 'source', linkedin_url: 'linkedin',
  facebook_url: 'facebook', instagram_url: 'instagram', twitter_url: 'twitter', x_url: 'twitter',
  youtube_url: 'youtube', tiktok_url: 'tiktok', lead_notes: 'notes', folder_name: 'folder',
  business_type: 'industry', rank: 'search_rank', search_position: 'search_rank'
};

export const BUSINESS_IMPORT_FIELDS = [
  ['name', 'Business name'], ['email', 'Email'], ['phone', 'Phone'], ['website', 'Website'],
  ['about', 'About / description'], ['industry', 'Industry'], ['address', 'Address'], ['city', 'City'],
  ['source', 'Source URL'], ['due', 'Follow-up date'], ['classification', 'Status'], ['openHours', 'Open hours'],
  ['rating', 'Rating'], ['ratingInfo', 'Rating details'], ['platform', 'Platform'], ['folder', 'Folder'],
  ['notes', 'Notes'], ['searchRank', 'Search rank'], ['facebook', 'Facebook URL'], ['instagram', 'Instagram URL'],
  ['twitter', 'Twitter / X URL'], ['linkedin', 'LinkedIn URL'], ['youtube', 'YouTube URL'], ['tiktok', 'TikTok URL']
];

function normalizeHeader(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}
function headerTarget(value) {
  const key = normalizeHeader(value);
  const canonical = Object.hasOwn(aliases, key) ? aliases[key] : key;
  return Object.hasOwn(columns, canonical) ? columns[canonical] : '';
}

export function inspectBusinessCsv(text) {
  const rows = records(String(text || '').replace(/^\uFEFF/, ''));
  const header = rows.findIndex(row => row.some(value => String(value || '').trim()));
  if (header < 0) throw new Error('This CSV is empty. Add a header row and at least one lead.');
  const headers = rows[header].map((value, index) => String(value || '').trim() || `Column ${index + 1}`);
  const mappings = headers.map(headerTarget);
  const seen = new Set();
  for (let i = 0; i < mappings.length; i++) {
    if (mappings[i] && seen.has(mappings[i])) mappings[i] = '';
    else if (mappings[i]) seen.add(mappings[i]);
  }
  const dataRows = rows.slice(header + 1).filter(row => row.some(Boolean));
  return { headers, mappings, sampleRows: dataRows.slice(0, 3), rowCount: dataRows.length };
}

const emailRegex = /^[^\s@,<>]+@[^\s@,<>]+\.[^\s@,<>]+$/;
const validStatuses = new Set(['interested', 'declined', 'away', 'unsubscribe', 'bounced']);

function cleanScraperValue(value = '') {
  const trimmed = value.trim();
  if (/^\*{2,}.*\*{2,}$/.test(trimmed)) return '';
  return trimmed;
}

function extractEmail(raw = '') {
  const cleaned = cleanScraperValue(raw);
  if (!cleaned) return '';
  const candidates = cleaned.split(/[,;\s]+/).map(part => part.trim()).filter(Boolean);
  return candidates.find(candidate => emailRegex.test(candidate)) || candidates[0] || '';
}

function records(text) {
  const rows = [];
  let row = [];
  let field = '';
  let state = 'start';
  const finishField = () => {
    row.push(field.trim());
    field = '';
    state = 'start';
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (state === 'quoted') {
      if (character === '"' && text[index + 1] === '"') { field += '"'; index++; }
      else if (character === '"') state = 'closed';
      else field += character;
    } else if (character === ',') {
      finishField();
    } else if (character === '\n' || character === '\r') {
      finishField();
      rows.push(row);
      row = [];
      if (character === '\r' && text[index + 1] === '\n') index++;
    } else if (character === '"' && state === 'start') {
      state = 'quoted';
    } else {
      if (character === '"' || (state === 'closed' && !/\s/.test(character))) {
        throw new Error('Check the quotes in CSV row ' + (rows.length + 1) + '.');
      }
      field += character;
      if (state !== 'closed' && field.trim()) state = 'plain';
    }
  }
  if (state === 'quoted') throw new Error('An unfinished quote appears in CSV row ' + (rows.length + 1) + '.');
  if (row.length || field || state !== 'start') {
    finishField();
    rows.push(row);
  }
  return rows;
}

export function readBusinessCsv(text, suppliedMappings = null) {
  const rows = records(text.replace(/^\uFEFF/, ''));
  const header = rows.findIndex(row => row.some(Boolean));
  if (header < 0) throw new Error('This CSV is empty. Add a header row and at least one lead.');
  const fields = suppliedMappings || rows[header].map(headerTarget);
  if (!fields.includes('name')) throw new Error('Map one CSV column to Business name before importing.');
  const known = fields.filter(Boolean);
  if (new Set(known).size !== known.length) throw new Error('Remove repeated column headers.');
  const businesses = [];
  const errors = [];
  for (let index = header + 1; index < rows.length; index++) {
    const row = rows[index];
    if (!row.some(Boolean)) continue;
    const item = {
      name: '', email: '', phone: '', website: '', about: '', industry: '', address: '', city: '',
      source: '', due: '', classification: '', openHours: '', rating: '', ratingInfo: '', platform: '', folder: '',
      notes: '', searchRank: null, facebook: '', instagram: '', twitter: '', linkedin: '', youtube: '', tiktok: ''
    };
    fields.forEach((field, column) => {
      if (field) item[field] = cleanScraperValue(row[column] || '');
    });
    if (/^upgrade to pro plan/i.test(item.name)) continue;
    item.email = extractEmail(item.email);
    if (!item.about && (item.rating || item.openHours)) {
      item.about = [item.rating ? `★ ${item.rating}` : '', item.openHours].filter(Boolean).join(' · ');
    }
    if (item.classification) {
      const normalizedStatus = item.classification.toLowerCase().trim();
      item.classification = validStatuses.has(normalizedStatus) ? normalizedStatus : '';
    }
    let issue;
    if (row.length > fields.length) issue = 'extra fields. Put text containing commas inside double quotes.';
    else if (!item.name) issue = 'missing business name.';
    else if (item.email && !emailRegex.test(item.email)) issue = 'invalid email address.';
    if (item.searchRank !== null && item.searchRank !== '') {
      const rank = Number(String(item.searchRank).replace(/,/g, ''));
      if (!Number.isFinite(rank) || rank < 0) issue ||= 'invalid search rank.';
      else item.searchRank = rank;
    } else item.searchRank = null;
    for (const urlField of ['website', 'source', 'facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok']) {
      if (!issue && item[urlField]) {
        try {
          const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(item[urlField]) ? item[urlField] : 'https://' + item[urlField]);
          if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.') || url.username || url.password) throw new Error();
          item[urlField] = url.href;
        } catch {
          if (urlField === 'website') issue = 'invalid website.';
          else item[urlField] = '';
        }
      }
    }
    if (issue) errors.push('Row ' + (index + 1) + ': ' + issue);
    else businesses.push(item);
  }
  return { businesses, errors };
}

function escapeCsvField(value = '') {
  const text = String(value ?? '');
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

export function writeBusinessCsv(leads) {
  const headers = ['email', 'business_name', 'phone_number', 'website', 'about_business', 'industry', 'address', 'city',
    'status', 'follow_up_date', 'source', 'open_hours', 'rating', 'rating_info', 'platform', 'folder', 'notes', 'search_rank',
    'facebook', 'instagram', 'twitter', 'linkedin', 'youtube', 'tiktok'];
  const lines = [headers.join(',')];
  for (const lead of leads) {
    lines.push([
      lead.email || '',
      lead.name || '',
      lead.phone || '',
      lead.website || '',
      lead.about || '',
      lead.industry || '',
      lead.address || '',
      lead.city || '',
      lead.classification || '',
      lead.due || '',
      lead.source || '',
      lead.openHours || '',
      lead.rating || '',
      lead.ratingInfo || '',
      lead.platform || '',
      lead.folder || '',
      lead.notes || '',
      lead.searchRank ?? '',
      lead.facebook || '',
      lead.instagram || '',
      lead.twitter || '',
      lead.linkedin || '',
      lead.youtube || '',
      lead.tiktok || ''
    ].map(escapeCsvField).join(','));
  }
  return lines.join('\r\n');
}

function escapeSafeExportField(value = '') {
  let text = String(value ?? '');
  if (/^[=\t\r]/.test(text) || (/^[+\-@]/.test(text) && !/^[+]\d[\d\s().-]{5,}$/.test(text) && !emailRegex.test(text))) {
    text = "'" + text;
  }
  return escapeCsvField(text);
}

function normalizeCandidateEmail(raw = '') {
  const cleaned = cleanScraperValue(String(raw || '')).toLowerCase();
  if (!cleaned) return '';
  if (emailRegex.test(cleaned)) return cleaned;
  const match = cleaned.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return match && emailRegex.test(match[0]) ? match[0].toLowerCase() : '';
}

export function getVerifiedEmailsForExport(item = {}) {
  const seen = new Set();
  const ordered = [];
  const verifiedSet = new Set();
  const mxVerifiedSet = new Set();
  const sourceMap = item?.emailSources && typeof item.emailSources === 'object' ? item.emailSources : {};
  const itemRoot = resolveCanonicalDomain(item?.website || item?.source || '')?.rootDomain || '';

  const record = (rawEmail, { verified = false, mxVerified = false } = {}) => {
    const email = normalizeCandidateEmail(rawEmail);
    if (!email) return;
    if (verified) verifiedSet.add(email);
    if (mxVerified) mxVerifiedSet.add(email);
    if (!seen.has(email)) {
      seen.add(email);
      ordered.push(email);
    }
  };

  if (Array.isArray(item?.candidateContacts)) {
    for (const c of item.candidateContacts) {
      const hasMx = Boolean(c?.mxValid || c?.mxVerified || c?.status === 'verified' || c?.verificationStatus === 'verified');
      const domainMatch = Boolean(c?.domainMatch);
      record(c?.email, { verified: hasMx || domainMatch, mxVerified: hasMx });
    }
  }

  const itemVerified = Boolean(
    item?.emailVerified
    || item?.emailVerificationStatus === 'verified'
    || item?.emailVerificationStatus === 'mx_verified'
    || item?.verificationStatus === 'verified'
    || item?.verificationStatus === 'confirmed'
  );

  for (const [k] of Object.entries(sourceMap)) {
    const em = normalizeCandidateEmail(k);
    if (!em) continue;
    const emailHost = em.split('@')[1] || '';
    const sameDomain = Boolean(itemRoot && (emailHost === itemRoot || emailHost.endsWith('.' + itemRoot)));
    record(em, { verified: itemVerified || sameDomain, mxVerified: Boolean(item?.emailMxVerified) });
  }

  if (Array.isArray(item?.emails)) {
    for (const raw of item.emails) {
      const em = normalizeCandidateEmail(raw);
      if (!em) continue;
      const emailHost = em.split('@')[1] || '';
      const sameDomain = Boolean(itemRoot && (emailHost === itemRoot || emailHost.endsWith('.' + itemRoot)));
      record(em, { verified: itemVerified || sameDomain, mxVerified: Boolean(item?.emailMxVerified) });
    }
  }

  if (item?.email) {
    const em = normalizeCandidateEmail(item.email);
    if (em) {
      const emailHost = em.split('@')[1] || '';
      const sameDomain = Boolean(itemRoot && (emailHost === itemRoot || emailHost.endsWith('.' + itemRoot)));
      record(em, { verified: itemVerified || sameDomain, mxVerified: Boolean(item?.emailMxVerified) });
    }
  }

  // Prefer MX-verified first, then domain/source-verified, then discovered.
  ordered.sort((a, b) => {
    const rank = e => (mxVerifiedSet.has(e) ? 3 : verifiedSet.has(e) ? 2 : 1);
    return rank(b) - rank(a);
  });

  const primaryEmail = ordered[0] || '';
  const emailVerificationStatus = !primaryEmail
    ? 'missing'
    : mxVerifiedSet.has(primaryEmail)
      ? 'mx_verified'
      : verifiedSet.has(primaryEmail)
        ? 'verified'
        : 'discovered';

  return {
    primaryEmail,
    allEmails: ordered,
    verifiedEmails: ordered.filter(e => verifiedSet.has(e) || mxVerifiedSet.has(e)),
    emailVerificationStatus,
    isVerified: emailVerificationStatus === 'verified' || emailVerificationStatus === 'mx_verified'
  };
}

export function writeDiscoveredBusinessCsv(items = [], opts = {}) {
  const {
    onlyVerifiedEmails = false,
    onlyWithEmail = false,
    dedupeByCanonicalDomain = false
  } = opts;

  const headers = [
    'canonical_root_domain',
    'canonical_domain_url',
    'discovered_url',
    'page_relation',
    'standalone_website',
    'business_name',
    'verified_email',
    'email_verification_status',
    'all_emails',
    'phone_number',
    'website',
    'platform',
    'verification_status',
    'industry',
    'location',
    'city',
    'country',
    'source',
    'discovery_provider',
    'search_rank',
    'facebook',
    'instagram',
    'linkedin',
    'twitter'
  ];

  const rows = [];
  const seenKeys = new Set();
  const rootDomainSet = new Set();
  let skippedCount = 0;
  let dedupedCount = 0;
  let verifiedEmailCount = 0;

  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item !== 'object') {
      skippedCount++;
      continue;
    }
    const emailInfo = getVerifiedEmailsForExport(item);
    if (onlyVerifiedEmails && !emailInfo.isVerified) {
      skippedCount++;
      continue;
    }
    if (onlyWithEmail && !emailInfo.primaryEmail) {
      skippedCount++;
      continue;
    }

    const sourceUrl = item.discoveredUrl || item.source || item.website || '';
    const fallbackUrl = item.website || item.source || '';
    const hierarchy = item.websiteHierarchy?.canonicalDomainUrl
      ? item.websiteHierarchy
      : (resolveCanonicalDomain(sourceUrl) || resolveCanonicalDomain(fallbackUrl));

    const canonicalRootDomain = item.rootDomain || hierarchy?.rootDomain || '';
    const canonicalDomainUrl = item.canonicalDomainUrl || item.mainWebpage || hierarchy?.canonicalDomainUrl || hierarchy?.mainWebpage || '';
    const discoveredUrl = item.discoveredUrl || hierarchy?.discoveredUrl || sourceUrl;
    const pageRelation = hierarchy?.label || item.pageRelation || '';
    const standaloneWebsite = item.channelMeta?.resolvedStandaloneWebsite || '';

    if (dedupeByCanonicalDomain) {
      // Preserve distinct tenants/shops on shared platforms (e.g. two Etsy shops or Shopify stores)
      const dedupeKey = hierarchy?.isSharedPlatform
        ? `shared:${hierarchy.identity || discoveredUrl.toLowerCase()}`
        : canonicalRootDomain
          ? `root:${canonicalRootDomain.toLowerCase()}`
          : `name:${String(item.name || '').trim().toLowerCase()}`;
      if (dedupeKey && seenKeys.has(dedupeKey)) {
        dedupedCount++;
        continue;
      }
      if (dedupeKey) seenKeys.add(dedupeKey);
    }

    if (canonicalRootDomain) rootDomainSet.add(canonicalRootDomain.toLowerCase());
    if (emailInfo.isVerified) verifiedEmailCount++;

    const locationText = [item.registeredLocation || item.city || item.state, item.country, item.address]
      .filter(Boolean)
      .join(' · ');

    rows.push([
      canonicalRootDomain,
      canonicalDomainUrl,
      discoveredUrl,
      pageRelation,
      standaloneWebsite,
      item.name || '',
      emailInfo.primaryEmail,
      emailInfo.emailVerificationStatus,
      emailInfo.allEmails.join('; '),
      item.phone || '',
      item.website || '',
      item.platform || '',
      item.verificationStatus || '',
      item.industry || '',
      locationText,
      item.city || '',
      item.country || '',
      item.source || '',
      item.discoveryProvider || '',
      item.searchRank ?? '',
      item.facebook || '',
      item.instagram || '',
      item.linkedin || '',
      item.twitter || ''
    ]);
  }

  const lines = [headers.join(','), ...rows.map(row => row.map(escapeSafeExportField).join(','))];
  return {
    csv: lines.join('\r\n'),
    count: rows.length,
    verifiedEmailCount,
    uniqueRootDomains: rootDomainSet.size,
    skippedCount,
    dedupedCount
  };
}

function summarizeAgentTaskForCsv(task = {}) {
  const out = task?.output;
  const parts = [];
  if (task?.last_error) parts.push(`Error: ${String(task.last_error).trim()}`);
  if (out && typeof out === 'object') {
    if (out.summary) parts.push(String(out.summary));
    if (out.auditReport?.overallScore !== undefined) {
      parts.push(`Website health score: ${out.auditReport.overallScore}/100 (${out.auditReport.findings?.length || 0} findings)`);
    }
    if (Array.isArray(out.sources) && out.sources.length) parts.push(`${out.sources.length} source(s) analyzed`);
    if (Array.isArray(out.gaps) && out.gaps.length) parts.push(`Gaps: ${out.gaps.slice(0, 6).join('; ')}`);
    if (Array.isArray(out.opportunities) && out.opportunities.length) parts.push(`${out.opportunities.length} opportunity(ies)`);
    if (out.contact?.email) parts.push(`Contact email: ${out.contact.email}`);
    if (out.subject) parts.push(`Draft subject: ${out.subject}`);
    if (out.status && task.task_key === 'quality_assurance') {
      const issues = Array.isArray(out.issues) ? out.issues : Array.isArray(out.problems) ? out.problems : [];
      parts.push(`QA verdict: ${out.status}${issues.length ? ` (${issues.join('; ')})` : ''}`);
    }
  }
  return parts.join(' | ');
}

export function writeAgentRunCsv(info = {}) {
  const run = info?.run || {};
  const business = run.business || {};
  const tasks = Array.isArray(info?.tasks) ? info.tasks : [];
  const activity = Array.isArray(info?.activity) ? info.activity : [];
  const opportunities = Array.isArray(info?.opportunities) ? info.opportunities : [];
  const dossier = info?.dossier || null;
  const rawDraft = info?.draft ? (info.draft.outreach_drafts || info.draft) : null;
  const emailStatus = rawDraft?.status || '';
  const emailRecipient = rawDraft?.recipient || rawDraft?.to || info?.resolvedRecipient || '';
  const emailSubject = rawDraft?.subject || '';
  const emailBody = rawDraft?.body || '';

  const headers = [
    'record_type',
    'business_name',
    'business_website',
    'business_city',
    'business_industry',
    'run_id',
    'run_status',
    'step_number',
    'step_key',
    'step_status',
    'timestamp',
    'title_or_event',
    'details_or_summary',
    'email_status',
    'email_recipient',
    'email_subject',
    'email_body'
  ];

  const base = [
    business.name || '',
    business.website || '',
    business.city || '',
    business.industry || '',
    run.id || '',
    run.status || ''
  ];
  const rows = [];

  // Summary row with overall dossier and generated email
  const completedSteps = tasks.filter(t => t.status === 'complete').length;
  rows.push([
    'summary',
    ...base,
    `${completedSteps}/${tasks.length || 7}`,
    'investigation_summary',
    run.status || '',
    run.completed_at || run.updated_at || run.created_at || '',
    dossier?.research?.summary ? 'Business intelligence dossier' : 'Investigation overview',
    [
      dossier?.research?.summary || '',
      dossier?.audit?.auditReport?.overallScore !== undefined ? `Website health: ${dossier.audit.auditReport.overallScore}/100` : '',
      Array.isArray(dossier?.marketing?.gaps) && dossier.marketing.gaps.length ? `Marketing gaps: ${dossier.marketing.gaps.join('; ')}` : ''
    ].filter(Boolean).join(' | '),
    emailStatus,
    emailRecipient,
    emailSubject,
    emailBody
  ]);

  // Step rows (full process log)
  tasks.forEach((task, idx) => {
    const label = info?.agents?.[task.agent_key]?.label || String(task.task_key || task.agent_key || '').replaceAll('_', ' ');
    rows.push([
      'step',
      ...base,
      String(idx + 1),
      task.task_key || task.agent_key || '',
      task.status || '',
      task.updated_at || task.created_at || '',
      label,
      summarizeAgentTaskForCsv(task),
      '', '', '', ''
    ]);
  });

  // Opportunity rows
  for (const item of opportunities) {
    const opp = item?.opportunity || item || {};
    rows.push([
      'opportunity',
      ...base,
      '',
      'commercial_opportunity',
      opp.priority || '',
      item?.created_at || '',
      opp.title || 'Opportunity',
      [opp.problem || opp.evidence || '', opp.solution ? `Solution: ${opp.solution}` : ''].filter(Boolean).join(' | '),
      '', '', '', ''
    ]);
  }

  // Dedicated email row if a generated draft exists
  if (rawDraft) {
    rows.push([
      'email',
      ...base,
      '',
      'outreach_email',
      emailStatus || 'draft',
      rawDraft.updated_at || rawDraft.created_at || run.completed_at || '',
      emailStatus === 'sent' ? 'Sent outreach email' : 'Generated outreach draft',
      '',
      emailStatus || 'draft',
      emailRecipient,
      emailSubject,
      emailBody
    ]);
  }

  // Activity log rows (chronological)
  for (const entry of activity) {
    rows.push([
      'activity',
      ...base,
      '',
      entry.event_type || 'log',
      '',
      entry.created_at || '',
      entry.event_type || 'Activity',
      entry.message || '',
      '', '', '', ''
    ]);
  }

  return [headers.join(','), ...rows.map(row => row.map(escapeSafeExportField).join(','))].join('\r\n');
}

