import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fetchPublicEvidenceImage } from '../server.mjs';

const lookupFn = async () => [{ address: '93.184.216.34', family: 4 }];
const url = 'https://fixture.example/image';

test('evidence download follows a validated public redirect and returns bounded image bytes', async () => {
  const paths = [];
  const result = await fetchPublicEvidenceImage(url, {
    lookupFn,
    request: async target => {
      assert.deepEqual(target.resolvedAddresses, [{ address: '93.184.216.34', family: 4 }]);
      paths.push(target.pathname);
      return target.pathname === '/image'
        ? new Response(null, { status: 302, headers: { Location: '/actual.png' } })
        : new Response(Uint8Array.of(137, 80, 78, 71), { headers: { 'Content-Type': 'image/png' } });
    }
  });
  assert.deepEqual(paths, ['/image', '/actual.png']);
  assert.equal(result.contentType, 'image/png');
  assert.deepEqual(result.bytes, Buffer.from([137, 80, 78, 71]));
});

test('evidence download stops reading when an image without a length header exceeds the limit', async () => {
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(500 * 1024)); },
    cancel() { cancelled = true; }
  });
  const result = await fetchPublicEvidenceImage(url, {
    lookupFn,
    request: async () => new Response(stream, { headers: { 'Content-Type': 'image/png' } })
  });
  assert.equal(result, null);
  assert.equal(cancelled, true);
});
