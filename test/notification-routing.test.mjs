import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createDefaultOpsState, normalizeOpsState, formatTelegramErrorDigest } from '../ops-guardrails.mjs';
import { normalizeSlackConfig, recordSlackActivity, claimSlackActivity, acknowledgeSlackActivity, recordNotificationDelivery, notificationDeliveryHistory, buildSlackErrorPayload, safeTelegramDigestItems } from '../slack-alerts.mjs';

const env={SLACK_WEBHOOK_URL:'https://hooks.slack.com/services/FAKE/A/SECRET',SLACK_ACTIVITY_WEBHOOK_URL:'https://hooks.slack.com/services/FAKE/B/SECRET'};
test('notification subscriptions and delivery interval are enforced independently of error relay',()=>{
 const s=createDefaultOpsState(); s.opsConfig.slack={activityEnabled:true,activityEvents:['signups','results','private@example.com','results'],activityIntervalSec:300};
 normalizeOpsState(s);
 assert.deepEqual(s.opsConfig.slack.activityEvents,['signups','results']);
 assert.equal(recordSlackActivity(s,'signups',2,env),true);
 assert.equal(recordSlackActivity(s,'audits',1,env),false);
 assert.equal(recordSlackActivity(s,'results',3,env),true);
 const snapshot=claimSlackActivity(s,1000,env);assert.deepEqual(snapshot,{signups:2,results:3});
 acknowledgeSlackActivity(s,snapshot);
 recordSlackActivity(s,'results',2,env);
 assert.equal(claimSlackActivity(s,300000,env),null);
 assert.deepEqual(claimSlackActivity(s,301000,env),{results:2});
 assert.deepEqual(normalizeSlackConfig({activityEvents:[]}).activityEvents,[]);
 assert.equal(normalizeSlackConfig({activityIntervalSec:7}).activityIntervalSec,60);
});
test('notification history keeps only bounded safe delivery metadata',()=>{
 const s=createDefaultOpsState();
 for(let i=0;i<105;i++)recordNotificationDelivery(s,{channel:'slack-errors',kind:'error',severity:'fatal',category:'credential_failure',result:{ok:i%2===0,error:'private@example.com TOKEN'},now:1000+i});
 recordNotificationDelivery(s,{channel:'telegram',kind:'summary',test:true,result:{ok:true},now:3000});
 const h=notificationDeliveryHistory(s);
 assert.equal(h.length,100);assert.equal(h[0].channel,'telegram');assert.equal(h[0].test,true);
 assert.equal(h[1].severity,'critical');assert.equal(h[1].category,'credential_failure');
 assert.doesNotMatch(JSON.stringify(h),/private@example.com|TOKEN/);
});
test('provider alert gives action and status without raw secrets; Telegram digest also strips raw fields',()=>{
 const row={service:'python_worker',source:'api',severity:'error',method:'POST',route:'/api/research/customer@example.com?token=private-token',status:401,latencyMs:520,message:'Bearer secret key',count:4};
 const text=buildSlackErrorPayload(row,{category:'credential_failure'}).text;
 assert.match(text,/Service: python_worker/);assert.match(text,/HTTP status: 401/);assert.match(text,/Latency: 520 ms/);assert.match(text,/Occurrences: 4/);assert.match(text,/authentication configuration/);
 assert.doesNotMatch(text,/customer@example|private-token|Bearer/);
 const digest=formatTelegramErrorDigest(safeTelegramDigestItems([{...row,category:'credential_failure',label:'secret-email'}]),'30m');
 assert.match(digest,/authentication configuration/);assert.doesNotMatch(digest,/customer@example|private-token|Bearer|secret-email/);
});
test('Telegram API relay can be disabled separately and admin history is gated',async()=>{
 const s=createDefaultOpsState();s.opsConfig.telegram.apiAlertsEnabled=false;normalizeOpsState(s);assert.equal(s.opsConfig.telegram.apiAlertsEnabled,false);
 const [server,html,js]=await Promise.all(['server.mjs','public/admin.html','public/admin.js'].map(x=>readFile(new URL('../'+x,import.meta.url),'utf8')));
 assert.match(server,/trackSlackAlert\(notifyTelegramOnError\(alertEvent\)\)/);
 assert.match(server,/ev\.source === 'api' && !rt\.apiAlertsEnabled/);
 assert.match(server,/path === '\/api\/admin\/notifications\/history'\) \{\s*await requireAdmin\(session\)/);
 assert.equal((html.match(/data-page="notifications"/g)||[]).length,2);
 assert.match(js,/activePage === 'notifications'/);
 assert.match(js,/chatIdF\.querySelector\('input'\)\.value\.trim\(\)/);
});
test('admin notification settings and history use the actual authenticated API',async t=>{
 const { once }=await import('node:events');
 const { mkdtemp }=await import('node:fs/promises');
 const { tmpdir }=await import('node:os');
 const { join }=await import('node:path');
 const scratch=await mkdtemp(join(tmpdir(),'jobhunta-notification-test-'));
 Object.assign(process.env,{...env,SLACK_ADMIN_LOGS_WEBHOOK_URL:'https://hooks.slack.com/services/FAKE/ADMIN/SECRET',VERCEL:'1',TMP:scratch,TEMP:scratch,TMPDIR:scratch,SUPABASE_URL:'http://unused.invalid',SESSION_SECRET:'notification-fixture-secret-not-real',ADMIN_EMAILS:'notify-qa@example.test',CRON_SECRET:'fixture-notification-cron',QSTASH_TOKEN:'',TELEGRAM_BOT_TOKEN:'123456789:synthetic-test-token',TELEGRAM_CHAT_ID:'987654321'});
 const localFetch=globalThis.fetch;
 const telegram = [], slack = [];
 t.mock.method(globalThis,'fetch',async(input, options)=>{
   const url = new URL(input);
   if(url.hostname === 'api.telegram.org' && url.pathname.endsWith('/sendMessage')) {
     telegram.push(JSON.parse(options.body).text);
     return Response.json({ok:true,result:{message_id:telegram.length}});
   }
   if(url.hostname === 'hooks.slack.com') {
     slack.push(JSON.parse(options.body).text);
     return new Response('ok');
   }
   return new Response(null,{status:503});
 });
 const {server}=await import('../server.mjs');
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve)}));
 const base='http://127.0.0.1:'+server.address().port;
 assert.equal((await localFetch(base+'/api/admin/notifications/history')).status,401);
 const signup=await localFetch(base+'/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'Notification QA',email:'notify-qa@example.test',password:'synthetic-fixture-password'})});
 assert.equal(signup.status,200);
 const cookie=signup.headers.getSetCookie().map(x=>x.split(';')[0]).join('; ');
 const headers={Cookie:cookie,'Content-Type':'application/json'};
 const patch=await localFetch(base+'/api/admin/ops-config',{method:'POST',headers,body:JSON.stringify({slack:{enabled:false,minErrorSeverity:'warn',activityEvents:['signups','results'],activityIntervalSec:300},telegram:{enabled:false,apiAlertsEnabled:false}})});
 assert.equal(patch.status,200);
 const config=(await patch.json()).opsConfig;
 assert.deepEqual(config.slack.activityEvents,['signups','results']);
 assert.equal(config.slack.activityIntervalSec,300);assert.equal(config.slack.minErrorSeverity,'warn');
 assert.equal(config.telegram.apiAlertsEnabled,false);
 const history=await localFetch(base+'/api/admin/notifications/history',{headers});
 assert.equal(history.status,200);assert.deepEqual((await history.json()).notificationDeliveries,[]);
 const post = (path, body) => localFetch(base + path, {method:'POST',headers,body:JSON.stringify(body)});
 assert.equal((await post('/api/admin/ops-config',{
   unusualUsage:{enabled:true,maxAiCallsPerHour:5},
   slack:{enabled:true,activityEnabled:true,activityEvents:['signups'],activityIntervalSec:60},
   telegram:{enabled:true,apiAlertsEnabled:true,signupAlertsEnabled:false,anomalyAlertsEnabled:true,errorAlertsEnabled:true,errorDigestInterval:'30m',summaryAlertsEnabled:false,reportsEnabled:false}
 })).status,200);
 const secondSignup=await post('/api/auth/signup',{name:'Second Fixture',email:'second-notify@example.test',password:'fixture-password'}); assert.equal(secondSignup.status,200);
 const secondHeaders={Cookie:secondSignup.headers.getSetCookie().map(x=>x.split(';')[0]).join('; '),'Content-Type':'application/json'};
 assert.equal((await post('/api/client-errors',{route:'/app.js',message:'Synthetic ordinary error'})).status,200);
 assert.equal(slack.length,1);
 assert.match(slack[0],/Application error/i);
 assert.deepEqual(telegram,[]);
 for(let i=0;i<5;i++) assert.notEqual((await post('/api/enrich',{})).status,429);
 const throttled = await post('/api/enrich',{});
 assert.equal(throttled.status,429);
 assert.ok(Number(throttled.headers.get('Retry-After'))>0);
 assert.equal((await post('/api/enrich',{})).status,429);
 assert.equal(telegram.length,1);
 assert.match(telegram[0],/AI_TOKEN_SURGE/);
 assert.doesNotMatch(telegram[0],/notify-qa@/);
 assert.equal((await localFetch(base+'/api/cron/notifications')).status,401);
 const tick = () => localFetch(base+'/api/cron/notifications',{headers:{Authorization:'Bearer fixture-notification-cron'}});
 const firstTick = await tick();
 assert.equal(firstTick.status,200);
 const tickResult=await firstTick.json();
 assert.deepEqual(tickResult.slack,{ok:true});
 assert.deepEqual(tickResult.telemetry,{ok:true});
 assert.match(slack[2],/Live System Logs & Telemetry Feed/);
 assert.match(slack[1],/New accounts: 1/);
 assert.match(telegram[1],/Error Digest/);
 assert.equal((await tick()).status,200);
 assert.equal(telegram.length,3,telegram.map(message=>message.split('\n')[0]).join(' | '));
 assert.deepEqual(tickResult.telegramTelemetry,{ok:true});
 assert.match(telegram[2],/Live System Logs & Telemetry Feed/);
 assert.doesNotMatch(telegram[2],/notify-qa@|second-notify@|fixture-password/);
 assert.equal(slack.length,3);
 const latest = await (await localFetch(base+'/api/admin/notifications/history',{headers})).json();
 assert.equal(latest.schedule.ok,true);
 assert.deepEqual(new Set(latest.notificationDeliveries.map(item=>item.kind)),new Set(['error','anomaly','activity','telemetry','error_digest']));
 assert.equal((await localFetch(base+'/api/support/inquiries')).status,401);
 const inquiry=await localFetch(base+'/api/support/inquiries',{method:'POST',headers:secondHeaders,body:JSON.stringify({category:'technical',message:'Private customer inquiry fixture'})});
 assert.equal(inquiry.status,201);const ticket=await inquiry.json();
 assert.match(slack.at(-1),new RegExp(ticket.id));assert.match(telegram.at(-1),new RegExp(ticket.id));
 assert.doesNotMatch(slack.at(-1),/Private customer|second-notify/);assert.doesNotMatch(telegram.at(-1),/Private customer|second-notify/);
 assert.equal((await (await localFetch(base+'/api/support/inquiries',{headers:secondHeaders})).json()).inquiries.length,1);
 assert.deepEqual((await (await localFetch(base+'/api/support/inquiries',{headers})).json()).inquiries,[]);
 assert.equal((await localFetch(base+'/api/admin/support/inquiries',{method:'POST',headers:secondHeaders,body:JSON.stringify({id:ticket.id,status:'resolved'})})).status,403);
 const resolution=await post('/api/admin/support/inquiries',{id:ticket.id,status:'resolved'});assert.equal(resolution.status,200);
 assert.equal((await (await localFetch(base+'/api/support/inquiries',{headers:secondHeaders})).json()).inquiries[0].status,'resolved');

});
