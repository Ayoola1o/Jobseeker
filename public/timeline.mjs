// Pure chronological activity & touchpoint timeline builder for Lead Dossier

const MAX_NOTE_LENGTH = 2000;
const MAX_SNIPPET_LENGTH = 240;

function toEpochMs(value) {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value;
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && asNum > 0) return asNum;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

function cleanSnippet(value, maxLen = MAX_SNIPPET_LENGTH) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > maxLen ? `${text.slice(0, maxLen - 1).trimEnd()}…` : text;
}

export function normalizeLeadNotes(notes) {
  if (!Array.isArray(notes)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of notes) {
    if (!raw || typeof raw !== 'object') continue;
    const text = String(raw.text || '').trim().slice(0, MAX_NOTE_LENGTH);
    if (!text) continue;
    const id = String(raw.id || '').trim() || `note-${out.length}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const createdAt = toEpochMs(raw.createdAt ?? raw.created_at ?? raw.time) || Date.now();
    out.push({ id, text, createdAt });
  }
  return out;
}

/**
 * Builds a chronological timeline of touchpoints for a lead:
 * - Emails sent (from lead.threads + outgoing cached Gmail messages)
 * - Replies received / bounces (from incoming cached Gmail messages + fallback if lead.replied)
 * - Notes added (from lead.notes array + legacy lead.about profile note)
 * - Saved event (lead.savedAt)
 *
 * @param {object} lead
 * @param {{ threadMessages?: Array<{ thread?: object, messages?: Array<object> }>, sort?: 'desc' | 'asc' }} options
 */
export function buildLeadTimeline(lead, { threadMessages = [], sort = 'desc' } = {}) {
  if (!lead || typeof lead !== 'object') return [];
  const events = [];
  const threads = Array.isArray(lead.threads) ? lead.threads : [];

  // Map threadId -> thread metadata so outgoing/incoming messages can reference subject/mailbox/recipient
  const threadMetaById = new Map();
  for (const conv of threads) {
    if (!conv || typeof conv !== 'object') continue;
    if (conv.id) threadMetaById.set(String(conv.id), conv);
  }

  // Track which threadIds already have a cached outgoing message so we don't emit duplicates
  const outgoingThreadIds = new Set();
  let sawIncomingReply = false;
  const seenMsgIds = new Set();

  for (const group of Array.isArray(threadMessages) ? threadMessages : []) {
    const conv = group?.thread || null;
    const msgs = Array.isArray(group?.messages) ? group.messages : [];
    const threadId = conv?.id ? String(conv.id) : '';
    const threadSubject = String(conv?.subject || '').trim();
    const threadTo = String(conv?.to || lead.email || '').trim();

    for (const msg of msgs) {
      if (!msg || typeof msg !== 'object') continue;
      const msgKey = msg.id ? `msg:${msg.id}` : '';
      if (msgKey && seenMsgIds.has(msgKey)) continue;
      if (msgKey) seenMsgIds.add(msgKey);

      const timestamp = toEpochMs(msg.time ?? msg.date) || toEpochMs(conv?.time) || 0;
      const subject = String(msg.subject || threadSubject || 'Outreach email').trim();
      const bodyPreview = cleanSnippet(msg.snippet || msg.body || '');

      if (msg.sent) {
        if (threadId) outgoingThreadIds.add(threadId);
        events.push({
          id: msg.id ? `email-sent-${msg.id}` : `email-sent-${threadId}-${timestamp}`,
          type: 'email_sent',
          title: 'Email sent',
          subtitle: subject,
          detail: bodyPreview || (threadTo ? `Delivered to ${threadTo}` : ''),
          meta: msg.to || threadTo,
          timestamp,
          thread: conv || (threadId ? threadMetaById.get(threadId) : null)
        });
      } else {
        const isBounce = msg.kind === 'bounce';
        if (!isBounce) sawIncomingReply = true;
        events.push({
          id: msg.id ? `email-reply-${msg.id}` : `email-reply-${threadId}-${timestamp}`,
          type: isBounce ? 'email_bounced' : 'reply_received',
          title: isBounce ? 'Email bounced' : 'Reply received',
          subtitle: subject ? `Re: ${subject.replace(/^re:\s*/i, '')}` : (msg.from || lead.name || 'Prospect reply'),
          detail: bodyPreview || (isBounce ? 'Delivery failure reported by mail server.' : 'Open Inbox to read full reply.'),
          meta: msg.from || threadTo,
          timestamp,
          thread: conv || (threadId ? threadMetaById.get(threadId) : null)
        });
      }
    }
  }

  // Emit fallback sent entries for threads whose full message bodies aren't cached yet
  for (const conv of threads) {
    if (!conv || typeof conv !== 'object') continue;
    const id = conv.id ? String(conv.id) : '';
    if (id && outgoingThreadIds.has(id)) continue;
    const timestamp = toEpochMs(conv.time);
    const toAddr = String(conv.to || lead.email || '').trim();
    events.push({
      id: id ? `thread-sent-${id}` : `thread-sent-${timestamp}-${events.length}`,
      type: 'email_sent',
      title: 'Email sent',
      subtitle: String(conv.subject || 'Outreach email').trim(),
      detail: toAddr ? `Sent to ${toAddr}` : 'Outreach email recorded in thread history.',
      meta: toAddr,
      timestamp,
      thread: conv
    });
  }

  // If lead.replied is true but Gmail message cache hasn't hydrated yet, still reflect the reply touchpoint
  if (lead.replied && !sawIncomingReply) {
    const latestThread = threads
      .slice()
      .sort((a, b) => toEpochMs(b?.time) - toEpochMs(a?.time))[0] || null;
    events.push({
      id: `reply-flag-${lead.id || 'lead'}`,
      type: 'reply_received',
      title: 'Reply received',
      subtitle: latestThread?.subject ? `Re: ${String(latestThread.subject).replace(/^re:\s*/i, '')}` : 'Prospect replied',
      detail: 'Reply detected — sync Inbox or open the conversation to view the full message.',
      meta: String(latestThread?.to || lead.email || '').trim(),
      timestamp: toEpochMs(lead.lastReplyAt) || toEpochMs(latestThread?.time),
      thread: latestThread
    });
  }

  // Structured notes added by the user
  const structuredNotes = normalizeLeadNotes(lead.notes);
  for (const note of structuredNotes) {
    events.push({
      id: `note-${note.id}`,
      noteId: note.id,
      type: 'note',
      title: 'Note added',
      subtitle: '',
      detail: note.text,
      meta: '',
      timestamp: note.createdAt,
      deletable: true
    });
  }

  // Legacy single-field note (lead.about) if present and not duplicated verbatim in structured notes
  const legacyAbout = String(lead.about || '').trim();
  if (legacyAbout && !structuredNotes.some(n => n.text === legacyAbout)) {
    events.push({
      id: `legacy-note-${lead.id || 'lead'}`,
      type: 'note',
      title: 'Lead note',
      subtitle: '',
      detail: legacyAbout,
      meta: '',
      timestamp: toEpochMs(lead.savedAt),
      deletable: false
    });
  }

  const activityTypes = new Set(['audit_completed','website_resolved','research_completed','call_logged']);
  const seenEvents=new Set();
  for(const item of Array.isArray(lead.dossierEvents)?lead.dossierEvents:[]){
    if(!item||!activityTypes.has(item.type)||!item.id||seenEvents.has(item.id))continue;
    seenEvents.add(item.id);
    events.push({id:'dossier-'+item.id,type:item.type,title:String(item.title||'Activity'),detail:cleanSnippet(item.detail),timestamp:toEpochMs(item.createdAt)});
  }
  const auditAt=toEpochMs(lead.auditReport?.auditedAt||lead.serverMeta?.auditedAt);
  if(auditAt&&!events.some(e=>e.type==='audit_completed'))events.push({id:'audit-'+auditAt,type:'audit_completed',title:'Website review completed',detail:lead.auditReport?.auditedWebsite||lead.website||'',timestamp:auditAt});
  for(const item of Array.isArray(lead.touchpoints)?lead.touchpoints:[]){
    if(item.type!=='note' || !item.text)continue;
    if(events.some(e=>e.noteId===item.id))continue;
    events.push({id:'touchpoint-'+item.id,type:'note',title:'Note added',detail:cleanSnippet(item.text),timestamp:toEpochMs(item.created_at||item.time)});
  }
  for(const call of Array.isArray(lead.callHistory)?lead.callHistory:[])events.push({id:'call-'+String(call.id||call.time),type:'call_logged',title:call.label||'Call logged',detail:cleanSnippet(call.notes),timestamp:toEpochMs(call.time)});

  // Lead saved milestone
  const savedTs = toEpochMs(lead.savedAt);
  if (savedTs > 0) {
    events.push({
      id: `saved-${lead.id || 'lead'}`,
      type: 'lead_saved',
      title: 'Lead saved',
      subtitle: [lead.industry, lead.city].filter(Boolean).join(' · '),
      detail: lead.folder ? `Added to folder "${lead.folder}".` : 'Added to Saved Leads.',
      meta: '',
      timestamp: savedTs
    });
  }

  const dir = sort === 'asc' ? 1 : -1;
  events.sort((a, b) => {
    const diff = (a.timestamp || 0) - (b.timestamp || 0);
    if (diff !== 0) return diff * dir;
    return String(a.id).localeCompare(String(b.id));
  });

  return events;
}
