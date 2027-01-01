import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('automatic discovery is durable, owner scoped, plan constrained and enriches public sites', async t => {
  const scratch=await mkdtemp(join(tmpdir(),'jobhunta-automatic-'));
  t.after(()=>rm(scratch,{recursive:true,force:true}));
  Object.assign(process.env,{VERCEL:'1',TMP:scratch,TEMP:scratch,TMPDIR:scratch,
    SUPABASE_URL:'http://unused.invalid',SESSION_SECRET:'automatic-discovery-fixture-session-secret',
    QSTASH_TOKEN:'fixture-token',CRON_SECRET:'fixture-cron',AGENT_WORKER_URL:'https://worker.example',
    SLACK_WEBHOOK_URL:'',SLACK_ACTIVITY_WEBHOOK_URL:'',TELEGRAM_BOT_TOKEN:''});
  const localFetch=globalThis.fetch;
  t.mock.method(globalThis,'fetch',async input=>{
    const u=new URL(input);
    if(u.hostname.endsWith('.upstash.io'))return Response.json({messageId:'fixture'});
    return new Response(null,{status:503});
  });
  const {server,processBackgroundDiscoveryRun,aggregatePopularIndustries,searchCoverageForTier}=await import('../server.mjs');
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
  const base='http://127.0.0.1:'+server.address().port;
  const post=(path,body,cookie='')=>localFetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
  const read=(path,cookie='')=>localFetch(base+path,{headers:{Cookie:cookie}});
  async function signup(name){
    const res=await post('/api/auth/signup',{name:'QA User',email:name+'@example.test',password:'fixture-password'});
    assert.equal(res.status,200);
    return res.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
  }
  const own=await signup('owner'),other=await signup('other'),third=await signup('third');
  assert.equal(searchCoverageForTier(1),'Essential');
  assert.equal(searchCoverageForTier(2),'Expanded');
  assert.equal(searchCoverageForTier(3),'Expanded');
  assert.equal(searchCoverageForTier(4),'Comprehensive');
  assert.equal(searchCoverageForTier(5),'Comprehensive');
  const start=async(cookie)=> {
    const res=await post('/api/search/background',{industry:'Plumbers',country:'United States',state:'Ohio',city:'Ohio',rankMode:'deep_full',nonStop:false,ecommerceRootMode:'skip'},cookie);
    assert.equal(res.status,202);return res.json();
  };
  const run=await start(own);
  const stages=[{id:'fixture',label:'Fixture',run:async({emitBusinesses})=>emitBusinesses([{id:'one',name:'Fixture Plumbing',website:'https://promo.plumbing.example.test/offer',city:'Ohio',industry:'Plumbers'}])}];
  const inspectWebsite=async()=>({inspected:true,email:'office@plumbing.example.test',emailSources:{'office@plumbing.example.test':'https://plumbing.example.test/contact'},phone:'555-0100',website:'https://plumbing.example.test/',mainWebsiteResolved:true,mainWebsiteResolution:{status:'verified',fromUrl:'https://promo.plumbing.example.test/offer',toUrl:'https://plumbing.example.test/'}});
  const opts={customStages:stages,inspectWebsite,verifyMx:async()=>({mxValid:true,mxHost:'mail.plumbing.example.test',status:'mx_valid'})};
  assert.equal((await processBackgroundDiscoveryRun(run.id,opts)).status,'queued');
  let details=await (await read('/api/search/run?id='+run.id,own)).json();
  assert.equal(details.coverage,'Essential');assert.equal(details.phase,'enrich');
  assert.equal(details.leads.length,1);
  assert.equal((await read('/api/search/run?id='+run.id,other)).status,404);
  assert.equal((await processBackgroundDiscoveryRun(run.id,opts)).status,'queued');
  assert.equal((await processBackgroundDiscoveryRun(run.id,opts)).status,'completed');
  details=await (await read('/api/search/run?id='+run.id,own)).json();
  assert.equal(details.leads[0].email,'office@plumbing.example.test');
  assert.equal(details.leads[0].website,'https://plumbing.example.test/');
  assert.equal(details.leads[0].discoveredUrl,'https://promo.plumbing.example.test/offer');
  assert.equal(details.leads[0].emailStatus,'mx_valid');
  assert.equal(details.leads[0].emailVerification['office@plumbing.example.test'].mailboxVerified,false);
  assert.equal(details.leads[0].discoveryRunId,run.id);
  assert.equal(details.savedCount,1);
  const otherRun=await start(other),thirdRun=await start(third);
  const result=await (await read('/api/search/popular',own)).json();
  assert.deepEqual(result.industries,['Plumbers']);
  const now=new Date().toISOString();
  assert.deepEqual(aggregatePopularIndustries([{industry:'Private free text',user_id:'a',created_at:now,status:'completed'},{industry:'Plumbers',user_id:'a',created_at:now,status:'completed'},{industry:'Plumbers',user_id:'a',created_at:now,status:'completed'}]),[]);
  assert.equal((await post('/api/search/run',{id:otherRun.id,action:'cancel'},own)).status,404);
  assert.equal((await (await post('/api/search/run',{id:otherRun.id,action:'cancel'},other)).json()).status,'cancelled');
  assert.equal(await processBackgroundDiscoveryRun(otherRun.id,opts),null);
  assert.ok(thirdRun.id);
});
