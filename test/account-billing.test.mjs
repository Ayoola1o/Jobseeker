import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('customer billing response is owner-scoped, minimal and accurate about stored amount currency',async t=>{
  const scratch=await mkdtemp(join(tmpdir(),'jobhunta-account-test-'));
  Object.assign(process.env,{VERCEL:'1',TMP:scratch,TEMP:scratch,TMPDIR:scratch,SUPABASE_URL:'http://unused.invalid',SESSION_SECRET:'account-fixture-secret-long-not-real',QSTASH_TOKEN:'',SLACK_WEBHOOK_URL:'',SLACK_ACTIVITY_WEBHOOK_URL:'',TELEGRAM_BOT_TOKEN:''});
  const localFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:503}));
  const {server,buildCustomerBillingHistory}=await import('../server.mjs');
  const ledger={transactions:[
    {userId:'a',kind:'payment',amountUsd:29,currency:'NGN',tier:'silver',time:'2026-12-20T00:00:00Z',provider:'Paystack',email:'a@example.test',reference:'private'},
    {userId:'b',kind:'payment',amountUsd:999,currency:'USD',tier:'gold',time:'2026-12-22T00:00:00Z'},
    {userId:'a',kind:'refund',amountUsd:10,currency:'NGN',tier:'silver',time:'2026-12-21T00:00:00Z',provider:'Paystack'},
    {userId:null,kind:'payment',email:'a@example.test',amountUsd:999},
    {userId:'a',kind:'intent',amountUsd:123}
  ]};
  const data=buildCustomerBillingHistory(ledger,'a',{billingType:'paid',subscriptionStatus:'active',notes:'private',paystackCustomerCode:'private'});
  assert.deepEqual(data.subscription,{billingType:'paid',status:'active'});
  assert.equal(data.transactions.length,2);
  assert.equal(data.transactions[0].kind,'refund');
  assert.equal(data.transactions[1].amountUsd,29);
  assert.equal(data.transactions[1].currency,'NGN');
  assert.ok(!JSON.stringify(data).includes('private'));
  assert.equal(buildCustomerBillingHistory(ledger,'missing').transactions.length,0);
  server.listen(0,'127.0.0.1'); await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
  const base='http://127.0.0.1:'+server.address().port;
  assert.equal((await localFetch(base+'/api/billing/history')).status,401);
  const signup=await localFetch(base+'/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Account QA',email:'account-qa@example.test',password:'synthetic-fixture-password'})});
  assert.equal(signup.status,200);
  const cookie=signup.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  const result=await localFetch(base+'/api/billing/history?userId=b',{headers:{Cookie:cookie}});
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).transactions,[]);
});
