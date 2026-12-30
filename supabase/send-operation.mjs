export function evaluateSendClaim(operation) {
  if (!operation || typeof operation.id !== 'string' || !operation.id) {
    return { action: 'invalid' };
  }
  if (!operation.payload_matches) return { action: 'conflict' };
  if (operation.claimed) return { action: 'send', operation };
  if (operation.status === 'sent' || operation.status === 'resolved_sent') {
    return {
      action: 'replay',
      result: { id: operation.provider_message_id || '', threadId: operation.provider_thread_id || '', alreadySent: true }
    };
  }
  if (operation.status === 'unknown') return { action: 'blocked_unknown' };
  if (operation.status === 'sending') return { action: 'blocked_sending' };
  return { action: 'blocked_terminal' };
}
