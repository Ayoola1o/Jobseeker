import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {campaignAudience, campaignEmailEligible, sequenceEligible, sequencePauseReason, campaignDraftKey, callContactAllowed, internationalCallPhone} from '../public/campaign-safety.mjs';

test('campaign audiences deduplicate recipients, exclude suppressed and invalid, distinguish mail-domain verification',()=>{
 const mk=(id,email,extra={})=>({id,email,...extra});
 const list=[
  mk('a','sales@example.test',{mxValid:true}),
  mk('b','SALES@EXAMPLE.TEST',{mxValid:true}),
  mk('c','hello@example.test'),
  mk('d','declined@example.test',{classification:'declined',mxValid:true}),
  mk('e','bounce@example.test',{emailStatus:'bounced',mxValid:true}),
  mk('f','invalid@example.test',{emailStatus:'null_mx',mxValid:true}),
  mk('g','nope',{mxValid:true}),
  mk('h','blocked@example.test',{mxValid:true}),
  mk('i','reply@example.test',{emailStatus:'verified_active',replied:true,threads:[{}]}),
  mk('j','shop@example.test',{platform:'Shopify',mxValid:true})
 ];
 const blocked=e=>e==='blocked@example.test';
 assert.deepEqual(campaignAudience(list,'verified',blocked).map(x=>x.id),['a','i','j']);
 assert.deepEqual(campaignAudience(list,'new',blocked).map(x=>x.id),['a','c','j']);
 assert.deepEqual(campaignAudience(list,'shopify',blocked).map(x=>x.id),['j']);
 assert.equal(campaignEmailEligible(mk('x','no@example.test',{suppressed:['NO@EXAMPLE.TEST']})),false);
 assert.notEqual(campaignDraftKey('a','same'),campaignDraftKey('b','same'));
});
test('sequence eligibility and call controls reject stopped or invalid contacts',()=>{
 assert.equal(sequenceEligible({id:'a',email:'a@example.test',replied:true}),false);
 assert.equal(sequencePauseReason({id:'a',phone:'+14155550199',classification:'unsubscribe'}),'Outreach stopped');
 assert.equal(sequenceEligible({id:'a',phone:'+14155550199'}),true);
 assert.equal(sequenceEligible({id:'a',email:'bad',phoneStatus:'invalid_phone'}),false);
 assert.equal(callContactAllowed({id:'a',phone:'+14155550199',classification:'interested'}),true);
 assert.equal(callContactAllowed({id:'a',phone:'+14155550199',email:'a@example.test'},()=>true),false);
 assert.equal(internationalCallPhone('+1 (415) 555-0199'),'+14155550199');
 assert.equal(internationalCallPhone('4155550199'),'');
});
test('call playbook does not invent an audit or claim a report exists', async()=>{
 const {generateColdCallPlaybook}=await import('../public/intelligence.mjs');
 const playbook=generateColdCallPlaybook({name:'Synthetic Business',city:'Ohio'});
 assert.ok(!/already put together|we found|spotted|noticed a couple|I just ran/i.test([playbook.hook,playbook.closeCta,playbook.voicemail,...playbook.objections.map(o=>o.response)].join(' ')));
});
test('authenticated call API scopes lead, validates results and request ID, and blocks unauthorized or unconfigured dialing',async t=>{
 const scratch=await mkdtemp(join(tmpdir(),'jobhunta-campaign-test-'));
 Object.assign(process.env,{VERCEL:'1',TMP:scratch,TEMP:scratch,TMPDIR:scratch,SUPABASE_URL:'http://unused.invalid',SESSION_SECRET:'campaign-fixture-secret-long-not-real',QSTASH_TOKEN:'',SLACK_WEBHOOK_URL:'',SLACK_ACTIVITY_WEBHOOK_URL:'',TELEGRAM_BOT_TOKEN:'',TWILIO_ACCOUNT_SID:'',TWILIO_AUTH_TOKEN:'',TWILIO_FROM_NUMBER:''});
 const localFetch=globalThis.fetch; const external=[];
 t.mock.method(globalThis,'fetch',async (url,options)=>{ external.push(String(url)); if(String(url).startsWith('https://api.twilio.com/')) {
   assert.equal(options.body.get('To'),'+14155550101');
   assert.equal(options.body.get('From'),'+14155550102');
   assert.match(options.body.get('Twiml'),/\+14155550199/);
   return Response.json({sid:'synthetic-call-id'});
 } return new Response(null,{status:503}); });
 const {server}=await import('../server.mjs');
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(url,body,cookie='')=>localFetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',Cookie:cookie},body:JSON.stringify(body)});
 const signup=async email=>{const res=await post('/api/auth/signup',{name:'Campaign QA',email,password:'synthetic-fixture-password'});assert.equal(res.status,200);return {user:(await res.json()).user,cookie:res.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ')};};
 const a=await signup('campaign-a@example.test'), b=await signup('campaign-b@example.test');
 const lead={id:'synthetic-campaign',name:'Sample business',email:'business@example.test',phone:'+14155550199',mxValid:true};
 assert.equal((await post('/api/workspace',{userId:a.user.id,leads:[lead]},a.cookie)).status,200);
 const request={leadId:lead.id,outcome:'connected_followup',notes:'Synthetic only',requestId:'synthetic-call-000001'};
 assert.equal((await post('/api/calls/log',request)).status,401);
 assert.equal((await post('/api/calls/log',request,b.cookie)).status,404);
 assert.equal((await post('/api/calls/log',{...request,outcome:'random'},a.cookie)).status,400);
 assert.equal((await post('/api/calls/log',{...request,requestId:'short'},a.cookie)).status,400);
 const logged=await post('/api/calls/log',request,a.cookie);
 assert.equal(logged.status,200);
 const result=await logged.json();
 assert.equal(result.phoneStatus,'verified_phone');
 assert.equal(result.callHistory.length,1);
 assert.equal(result.callHistory[0].notes,'Synthetic only');
 const repeat=await post('/api/calls/log',request,a.cookie);
 assert.equal((await repeat.json()).callHistory.length,1);
 assert.equal((await post('/api/calls/log',{...request,outcome:'wrong_number'},a.cookie)).status,409);
 assert.equal((await post('/api/calls/twilio-dial',{toPhone:'+14155550199'},a.cookie)).status,400);
 assert.equal((await post('/api/calls/twilio-dial',{leadId:lead.id},b.cookie)).status,404);
 assert.equal((await post('/api/calls/twilio-dial',{leadId:lead.id},a.cookie)).status,400);
 assert.equal(external.filter(x=>x.startsWith('https://api.twilio.com/')).length,0);
 assert.equal((await post('/api/workspace',{userId:a.user.id,settings:{twilioConfig:{accountSid:'ACsynthetic',authToken:'fake-not-secret',fromNumber:'+14155550102',agentPhone:'+14155550101'}}},a.cookie)).status,200);
 const called=await post('/api/calls/twilio-dial',{leadId:lead.id},a.cookie);
 assert.equal(called.status,200,JSON.stringify(await called.clone().json()));
 assert.equal((await called.json()).callSid,'synthetic-call-id');
 assert.equal(external.filter(x=>x.startsWith('https://api.twilio.com/')).length,1);
 assert.equal((await post('/api/calls/log',{...request,requestId:'synthetic-call-000002',outcome:'wrong_number'},a.cookie)).status,200);
 assert.equal((await post('/api/calls/twilio-dial',{leadId:lead.id},a.cookie)).status,409);
 assert.equal(external.filter(x=>x.startsWith('https://api.twilio.com/')).length,1);
 assert.equal((await post('/api/send',{campaign:true,consentConfirmed:true,to:lead.email,leadId:lead.id},a.cookie)).status,403);
 assert.equal((await localFetch(base+'/campaign-safety.mjs')).status,200);
 const status=await localFetch(base+'/api/status',{headers:{Cookie:a.cookie}});
 assert.equal(status.status,200);
 const data=await status.json();
 const persisted=(data.leads||[]).find(l=>l.id===lead.id);
 if(persisted){assert.equal(persisted.phoneStatus,'invalid_phone');assert.equal(persisted.callHistory.length,2)}
});
