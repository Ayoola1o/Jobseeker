import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAllLeadRows } from '../supabase/read-leads.mjs';
import { evaluateSendClaim } from '../supabase/send-operation.mjs';

test('fetchAllLeadRows reads every bounded page beyond 5,000 rows in stable order', async () => {
  const calls = [];
  const total = 5_001;
  const rows = await fetchAllLeadRows({
    supabaseUrl: 'https://supabase.example', userId: 'user:1', headers: {}, pageSize: 500,
    fetchImpl: async url => {
      const parsed = new URL(url);
      const offset = Number(parsed.searchParams.get('offset'));
      calls.push({ offset, order: parsed.searchParams.get('order') });
      const page = Array.from({ length: Math.min(500, total - offset) }, (_, i) => ({ id: `lead-${offset + i}` }));
      return { ok: true, json: async () => page };
    }
  });
  assert.equal(rows.length, total);
  assert.equal(new Set(rows.map(row => row.id)).size, total);
  assert.deepEqual(calls.map(call => call.offset), [0, 500, 1000, 1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000]);
  assert.ok(calls.every(call => call.order === 'updated_at.desc,id.desc'));
});

test('durable send claim only sends newly claimed matching payloads', () => {
  assert.equal(evaluateSendClaim({ id: 'op-1', claimed: true, payload_matches: true, status: 'sending' }).action, 'send');
  assert.equal(evaluateSendClaim({ id: 'op-1', claimed: false, payload_matches: false, status: 'sending' }).action, 'conflict');
  assert.equal(evaluateSendClaim({ id: 'op-older', claimed: false, payload_matches: false, blocked_by: true, status: 'unknown' }).action, 'conflict');
  assert.deepEqual(evaluateSendClaim({
    id: 'op-1', claimed: false, payload_matches: true, status: 'sent',
    provider_message_id: 'gmail-1', provider_thread_id: 'thread-1'
  }), {
    action: 'replay', result: { id: 'gmail-1', threadId: 'thread-1', alreadySent: true }
  });
  assert.equal(evaluateSendClaim({ id: 'op-1', claimed: false, payload_matches: true, status: 'unknown' }).action, 'blocked_unknown');
});

test('fetchAllLeadRows rejects a failed later page instead of returning a truncated result', async () => {
  let calls = 0;
  await assert.rejects(
    fetchAllLeadRows({
      supabaseUrl: 'https://supabase.example', userId: 'user-1', headers: {}, pageSize: 2,
      fetchImpl: async () => {
        calls++;
        return calls === 1
          ? { ok: true, json: async () => [{ id: 'a' }, { id: 'b' }] }
          : { ok: false, status: 503, json: async () => [] };
      }
    }),
    /lead page 2 returned HTTP 503/
  );
});
