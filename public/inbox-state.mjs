// Browser-independent Inbox state helpers; drafts are intentionally session-memory only.
export function inboxGroupKey(conversation = {}, lead = {}) {
  const recipient = String(conversation.to || lead.email || '').trim().toLowerCase();
  return recipient || String(conversation.mailbox || '') + ':' + String(conversation.id || '');
}
export function inboxThreadFlags(thread = []) {
  return {
    hasReply: thread.some(m => !m.sent && m.kind === 'reply'),
    hasAutomatic: thread.some(m => !m.sent && m.kind === 'automatic'),
    hasBounce: thread.some(m => !m.sent && m.kind === 'bounce'),
    hasReview: thread.some(m => !m.sent && m.kind === 'review'),
    sentCount: thread.filter(m => m.sent && m.kind === 'sent').length
  };
}
export function resolveInboxSelection(groups, filtered, selectedKey, allowDefault = false) {
  if (selectedKey != null) {
    const requested = groups.find(g => g.key === selectedKey ||
      g.entries.some(e => String(e.conversation.mailbox || '') + ':' + String(e.conversation.id || '') === selectedKey));
    return requested && filtered.some(g => g.key === requested.key) ? requested : null;
  }
  return allowDefault ? filtered[0] || null : null;
}
export function inboxDraftKey(userId, mailbox, groupKey) {
  return JSON.stringify([String(userId || ''), String(mailbox || '').toLowerCase(), String(groupKey || '')]);
}
export function getInboxDraft(drafts, key) {
  if (!drafts.has(key)) drafts.set(key, { text: '', attachments: [], sending: false, usedCopilot: false, requestId: null, error: '' });
  return drafts.get(key);
}
export function updateInboxDraft(draft, text, { usedCopilot } = {}) {
  const next = String(text || '');
  if (draft.text !== next) { draft.requestId = null; draft.error = ''; }
  draft.text = next;
  if (usedCopilot !== undefined) draft.usedCopilot = Boolean(usedCopilot);
  return draft;
}
export function clearInboxDraft(draft) {
  Object.assign(draft, { text: '', usedCopilot: false, requestId: null, error: '' });
  draft.attachments.length = 0;
}
export function inboxMessageLabel(message = {}) {
  if (message.sent) return 'Sent';
  return ({ reply: 'Client reply', automatic: 'Automatic reply', bounce: 'Delivery failure', review: 'Unverified sender' })[message.kind] || 'Incoming message';
}
export function inboxAuditScore(lead = {}) {
  const score = lead.auditReport?.overallScore;
  if (score == null || score === '') return null;
  const n = Number(score);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null;
}
export function sameInboxContext(currentUserId, currentMailbox, userId, mailbox) {
  return Boolean(userId && mailbox && currentUserId === userId && currentMailbox === mailbox);
}
